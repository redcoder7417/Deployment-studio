import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import { deriveLogicalName } from './metadata.normalizer.js';
import { listMetadataComponents } from './metadata.service.js';
import {
  findInventoryComponentMatches,
  getLastSuccessfulSync,
} from './metadataStore.js';
import { validateAvailabilityRequest } from './metadata.validator.js';

function summarizeOrgMatch(matches, fullName, metadataType) {
  if (matches.exactActive) {
    return {
      exists: true,
      matchType: 'exact',
      component: matches.exactActive,
      note: null,
    };
  }

  if (matches.caseInsensitiveActive) {
    return {
      exists: true,
      matchType: 'case_mismatch',
      component: matches.caseInsensitiveActive,
      note: `Case differs in org ("${matches.caseInsensitiveActive.fullName}" vs "${fullName}").`,
    };
  }

  if (metadataType === 'Flow' && matches.logicalActive) {
    return {
      exists: true,
      matchType: 'logical_version_mismatch',
      component: matches.logicalActive,
      note: `Flow exists under different active version ("${matches.logicalActive.fullName}").`,
    };
  }

  if (matches.exactDeleted) {
    return {
      exists: false,
      matchType: 'deleted',
      component: matches.exactDeleted,
      note: `Previously inventoried; marked Deleted on ${matches.exactDeleted.deletedAt || 'latest sync'}.`,
    };
  }

  const logicalName = deriveLogicalName(metadataType, fullName);
  const standardFieldNote =
    metadataType === 'CustomField' && !fullName.includes('__c')
      ? `Standard Salesforce field "${logicalName}" is not returned by Metadata API listMetadata(CustomField); verify via SObject describe.`
      : null;

  return {
    exists: false,
    matchType: 'missing',
    component: null,
    note: standardFieldNote,
  };
}

function buildOrgSidePayload(orgSyncState, matchSummary) {
  if (!orgSyncState.ok) {
    return {
      verified: false,
      exists: null,
      status: 'Unverified',
      error: orgSyncState.error,
    };
  }

  if (!orgSyncState.synced) {
    return {
      verified: false,
      exists: null,
      status: 'Not Synced',
      error: 'Inventory has not been synced for this metadata type.',
    };
  }

  const comp = matchSummary.component;
  return {
    verified: true,
    exists: matchSummary.exists,
    matchType: matchSummary.matchType,
    fullName: comp?.fullName || null,
    status: matchSummary.exists
      ? comp?.status || 'Available'
      : matchSummary.matchType === 'deleted'
        ? 'Deleted'
        : 'Missing',
    apiVersion: comp?.apiVersion ?? null,
    namespacePrefix: comp?.namespacePrefix ?? null,
    lastModifiedDate: comp?.lastModifiedDate || null,
    hasXml: Boolean(comp?.hasXml),
    xmlChecksum: comp?.xmlChecksum || null,
  };
}

/**
 * Checks whether a list of metadata components exists in both a source and target org.
 * Evaluates both orgs in parallel so a failure in one does not hide the other.
 */
export async function checkCrossOrgAvailability(
  body,
  { listComponentsFn = listMetadataComponents } = {}
) {
  const { sourceOrgId, targetOrgId, components, refresh, autoSync } =
    validateAvailabilityRequest(body);

  const [sourceOrg, targetOrg] = await Promise.all([
    findOrganizationByIdRaw(sourceOrgId),
    findOrganizationByIdRaw(targetOrgId),
  ]);

  if (!sourceOrg) {
    throw new AppError(
      `Source organization "${sourceOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }
  if (!targetOrg) {
    throw new AppError(
      `Target organization "${targetOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  const uniqueTypes = Array.from(
    new Set(components.map((c) => c.metadataType))
  );

  const syncStatusMap = new Map(); // `${orgId}::${type}` -> { ok, synced, syncedAt, error }

  const ensureOrgTypeReady = async (orgId, metadataType) => {
    const key = `${orgId}::${metadataType}`;
    try {
      const priorSync = await getLastSuccessfulSync(orgId, metadataType);

      if (!refresh && priorSync) {
        syncStatusMap.set(key, {
          ok: true,
          synced: true,
          syncedAt: priorSync.completedAt || priorSync.startedAt,
          cached: true,
          error: null,
        });
        return;
      }

      if (!refresh && !priorSync && !autoSync) {
        syncStatusMap.set(key, {
          ok: true,
          synced: false,
          syncedAt: null,
          cached: false,
          error: null,
        });
        return;
      }

      const result = await listComponentsFn(orgId, metadataType, {
        refresh: Boolean(refresh),
        refreshMode: 'full',
      });

      syncStatusMap.set(key, {
        ok: true,
        synced: true,
        syncedAt: result.retrievedAt,
        cached: Boolean(result.cached),
        error: null,
      });
    } catch (err) {
      syncStatusMap.set(key, {
        ok: false,
        synced: false,
        syncedAt: null,
        cached: false,
        error: err.message || 'Failed to inspect organization metadata.',
      });
    }
  };

  // Sync/verify required metadata types across both orgs in parallel
  const tasks = [];
  for (const metadataType of uniqueTypes) {
    tasks.push(ensureOrgTypeReady(sourceOrgId, metadataType));
    tasks.push(ensureOrgTypeReady(targetOrgId, metadataType));
  }
  await Promise.allSettled(tasks);

  const results = [];
  const summary = {
    total: components.length,
    availableInBoth: 0,
    sourceOnly: 0,
    targetOnly: 0,
    missingInBoth: 0,
    unverified: 0,
  };

  for (const item of components) {
    const sourceState = syncStatusMap.get(
      `${sourceOrgId}::${item.metadataType}`
    ) || { ok: false, synced: false, error: 'Sync state unavailable' };

    const targetState = syncStatusMap.get(
      `${targetOrgId}::${item.metadataType}`
    ) || { ok: false, synced: false, error: 'Sync state unavailable' };

    const [sourceMatches, targetMatches] = await Promise.all([
      sourceState.ok && sourceState.synced
        ? findInventoryComponentMatches(
            sourceOrgId,
            item.metadataType,
            item.fullName
          )
        : Promise.resolve({
            exactActive: null,
            exactDeleted: null,
            caseInsensitiveActive: null,
            logicalActive: null,
          }),
      targetState.ok && targetState.synced
        ? findInventoryComponentMatches(
            targetOrgId,
            item.metadataType,
            item.fullName
          )
        : Promise.resolve({
            exactActive: null,
            exactDeleted: null,
            caseInsensitiveActive: null,
            logicalActive: null,
          }),
    ]);

    const sourceMatchSummary = summarizeOrgMatch(
      sourceMatches,
      item.fullName,
      item.metadataType
    );
    const targetMatchSummary = summarizeOrgMatch(
      targetMatches,
      item.fullName,
      item.metadataType
    );

    const sourcePayload = buildOrgSidePayload(sourceState, sourceMatchSummary);
    const targetPayload = buildOrgSidePayload(targetState, targetMatchSummary);

    let availabilityStatus = 'UNVERIFIED';
    if (sourcePayload.verified && targetPayload.verified) {
      if (sourcePayload.exists && targetPayload.exists) {
        availabilityStatus = 'AVAILABLE_IN_BOTH';
        summary.availableInBoth += 1;
      } else if (sourcePayload.exists && !targetPayload.exists) {
        availabilityStatus = 'SOURCE_ONLY';
        summary.sourceOnly += 1;
      } else if (!sourcePayload.exists && targetPayload.exists) {
        availabilityStatus = 'TARGET_ONLY';
        summary.targetOnly += 1;
      } else {
        availabilityStatus = 'MISSING_IN_BOTH';
        summary.missingInBoth += 1;
      }
    } else {
      summary.unverified += 1;
    }

    let xmlComparison = 'UNRETRIEVED';
    if (
      availabilityStatus === 'AVAILABLE_IN_BOTH' &&
      sourcePayload.xmlChecksum &&
      targetPayload.xmlChecksum
    ) {
      xmlComparison =
        sourcePayload.xmlChecksum === targetPayload.xmlChecksum
          ? 'IDENTICAL_XML'
          : 'DIFFERENT_XML';
    }

    const notes = [];
    if (sourceMatchSummary.note) notes.push(`Source: ${sourceMatchSummary.note}`);
    if (targetMatchSummary.note) notes.push(`Target: ${targetMatchSummary.note}`);
    if (sourcePayload.error) notes.push(`Source Error: ${sourcePayload.error}`);
    if (targetPayload.error) notes.push(`Target Error: ${targetPayload.error}`);

    results.push({
      metadataType: item.metadataType,
      fullName: item.fullName,
      availabilityStatus,
      xmlComparison,
      source: sourcePayload,
      target: targetPayload,
      notes,
    });
  }

  return {
    sourceOrg: {
      id: sourceOrg.id,
      name: sourceOrg.name,
      alias: sourceOrg.alias,
      environmentType: sourceOrg.environmentType,
    },
    targetOrg: {
      id: targetOrg.id,
      name: targetOrg.name,
      alias: targetOrg.alias,
      environmentType: targetOrg.environmentType,
    },
    checkedAt: new Date().toISOString(),
    summary,
    results,
  };
}
