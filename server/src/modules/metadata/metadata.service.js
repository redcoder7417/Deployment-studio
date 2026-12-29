import {
  describeMetadata,
  listMetadata,
} from '../../integrations/salesforce/metadataApi.client.js';
import {
  describeSObject,
  queryTooling,
} from '../../integrations/salesforce/toolingApi.client.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import { throwIfAborted } from '../../utils/operationRegistry.js';
import {
  normalizeMetadataInventory,
  buildStableComponentId,
} from './metadata.normalizer.js';
import {
  METADATA_CATALOG_VERSION,
  METADATA_CATEGORIES,
  SUPPORTED_METADATA_TYPES,
  buildProfilePermissionWarnings,
  resolveDynamicMetadataTypeConfig,
  resolveFolderTypeName,
} from './metadata.types.js';
import {
  validateComponentFullName,
  validateMetadataType,
  validateObjectName,
  validateRetrieveRequest,
} from './metadata.validator.js';
import {
  getCachedInventory,
  getCachedMetadataTypes,
  getComponentXmlCache,
  getLastSuccessfulSync,
  getSyncHistory,
  getXmlKeysForOrgType,
  recordFailedSync,
  runWithInventoryDedup,
  saveCachedMetadataTypes,
  upsertInventorySnapshot,
} from './metadataStore.js';
import {
  fetchObjectFieldsViaRestAndTooling,
  fetchToolingSupplement,
} from './toolingMetadata.service.js';
import {
  getRetrievalJob,
  startMetadataRetrievalJob,
} from './metadataRetrieval.service.js';

/**
 * Discovers metadata types supported by the connected Salesforce organization.
 */
export async function discoverMetadataTypes(
  orgId,
  {
    refresh = false,
    authRunner = withOrgAuthRetry,
    metadataClient = { describeMetadata },
    signal = undefined,
  } = {}
) {
  throwIfAborted(signal);
  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  if (!refresh) {
    const cached = await getCachedMetadataTypes(orgId);
    if (cached && cached.catalogVersion === METADATA_CATALOG_VERSION) {
      return {
        organizationId: orgId,
        cached: true,
        retrievedAt: cached.retrievedAt,
        types: cached.types,
      };
    }
  }

  const described = await authRunner(orgId, (creds) =>
    metadataClient.describeMetadata({
      instanceUrl: creds.instanceUrl,
      accessToken: creds.accessToken,
      apiVersion: creds.apiVersion,
      signal,
    })
  );

  // Index both top-level metadataObjects AND their childXmlNames (e.g. CustomField under CustomObject)
  const describedMap = new Map();
  for (const obj of described.metadataObjects || []) {
    if (!obj?.xmlName) continue;
    describedMap.set(obj.xmlName, obj);
    for (const childName of obj.childXmlNames || []) {
      if (childName && !describedMap.has(childName)) {
        describedMap.set(childName, {
          xmlName: childName,
          directoryName: obj.directoryName || null,
          inFolder: false,
          suffix: null,
          parentXmlName: obj.xmlName,
        });
      }
    }
  }

  const knownTypes = SUPPORTED_METADATA_TYPES.map((typeConfig) => {
    const sfInfo =
      describedMap.get(typeConfig.name) ||
      (typeConfig.parentType ? describedMap.get(typeConfig.parentType) : null);
    const supported = Boolean(sfInfo);
    return {
      name: typeConfig.name,
      label: typeConfig.label,
      category: typeConfig.category,
      isCore: Boolean(typeConfig.isCore),
      primarySource: typeConfig.primarySource,
      supported,
      retrievable: supported ? typeConfig.retrievable : false,
      inFolder:
        typeConfig.inFolder !== undefined
          ? Boolean(typeConfig.inFolder)
          : Boolean(sfInfo?.inFolder),
      folderType:
        typeConfig.folderType ||
        (sfInfo?.inFolder ? resolveFolderTypeName(typeConfig.name) : null),
      directoryName: sfInfo?.directoryName || typeConfig.directoryName,
      suffix: sfInfo?.suffix || null,
    };
  });

  const knownNames = new Set(SUPPORTED_METADATA_TYPES.map((t) => t.name));
  const extraOrgTypes = Array.from(describedMap.values())
    .filter((obj) => obj?.xmlName && !knownNames.has(obj.xmlName))
    .map((obj) => {
      const cfg = resolveDynamicMetadataTypeConfig(obj.xmlName, obj);
      return {
        name: cfg.name,
        label: cfg.label,
        category: cfg.category,
        isCore: false,
        primarySource: cfg.primarySource,
        supported: true,
        retrievable: true,
        inFolder: Boolean(obj.inFolder),
        folderType: obj.inFolder ? resolveFolderTypeName(obj.xmlName) : null,
        directoryName: obj.directoryName || null,
        suffix: obj.suffix || null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const types = [...knownTypes, ...extraOrgTypes];

  const retrievedAt = new Date().toISOString();
  await saveCachedMetadataTypes(orgId, {
    catalogVersion: METADATA_CATALOG_VERSION,
    retrievedAt,
    types,
  });

  return {
    organizationId: orgId,
    cached: false,
    retrievedAt,
    types,
  };
}

/**
 * Lists metadata components for an organization and metadata type using
 * Metadata API as primary source and optional Tooling API enrichment.
 * Maintains inventory lifecycle (Active vs Deleted) and sync history.
 */
export function getMetadataCatalog() {
  return {
    categories: METADATA_CATEGORIES,
    types: SUPPORTED_METADATA_TYPES.map((t) => ({
      name: t.name,
      label: t.label,
      category: t.category,
      isCore: Boolean(t.isCore),
      primarySource: t.primarySource,
      inFolder: Boolean(t.inFolder),
      folderType: t.folderType || null,
      retrievable: Boolean(t.retrievable),
    })),
  };
}

export async function listObjectCustomFields(
  orgId,
  rawObjectName,
  {
    refresh = false,
    includeDeleted = false,
    authRunner = withOrgAuthRetry,
    restClient = { describeSObject, queryTooling },
    fieldsFetcher = fetchObjectFieldsViaRestAndTooling,
    signal = undefined,
  } = {}
) {
  throwIfAborted(signal);
  const objectName = validateObjectName(rawObjectName);

  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  if (!refresh) {
    const cached = await getCachedInventory(orgId, 'CustomField', {
      includeDeleted,
      objectName,
    });
    if (cached) {
      return {
        ...cached,
        organizationName: org.name,
        metadataLabel: 'Custom Fields',
        objectName,
        cached: true,
      };
    }
  }

  const dedupKey = `CustomField::${objectName.toLowerCase()}`;
  return runWithInventoryDedup(orgId, dedupKey, async () => {
    const startedAt = new Date().toISOString();
    try {
      const describedResult = await authRunner(orgId, (creds) =>
        fieldsFetcher({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          apiVersion: creds.apiVersion,
          objectName,
          signal,
          restClient,
        })
      );

      const resolvedObjName = describedResult.object?.name || objectName;
      const xmlKeysSet = await getXmlKeysForOrgType(orgId, 'CustomField');
      const retrievedAt = new Date().toISOString();
      const warnings = describedResult.warning ? [describedResult.warning] : [];

      const components = (describedResult.fields || []).map((field) => {
        const fullName = `${resolvedObjName}.${field.name}`;
        const toolingRec =
          describedResult.toolingByDeveloperName?.get(field.name.toLowerCase()) ||
          describedResult.toolingByDeveloperName?.get(
            field.name.replace(/__c$/i, '').toLowerCase()
          ) ||
          null;

        const isCustom = Boolean(field.custom);
        return {
          id: buildStableComponentId(orgId, 'CustomField', fullName),
          name: field.name,
          fullName,
          logicalName: fullName,
          type: 'CustomField',
          metadataType: 'CustomField',
          source: toolingRec
            ? 'SObject Describe + Tooling API'
            : 'SObject Describe REST',
          toolingId: toolingRec?.Id || null,
          salesforceId: null,
          namespacePrefix: toolingRec?.NamespacePrefix || null,
          apiVersion: null,
          lastModifiedDate: toolingRec?.LastModifiedDate || null,
          lastModifiedBy: null,
          createdDate: null,
          createdBy: null,
          manageableState: null,
          tableEnumOrId: resolvedObjName,
          fileName: `objects/${resolvedObjName}/fields/${field.name}.field-meta.xml`,
          status: isCustom ? 'Custom Field' : 'Standard Field',
          fieldLabel: field.label || null,
          fieldType: field.type || null,
          custom: isCustom,
          inventoryState: 'Active',
          hasXml: xmlKeysSet.has(fullName),
          firstSeenAt: retrievedAt,
          lastSeenAt: retrievedAt,
          deletedAt: null,
        };
      });

      const source = describedResult.toolingEnriched
        ? 'SObject Describe + Tooling API'
        : 'SObject Describe REST';

      const syncStats = await upsertInventorySnapshot(orgId, 'CustomField', {
        components,
        syncMode: 'full',
        source,
        warnings,
        startedAt,
        retrievedAt,
        objectName: resolvedObjName,
      });

      const persisted = await getCachedInventory(orgId, 'CustomField', {
        includeDeleted,
        objectName: resolvedObjName,
      });

      return {
        ...(persisted || {
          organizationId: orgId,
          metadataType: 'CustomField',
          objectName: resolvedObjName,
          source,
          count: components.length,
          deletedCount: 0,
          retrievedAt,
          warnings,
          components,
        }),
        organizationName: org.name,
        metadataLabel: 'Custom Fields',
        objectName: resolvedObjName,
        objectLabel: describedResult.object?.label || resolvedObjName,
        syncStats,
        cached: false,
      };
    } catch (error) {
      await recordFailedSync(orgId, 'CustomField', {
        syncMode: 'full',
        errorMessage: error.message || `Failed to describe fields for ${objectName}.`,
        startedAt,
        objectName,
      }).catch(() => {});
      throw error;
    }
  });
}

export async function listMetadataComponents(
  orgId,
  rawType,
  {
    refresh = false,
    refreshMode = 'full',
    includeDeleted = false,
    objectName = null,
    authRunner = withOrgAuthRetry,
    metadataClient = { describeMetadata, listMetadata },
    toolingFetcher = fetchToolingSupplement,
    signal = undefined,
  } = {}
) {
  throwIfAborted(signal);
  const typeConfig = validateMetadataType(rawType, { allowDynamic: true });

  if (typeConfig.name === 'CustomField' && objectName) {
    return listObjectCustomFields(orgId, objectName, {
      refresh,
      includeDeleted,
      authRunner,
      signal,
    });
  }

  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  if (!refresh) {
    const cached = await getCachedInventory(orgId, typeConfig.name, {
      includeDeleted,
    });
    if (cached) {
      return {
        ...cached,
        organizationName: org.name,
        metadataLabel: typeConfig.label,
        cached: true,
      };
    }
  }

  return runWithInventoryDedup(orgId, typeConfig.name, async () => {
    const startedAt = new Date().toISOString();
    const priorSync = await getLastSuccessfulSync(orgId, typeConfig.name);
    const effectiveMode =
      refreshMode === 'incremental' && priorSync ? 'incremental' : 'full';

    try {
      const typeDiscovery = await discoverMetadataTypes(orgId, {
        refresh: false,
        authRunner,
        metadataClient,
        signal,
      });

      const typeStatus = typeDiscovery.types.find(
        (t) => t.name === typeConfig.name
      );

      if (!typeStatus || !typeStatus.supported) {
        throw new AppError(
          `Metadata type "${typeConfig.label}" (${typeConfig.name}) is not supported or accessible in organization "${org.name}".`,
          400,
          'UNSUPPORTED_METADATA_TYPE'
        );
      }

      const warnings = [...buildProfilePermissionWarnings(typeConfig.name)];
      const priorCached =
        effectiveMode === 'incremental'
          ? await getCachedInventory(orgId, typeConfig.name, {
              includeDeleted: false,
            })
          : null;
      const priorByFullName = new Map(
        (priorCached?.components || []).map((c) => [c.fullName, c])
      );

      const { metadataItems, toolingResult } = await authRunner(
        orgId,
        async (creds) => {
          let items = [];
          const isFolderType = Boolean(
            typeStatus?.inFolder || typeConfig.inFolder
          );

          if (isFolderType) {
            const folderType =
              typeStatus?.folderType ||
              typeConfig.folderType ||
              resolveFolderTypeName(typeConfig.name);

            const folders = await metadataClient.listMetadata({
              instanceUrl: creds.instanceUrl,
              accessToken: creds.accessToken,
              metadataType: folderType,
              apiVersion: creds.apiVersion,
              signal,
            });

            const folderQueries = folders
              .map((f) => f.fullName)
              .filter(Boolean)
              .map((folderName) => ({
                type: typeConfig.name,
                folder: folderName,
              }));

            if (folderQueries.length > 0) {
              items = await metadataClient.listMetadata({
                instanceUrl: creds.instanceUrl,
                accessToken: creds.accessToken,
                metadataType: typeConfig.name,
                queries: folderQueries,
                apiVersion: creds.apiVersion,
                signal,
              });
            }
          } else {
            items = await metadataClient.listMetadata({
              instanceUrl: creds.instanceUrl,
              accessToken: creds.accessToken,
              metadataType: typeConfig.name,
              apiVersion: creds.apiVersion,
              signal,
            });
          }

          const tooling = await toolingFetcher({
            instanceUrl: creds.instanceUrl,
            accessToken: creds.accessToken,
            apiVersion: creds.apiVersion,
            typeConfig,
            modifiedSince:
              effectiveMode === 'incremental'
                ? priorSync?.completedAt || priorSync?.startedAt
                : null,
            signal,
          });

          return { metadataItems: items, toolingResult: tooling };
        }
      );

      if (toolingResult?.warning) {
        warnings.push(toolingResult.warning);
      }

      // In incremental mode, preserve cached Tooling attributes for unchanged records
      const mergedToolingRecords = { ...(toolingResult?.recordsByFullName || {}) };
      if (effectiveMode === 'incremental' && priorByFullName.size > 0) {
        for (const item of metadataItems) {
          if (!mergedToolingRecords[item.fullName]) {
            const prev = priorByFullName.get(item.fullName);
            if (prev && prev.toolingId) {
              mergedToolingRecords[item.fullName] = {
                Id: prev.toolingId,
                Name: prev.name,
                ApiVersion: prev.apiVersion,
                Status: prev.status,
                NamespacePrefix: prev.namespacePrefix,
                LastModifiedDate: prev.lastModifiedDate,
                TableEnumOrId: prev.tableEnumOrId,
              };
            }
          }
        }
      }

      const xmlKeysSet = await getXmlKeysForOrgType(orgId, typeConfig.name);

      const components = normalizeMetadataInventory({
        organizationId: orgId,
        metadataType: typeConfig.name,
        metadataItems,
        toolingRecordsByFullName: mergedToolingRecords,
        xmlKeysSet,
      });

      const retrievedAt = new Date().toISOString();
      const source =
        toolingResult?.enriched ||
        components.some((c) => c.source === 'Metadata API + Tooling API')
          ? 'Metadata API + Tooling API'
          : 'Metadata API';

      const syncStats = await upsertInventorySnapshot(orgId, typeConfig.name, {
        components,
        syncMode: effectiveMode,
        source,
        warnings,
        startedAt,
        retrievedAt,
      });

      const persisted = await getCachedInventory(orgId, typeConfig.name, {
        includeDeleted,
      });

      return {
        ...(persisted || {
          organizationId: orgId,
          metadataType: typeConfig.name,
          source,
          count: components.length,
          deletedCount: 0,
          retrievedAt,
          warnings,
          components,
        }),
        organizationName: org.name,
        metadataLabel: typeConfig.label,
        syncStats,
        cached: false,
      };
    } catch (error) {
      await recordFailedSync(orgId, typeConfig.name, {
        syncMode: effectiveMode,
        errorMessage: error.message || 'Metadata sync failed.',
        startedAt,
      }).catch(() => {});
      throw error;
    }
  });
}

export async function getOrganizationSyncHistory(
  orgId,
  { metadataType = null, limit = 25 } = {}
) {
  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  if (metadataType) {
    validateMetadataType(metadataType);
  }

  return getSyncHistory(orgId, { metadataType, limit });
}

/**
 * Returns detailed metadata information (including cached XML if retrieved)
 * for a single component.
 */
export async function getComponentDetails(
  orgId,
  rawType,
  rawFullName,
  deps = {}
) {
  const typeConfig = validateMetadataType(rawType, { allowDynamic: true });
  const fullName = validateComponentFullName(rawFullName);

  const inventory = await listMetadataComponents(orgId, typeConfig.name, {
    refresh: false,
    includeDeleted: true,
    ...deps,
  });

  const component = inventory.components.find(
    (item) => item.fullName === fullName
  );

  if (!component) {
    throw new AppError(
      `Component "${fullName}" (${typeConfig.name}) was not found in this organization.`,
      404,
      'COMPONENT_NOT_FOUND'
    );
  }

  const xmlEntry = await getComponentXmlCache(orgId, typeConfig.name, fullName);

  return {
    ...component,
    id: buildStableComponentId(orgId, typeConfig.name, fullName),
    organizationId: orgId,
    organizationName: inventory.organizationName,
    inventoryRetrievedAt: inventory.retrievedAt,
    hasXml: Boolean(xmlEntry?.xml),
    xml: xmlEntry?.xml || null,
    metaXml: xmlEntry?.metaXml || null,
    xmlChecksum: xmlEntry?.xmlChecksum || null,
    primaryFileName: xmlEntry?.primaryFileName || component.fileName || null,
    xmlRetrievedAt: xmlEntry?.retrievedAt || null,
    files: xmlEntry?.files || [],
  };
}

/**
 * Triggers metadata XML retrieval via Metadata API.
 */
export async function retrieveMetadataComponents(
  orgId,
  body,
  { asyncMode = false, retrievalDeps = {}, signal = undefined } = {}
) {
  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  const { metadataType, fullNames } = validateRetrieveRequest(body);

  const { job, completionPromise } = startMetadataRetrievalJob({
    organizationId: orgId,
    metadataType,
    fullNames,
    signal,
    ...retrievalDeps,
  });

  if (asyncMode) {
    completionPromise.catch(() => {});
    return {
      async: true,
      job,
    };
  }

  const completedJob = await completionPromise;
  return {
    async: false,
    job: completedJob,
    components: completedJob.components || [],
  };
}

export async function getMetadataRetrievalStatus(orgId, jobId) {
  const org = await findOrganizationByIdRaw(orgId);
  if (!org) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }
  return getRetrievalJob(orgId, jobId);
}
