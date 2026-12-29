import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { AppError } from '../../utils/AppError.js';
import {
  isOperationCancelledError,
  throwIfAborted,
} from '../../utils/operationRegistry.js';
import { deriveLogicalName } from '../metadata/metadata.normalizer.js';
import {
  listMetadataComponents,
  retrieveMetadataComponents,
} from '../metadata/metadata.service.js';
import {
  findInventoryComponentMatches,
  getCachedInventory,
  getComponentXmlCache,
  getLastSuccessfulSync,
} from '../metadata/metadataStore.js';
import { MAX_RETRIEVE_COMPONENTS } from '../metadata/metadata.validator.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import {
  deleteDependencyAnalysis,
  getDependencyAnalysisById,
  listDependencyAnalyses,
  saveDependencyAnalysis,
} from './dependency.store.js';
import { validateAnalyzeDependenciesRequest } from './dependency.validator.js';
import { buildDependencyGraph } from './dependencyGraph.service.js';
import {
  parseApexDependencies,
  parseFlowDefinitionDependencies,
  parseFlowDependencies,
  parseLwcDependencies,
  parsePermissionDependencies,
  parseSchemaAndUiDependencies,
} from './dependencyParsers.js';
import { fetchToolingComponentDependencies } from './toolingDependency.service.js';

const CONFIDENCE_RANK = {
  Verified: 3,
  Inferred: 2,
  Unknown: 1,
};

const XML_INSPECTABLE_TYPES = new Set([
  'ApexClass',
  'ApexTrigger',
  'Flow',
  'FlowDefinition',
  'LightningComponentBundle',
  'PermissionSet',
  'Profile',
  'CustomField',
  'CustomObject',
  'ValidationRule',
  'FlexiPage',
  'Layout',
]);

function getComponentLookupKey(metadataType, fullName) {
  if (metadataType === 'Flow') {
    return `Flow::${deriveLogicalName('Flow', fullName).toLowerCase()}`;
  }
  return `${metadataType}::${String(fullName).toLowerCase()}`;
}

/**
 * Analyzes metadata dependencies for a saved package or component list,
 * combining Tooling API (when available) with static XML/Apex/Flow/PermissionSet parsing.
 */
export async function analyzeDependencies(
  body,
  {
    authRunner = withOrgAuthRetry,
    toolingDepFetcher = fetchToolingComponentDependencies,
    retrieveFn = retrieveMetadataComponents,
    listComponentsFn = listMetadataComponents,
    getXmlCacheFn = getComponentXmlCache,
    signal = undefined,
  } = {}
) {
  throwIfAborted(signal);
  const {
    packageId,
    sourceOrgId,
    targetOrgId,
    components: inputComponents,
    retrieveMissingXml,
    useToolingDependencyApi,
  } = validateAnalyzeDependenciesRequest(body);

  const sourceOrg = await findOrganizationByIdRaw(sourceOrgId);
  if (!sourceOrg) {
    throw new AppError(
      `Source organization "${sourceOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  let targetOrg = null;
  if (targetOrgId) {
    targetOrg = await findOrganizationByIdRaw(targetOrgId);
    if (!targetOrg) {
      throw new AppError(
        `Target organization "${targetOrgId}" not found.`,
        404,
        'ORG_NOT_FOUND'
      );
    }
  }

  let rootComponents = inputComponents;
  let packageName = null;

  if (packageId) {
    const pkg = await getDeploymentPackageById(packageId);
    if (!pkg) {
      throw new AppError(
        `Deployment package "${packageId}" not found.`,
        404,
        'PACKAGE_NOT_FOUND'
      );
    }
    packageName = pkg.name;
    rootComponents = (pkg.components || []).map((c) => ({
      metadataType: c.metadataType,
      fullName: c.fullName,
    }));
  }

  if (!rootComponents || rootComponents.length === 0) {
    throw new AppError(
      'No components available to analyze.',
      400,
      'EMPTY_PACKAGE'
    );
  }

  const warnings = [];

  // Load known ApexClass names in source org for identifier matching
  const knownApexClassMap = new Map();
  try {
    let apexInv = await getCachedInventory(sourceOrgId, 'ApexClass');
    if (!apexInv && rootComponents.some((c) => c.metadataType === 'ApexClass' || c.metadataType === 'ApexTrigger')) {
      apexInv = await listComponentsFn(sourceOrgId, 'ApexClass', { refresh: false, signal });
    }
    for (const cls of apexInv?.components || []) {
      knownApexClassMap.set(cls.fullName.toLowerCase(), cls.fullName);
    }
  } catch (err) {
    if (isOperationCancelledError(err)) throw err;
    // Optional enrichment for Apex identifier matching
  }

  // Enrich root components with any cached Salesforce/Tooling IDs for targeted Dependency API filtering
  const enrichedRoots = [];
  for (const comp of rootComponents) {
    let salesforceId = comp.salesforceId || null;
    let toolingId = comp.toolingId || null;
    if (!salesforceId && !toolingId) {
      try {
        const match = await findInventoryComponentMatches(
          sourceOrgId,
          comp.metadataType,
          comp.fullName
        );
        const rec =
          match?.exactActive ||
          match?.caseInsensitiveActive ||
          match?.logicalActive;
        if (rec) {
          salesforceId = rec.salesforceId || null;
          toolingId = rec.toolingId || null;
        }
      } catch {
        // Optional enrichment
      }
    }
    enrichedRoots.push({ ...comp, salesforceId, toolingId });
  }

  // 1. Optional Tooling API MetadataComponentDependency query
  let toolingEdges = [];
  let toolingSupported = false;
  if (useToolingDependencyApi) {
    throwIfAborted(signal);
    try {
      const toolingRes = await authRunner(sourceOrgId, (creds) =>
        toolingDepFetcher({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          apiVersion: creds.apiVersion,
          components: enrichedRoots,
          signal,
        })
      );
      toolingSupported = Boolean(toolingRes.supported);
      toolingEdges = toolingRes.edges || [];
      if (toolingRes.warning) {
        warnings.push(toolingRes.warning);
      }
    } catch (err) {
      if (isOperationCancelledError(err)) throw err;
      warnings.push(
        `Tooling API dependency query skipped: ${err.message}`
      );
    }
  }

  // 2. Collect cached XML or retrieve missing XML in batches by metadataType
  const xmlByComponentKey = new Map();
  const bundleFilesByKey = new Map();
  const missingXmlByType = new Map();

  for (const comp of rootComponents) {
    const cached = await getXmlCacheFn(
      sourceOrgId,
      comp.metadataType,
      comp.fullName
    );
    if (cached?.xml || (Array.isArray(cached?.files) && cached.files.length > 0)) {
      if (cached.xml) {
        xmlByComponentKey.set(
          `${comp.metadataType}::${comp.fullName}`,
          cached.xml
        );
      }
      if (Array.isArray(cached.files) && cached.files.length > 0) {
        bundleFilesByKey.set(
          `${comp.metadataType}::${comp.fullName}`,
          cached.files.map((f) => f.content || '').join('\n')
        );
      }
    } else if (retrieveMissingXml && XML_INSPECTABLE_TYPES.has(comp.metadataType)) {
      if (!missingXmlByType.has(comp.metadataType)) {
        missingXmlByType.set(comp.metadataType, []);
      }
      missingXmlByType.get(comp.metadataType).push(comp.fullName);
    }
  }

  for (const [metadataType, names] of missingXmlByType.entries()) {
    for (let i = 0; i < names.length; i += MAX_RETRIEVE_COMPONENTS) {
      throwIfAborted(signal);
      const batch = names.slice(i, i + MAX_RETRIEVE_COMPONENTS);
      try {
        const retrieved = await retrieveFn(
          sourceOrgId,
          { metadataType, fullNames: batch },
          { asyncMode: false, retrievalDeps: { signal } }
        );
        for (const item of retrieved.components || []) {
          if (item.hasXml && item.xml) {
            xmlByComponentKey.set(
              `${metadataType}::${item.fullName}`,
              item.xml
            );
          }
          if (Array.isArray(item.files) && item.files.length > 0) {
            bundleFilesByKey.set(
              `${metadataType}::${item.fullName}`,
              item.files.map((f) => f.content || '').join('\n')
            );
          }
        }
      } catch (err) {
        if (isOperationCancelledError(err)) throw err;
        warnings.push(
          `XML retrieval for ${metadataType} (${batch.join(', ')}) failed: ${err.message}`
        );
      }
    }
  }

  // 3. Parse static XML/Apex/LWC dependencies for every root component
  const rawEdges = [...toolingEdges];
  const toolingCoveredRoots = new Set();
  for (const e of toolingEdges) {
    toolingCoveredRoots.add(`${e.sourceType}::${e.sourceName.toLowerCase()}`);
    if (e.sourceType === 'Flow') {
      toolingCoveredRoots.add(
        `FlowDefinition::${deriveLogicalName('Flow', e.sourceName).toLowerCase()}`
      );
    }
  }

  const transitiveFlowsToInspect = [];

  for (const comp of rootComponents) {
    const key = `${comp.metadataType}::${comp.fullName}`;
    const xml = xmlByComponentKey.get(key) || null;
    const bundleContent = bundleFilesByKey.get(key) || xml;

    let parsedEdges = [];
    if (comp.metadataType === 'ApexClass' || comp.metadataType === 'ApexTrigger') {
      parsedEdges = parseApexDependencies(
        comp.metadataType,
        comp.fullName,
        xml,
        knownApexClassMap
      );
    } else if (comp.metadataType === 'Flow') {
      parsedEdges = parseFlowDependencies(comp.fullName, xml);
    } else if (comp.metadataType === 'FlowDefinition') {
      parsedEdges = parseFlowDefinitionDependencies(comp.fullName, xml);
      for (const edge of parsedEdges) {
        if (edge.targetType === 'Flow') {
          transitiveFlowsToInspect.push(edge.targetName);
        }
      }
    } else if (comp.metadataType === 'LightningComponentBundle') {
      parsedEdges = parseLwcDependencies(comp.fullName, bundleContent);
    } else if (
      comp.metadataType === 'PermissionSet' ||
      comp.metadataType === 'Profile'
    ) {
      parsedEdges = parsePermissionDependencies(
        comp.metadataType,
        comp.fullName,
        xml
      );
    } else {
      parsedEdges = parseSchemaAndUiDependencies(
        comp.metadataType,
        comp.fullName,
        xml
      );
    }

    rawEdges.push(...parsedEdges);

    // If neither XML nor Tooling API could inspect a component, emit an honest Unknown edge
    const hasTooling = toolingCoveredRoots.has(
      `${comp.metadataType}::${comp.fullName.toLowerCase()}`
    );
    if (!bundleContent && !hasTooling && parsedEdges.length === 0) {
      const inspectable = XML_INSPECTABLE_TYPES.has(comp.metadataType);
      rawEdges.push({
        sourceType: comp.metadataType,
        sourceName: comp.fullName,
        targetType: 'Unknown',
        targetName: inspectable
          ? 'Unverified (XML unavailable)'
          : `Unverified (${comp.metadataType} not parsed)`,
        confidence: 'Unknown',
        detectionMethod: 'Static Analysis Guard',
        evidence: inspectable
          ? 'Component XML could not be retrieved and Tooling API returned no dependency rows; unverified dependencies may exist.'
          : `Static XML parser is not implemented for ${comp.metadataType} and Tooling API returned no dependency rows; unverified dependencies may exist.`,
      });
    }
  }

  // 3b. 1-hop transitive inspection for Flow versions referenced by FlowDefinition roots
  if (transitiveFlowsToInspect.length > 0) {
    const uniqueFlows = Array.from(new Set(transitiveFlowsToInspect));
    const missingFlowNames = [];
    for (const flowName of uniqueFlows) {
      const cachedFlow = await getXmlCacheFn(sourceOrgId, 'Flow', flowName);
      if (cachedFlow?.xml) {
        rawEdges.push(...parseFlowDependencies(flowName, cachedFlow.xml));
      } else if (retrieveMissingXml) {
        missingFlowNames.push(flowName);
      }
    }

    for (let i = 0; i < missingFlowNames.length; i += MAX_RETRIEVE_COMPONENTS) {
      const batch = missingFlowNames.slice(i, i + MAX_RETRIEVE_COMPONENTS);
      try {
        const retrieved = await retrieveFn(
          sourceOrgId,
          { metadataType: 'Flow', fullNames: batch },
          { asyncMode: false }
        );
        for (const item of retrieved.components || []) {
          if (item.hasXml && item.xml) {
            rawEdges.push(...parseFlowDependencies(item.fullName, item.xml));
          }
        }
      } catch (err) {
        warnings.push(
          `Transitive Flow XML retrieval (${batch.join(', ')}) failed: ${err.message}`
        );
      }
    }
  }

  // 4. Deduplicate edges keeping highest confidence and avoiding self-loops
  const edgeMap = new Map();
  for (const edge of rawEdges) {
    if (
      edge.sourceType === edge.targetType &&
      edge.sourceName.toLowerCase() === edge.targetName.toLowerCase()
    ) {
      continue;
    }

    const dedupKey = `${edge.sourceType}::${edge.sourceName.toLowerCase()}::${edge.targetType}::${edge.targetName.toLowerCase()}`;
    const existing = edgeMap.get(dedupKey);
    if (!existing) {
      edgeMap.set(dedupKey, edge);
    } else if (
      (CONFIDENCE_RANK[edge.confidence] || 0) >
      (CONFIDENCE_RANK[existing.confidence] || 0)
    ) {
      edgeMap.set(dedupKey, {
        ...edge,
        evidence:
          edge.evidence === existing.evidence
            ? edge.evidence
            : `${edge.evidence}; ${existing.evidence}`,
      });
    }
  }

  // 5. Evaluate each dependency against package membership, source org, and target org inventories
  const packageKeys = new Set(
    rootComponents.map((c) => getComponentLookupKey(c.metadataType, c.fullName))
  );

  // Cache which metadata types have been synced in source/target orgs
  const syncedCache = new Map();
  const isTypeSyncedInOrg = async (orgId, metadataType) => {
    if (!orgId || metadataType === 'Unknown') return false;
    const key = `${orgId}::${metadataType}`;
    if (syncedCache.has(key)) return syncedCache.get(key);
    const sync = await getLastSuccessfulSync(orgId, metadataType);
    const synced = Boolean(sync);
    syncedCache.set(key, synced);
    return synced;
  };

  const finalEdges = [];
  for (const edge of edgeMap.values()) {
    if (edge.confidence === 'Unknown') {
      finalEdges.push({
        ...edge,
        inPackage: false,
        existsInSourceOrg: true,
        existsInTargetOrg: null,
        missingStatus: 'Unverified',
      });
      continue;
    }

    const targetKey = getComponentLookupKey(edge.targetType, edge.targetName);
    const inPackage = packageKeys.has(targetKey);

    let existsInSourceOrg = null;
    if (await isTypeSyncedInOrg(sourceOrgId, edge.targetType)) {
      const m = await findInventoryComponentMatches(
        sourceOrgId,
        edge.targetType,
        edge.targetName
      );
      existsInSourceOrg = Boolean(
        m.exactActive || m.caseInsensitiveActive || (edge.targetType === 'Flow' && m.logicalActive)
      );
    }

    let existsInTargetOrg = null;
    if (targetOrgId && (await isTypeSyncedInOrg(targetOrgId, edge.targetType))) {
      const m = await findInventoryComponentMatches(
        targetOrgId,
        edge.targetType,
        edge.targetName
      );
      existsInTargetOrg = Boolean(
        m.exactActive || m.caseInsensitiveActive || (edge.targetType === 'Flow' && m.logicalActive)
      );
    }

    let missingStatus = 'In Package';
    if (!inPackage) {
      if (existsInTargetOrg === true) {
        missingStatus = 'In Target Org';
      } else {
        missingStatus = 'Missing';
      }
    }

    finalEdges.push({
      ...edge,
      inPackage,
      existsInSourceOrg,
      existsInTargetOrg,
      missingStatus,
    });
  }

  const verifiedCount = finalEdges.filter((e) => e.confidence === 'Verified').length;
  const inferredCount = finalEdges.filter((e) => e.confidence === 'Inferred').length;
  const unknownCount = finalEdges.filter((e) => e.confidence === 'Unknown').length;
  const missingFromPackageCount = finalEdges.filter(
    (e) => e.confidence !== 'Unknown' && !e.inPackage
  ).length;
  const missingFromTargetCount = finalEdges.filter(
    (e) => e.confidence !== 'Unknown' && !e.inPackage && e.existsInTargetOrg !== true
  ).length;

  const summary = {
    rootCount: rootComponents.length,
    totalEdges: finalEdges.length,
    verifiedCount,
    inferredCount,
    unknownCount,
    missingFromPackageCount,
    missingFromTargetCount,
  };

  if (!toolingSupported && useToolingDependencyApi) {
    // Warning already added if Tooling query failed
  }

  const status =
    warnings.length > 0 || unknownCount > 0
      ? 'Completed with Warnings'
      : 'Completed';

  return saveDependencyAnalysis({
    packageId,
    packageName,
    sourceOrg,
    targetOrg,
    status,
    rootComponents,
    summary,
    warnings,
    edges: finalEdges,
  });
}

export async function getDependencyAnalysis(analysisId) {
  const analysis = await getDependencyAnalysisById(analysisId);
  if (!analysis) {
    throw new AppError(
      `Dependency analysis "${analysisId}" not found.`,
      404,
      'ANALYSIS_NOT_FOUND'
    );
  }
  return analysis;
}

export async function getDependencyAnalysisGraph(analysisId) {
  const analysis = await getDependencyAnalysis(analysisId);
  return buildDependencyGraph(analysis);
}

export async function getDependencyAnalysisHistory({ packageId = null, limit = 25 } = {}) {
  return listDependencyAnalyses({ packageId, limit });
}

export async function removeDependencyAnalysis(analysisId) {
  const deleted = await deleteDependencyAnalysis(analysisId);
  if (!deleted) {
    throw new AppError(
      `Dependency analysis "${analysisId}" not found.`,
      404,
      'ANALYSIS_NOT_FOUND'
    );
  }
  return { deleted: true, analysisId };
}
