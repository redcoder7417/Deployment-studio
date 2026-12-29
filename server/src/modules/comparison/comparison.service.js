import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import {
  isOperationCancelledError,
  throwIfAborted,
} from '../../utils/operationRegistry.js';
import {
  discoverMetadataTypes,
  listMetadataComponents,
  retrieveMetadataComponents,
} from '../metadata/metadata.service.js';
import { getComponentXmlCache } from '../metadata/metadataStore.js';
import {
  compareTypeInventories,
  computeLineDiff,
} from './comparison.engine.js';
import {
  deleteComparisonRun,
  getComparisonById,
  listComparisonRuns,
  saveComparisonRun,
} from './comparison.store.js';
import {
  validateComparisonRequest,
  validateComponentComparisonRequest,
} from './comparison.validator.js';

/**
 * Executes a full or filtered organization-to-organization metadata comparison,
 * handling unsupported metadata types gracefully and persisting results.
 */
export async function runOrgComparison(
  body,
  {
    discoverTypesFn = discoverMetadataTypes,
    listComponentsFn = listMetadataComponents,
    signal = undefined,
  } = {}
) {
  throwIfAborted(signal);
  const { sourceOrgId, targetOrgId, metadataTypes, objectName, scope, refresh } =
    validateComparisonRequest(body);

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

  const startedAt = new Date().toISOString();

  // Discover metadata type support in both orgs
  const [srcDescRes, tgtDescRes] = await Promise.allSettled([
    discoverTypesFn(sourceOrgId, { refresh, signal }),
    discoverTypesFn(targetOrgId, { refresh, signal }),
  ]);

  if (srcDescRes.status === 'rejected') {
    if (isOperationCancelledError(srcDescRes.reason)) throw srcDescRes.reason;
    throw new AppError(
      `Source organization "${sourceOrg.name}" failed metadata discovery: ${srcDescRes.reason?.message}`,
      srcDescRes.reason?.statusCode || 502,
      srcDescRes.reason?.code || 'SOURCE_ORG_FAILED'
    );
  }
  if (tgtDescRes.status === 'rejected') {
    if (isOperationCancelledError(tgtDescRes.reason)) throw tgtDescRes.reason;
    throw new AppError(
      `Target organization "${targetOrg.name}" failed metadata discovery: ${tgtDescRes.reason?.message}`,
      tgtDescRes.reason?.statusCode || 502,
      tgtDescRes.reason?.code || 'TARGET_ORG_FAILED'
    );
  }

  const srcTypeMap = new Map(
    (srcDescRes.value.types || []).map((t) => [t.name, t])
  );
  const tgtTypeMap = new Map(
    (tgtDescRes.value.types || []).map((t) => [t.name, t])
  );

  const unsupportedTypes = [];
  const warnings = [];
  const supportedToCompare = [];

  const targetTypeNames =
    scope === 'all'
      ? Array.from(
          new Set(
            (srcDescRes.value.types || [])
              .filter((t) => t.supported)
              .map((t) => t.name)
          )
        )
      : metadataTypes;

  for (const typeName of targetTypeNames) {
    const srcSupport = srcTypeMap.get(typeName)?.supported ?? false;
    const tgtSupport = tgtTypeMap.get(typeName)?.supported ?? false;

    if (!srcSupport || !tgtSupport) {
      const reason = !srcSupport && !tgtSupport
        ? 'Unsupported in both organizations'
        : !srcSupport
          ? `Unsupported in ${sourceOrg.name}`
          : `Unsupported in ${targetOrg.name}`;
      unsupportedTypes.push({
        metadataType: typeName,
        sourceSupported: srcSupport,
        targetSupported: tgtSupport,
        reason,
      });
      warnings.push(`${typeName} skipped: ${reason}.`);
    } else {
      supportedToCompare.push(typeName);
    }
  }

  const allItems = [];
  let hasXmlAssisted = false;

  // Compare each supported metadata type across source and target
  for (const typeName of supportedToCompare) {
    throwIfAborted(signal);
    const listOpts =
      typeName === 'CustomField' && objectName
        ? { refresh, objectName, signal }
        : { refresh, signal };

    const [srcInvRes, tgtInvRes] = await Promise.allSettled([
      listComponentsFn(sourceOrgId, typeName, listOpts),
      listComponentsFn(targetOrgId, typeName, listOpts),
    ]);

    if (srcInvRes.status === 'rejected' || tgtInvRes.status === 'rejected') {
      if (srcInvRes.status === 'rejected' && isOperationCancelledError(srcInvRes.reason)) {
        throw srcInvRes.reason;
      }
      if (tgtInvRes.status === 'rejected' && isOperationCancelledError(tgtInvRes.reason)) {
        throw tgtInvRes.reason;
      }
      const reasons = [];
      if (srcInvRes.status === 'rejected') {
        reasons.push(`${sourceOrg.name}: ${srcInvRes.reason?.message}`);
      }
      if (tgtInvRes.status === 'rejected') {
        reasons.push(`${targetOrg.name}: ${tgtInvRes.reason?.message}`);
      }
      warnings.push(`${typeName} could not be compared (${reasons.join('; ')}).`);
      continue;
    }

    const srcInv = srcInvRes.value;
    const tgtInv = tgtInvRes.value;

    for (const w of srcInv.warnings || []) {
      warnings.push(`${sourceOrg.alias} (${typeName}): ${w}`);
    }
    for (const w of tgtInv.warnings || []) {
      warnings.push(`${targetOrg.alias} (${typeName}): ${w}`);
    }

    const typeItems = compareTypeInventories({
      metadataType: typeName,
      sourceComponents: srcInv.components || [],
      targetComponents: tgtInv.components || [],
    });

    if (typeItems.some((item) => item.comparisonBasis === 'xml_checksum')) {
      hasXmlAssisted = true;
    }

    allItems.push(...typeItems);
  }

  const summary = {
    totalCompared: allItems.length,
    added: allItems.filter((i) => i.changeType === 'Added').length,
    modified: allItems.filter((i) => i.changeType === 'Modified').length,
    deleted: allItems.filter((i) => i.changeType === 'Deleted').length,
    unchanged: allItems.filter((i) => i.changeType === 'Unchanged').length,
  };

  const completedAt = new Date().toISOString();
  const status =
    warnings.length > 0 ? 'Completed with Warnings' : 'Completed';

  return saveComparisonRun({
    sourceOrg,
    targetOrg,
    metadataTypes: targetTypeNames,
    comparisonMode: hasXmlAssisted ? 'xml_assisted' : 'inventory',
    status,
    summary,
    unsupportedTypes,
    warnings,
    startedAt,
    completedAt,
    items: allItems,
  });
}

export async function getComparisonHistory({ limit = 20 } = {}) {
  return listComparisonRuns({ limit });
}

export async function getComparisonDetails(comparisonId, filters = {}) {
  const comparison = await getComparisonById(comparisonId, filters);
  if (!comparison) {
    throw new AppError(
      `Comparison run "${comparisonId}" not found.`,
      404,
      'COMPARISON_NOT_FOUND'
    );
  }
  return comparison;
}

export async function removeComparison(comparisonId) {
  const deleted = await deleteComparisonRun(comparisonId);
  if (!deleted) {
    throw new AppError(
      `Comparison run "${comparisonId}" not found.`,
      404,
      'COMPARISON_NOT_FOUND'
    );
  }
  return { deleted: true, comparisonId };
}

function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula prefixes
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export async function exportComparisonData(
  comparisonId,
  { format = 'json', changeType = null, metadataType = null, search = null } = {}
) {
  const normalizedFormat = String(format || 'json').toLowerCase();
  if (normalizedFormat !== 'json' && normalizedFormat !== 'csv') {
    throw new AppError(
      'Export format must be "csv" or "json".',
      400,
      'INVALID_EXPORT_FORMAT'
    );
  }

  const comparison = await getComparisonDetails(comparisonId, {
    changeType,
    metadataType,
    search,
  });

  const baseName = `deploy-studio-comparison-${comparison.sourceOrg.alias}-vs-${comparison.targetOrg.alias}`;

  if (normalizedFormat === 'json') {
    return {
      format: 'json',
      contentType: 'application/json; charset=utf-8',
      fileName: `${baseName}.json`,
      content: JSON.stringify(comparison, null, 2),
    };
  }

  const headers = [
    'Metadata Type',
    'Component API Name',
    'Change Type',
    'Comparison Basis',
    'Source Exists',
    'Source API Version',
    'Source Last Modified',
    'Target Exists',
    'Target API Version',
    'Target Last Modified',
    'Difference Summary',
  ];

  const rows = comparison.items.map((item) => [
    item.metadataType,
    item.fullName,
    item.changeType,
    item.comparisonBasis,
    item.sourceExists ? 'Yes' : 'No',
    item.source?.apiVersion ?? '',
    item.source?.lastModifiedDate ?? '',
    item.targetExists ? 'Yes' : 'No',
    item.target?.apiVersion ?? '',
    item.target?.lastModifiedDate ?? '',
    item.changeSummary || '',
  ]);

  const csvLines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];

  return {
    format: 'csv',
    contentType: 'text/csv; charset=utf-8',
    fileName: `${baseName}.csv`,
    content: csvLines.join('\r\n'),
  };
}

/**
 * Performs a component-level comparison between source and target orgs,
 * retrieving XML on demand if not already cached and computing line-level diffs.
 */
export async function compareComponentDetail(
  body,
  {
    listComponentsFn = listMetadataComponents,
    retrieveFn = retrieveMetadataComponents,
    getXmlCacheFn = getComponentXmlCache,
  } = {}
) {
  const {
    sourceOrgId,
    targetOrgId,
    metadataType,
    fullName,
    targetFullName,
    refresh,
  } = validateComponentComparisonRequest(body);

  const [sourceOrg, targetOrg] = await Promise.all([
    findOrganizationByIdRaw(sourceOrgId),
    findOrganizationByIdRaw(targetOrgId),
  ]);

  if (!sourceOrg) {
    throw new AppError(`Source organization "${sourceOrgId}" not found.`, 404, 'ORG_NOT_FOUND');
  }
  if (!targetOrg) {
    throw new AppError(`Target organization "${targetOrgId}" not found.`, 404, 'ORG_NOT_FOUND');
  }

  const [srcInv, tgtInv] = await Promise.all([
    listComponentsFn(sourceOrgId, metadataType, { refresh: false }),
    listComponentsFn(targetOrgId, metadataType, { refresh: false }),
  ]);

  const srcComp =
    (srcInv.components || []).find(
      (c) => c.fullName.toLowerCase() === fullName.toLowerCase()
    ) || null;
  const tgtComp =
    (tgtInv.components || []).find(
      (c) => c.fullName.toLowerCase() === targetFullName.toLowerCase()
    ) || null;

  if (!srcComp && !tgtComp) {
    throw new AppError(
      `Component "${fullName}" (${metadataType}) was not found in either organization.`,
      404,
      'COMPONENT_NOT_FOUND'
    );
  }

  const warnings = [];

  const fetchXmlForSide = async (orgId, comp, orgLabel) => {
    if (!comp) return null;
    if (!refresh) {
      const cached = await getXmlCacheFn(orgId, metadataType, comp.fullName);
      if (cached?.xml) {
        return cached;
      }
    }
    try {
      const ret = await retrieveFn(
        orgId,
        { metadataType, fullNames: [comp.fullName] },
        { asyncMode: false }
      );
      const first = ret.components?.[0];
      if (!first?.hasXml) {
        warnings.push(`No XML returned for ${comp.fullName} in ${orgLabel}.`);
        return null;
      }
      return {
        xml: first.xml,
        metaXml: first.metaXml || null,
        primaryFileName: first.primaryFileName,
        retrievedAt: first.retrievedAt,
        xmlChecksum: null,
      };
    } catch (err) {
      warnings.push(
        `XML retrieval failed in ${orgLabel}: ${err.message}`
      );
      return null;
    }
  };

  const [srcXmlEntry, tgtXmlEntry] = await Promise.all([
    fetchXmlForSide(sourceOrgId, srcComp, sourceOrg.name),
    fetchXmlForSide(targetOrgId, tgtComp, targetOrg.name),
  ]);

  let changeType = 'Unchanged';
  let comparisonBasis = 'normalized_metadata';
  let xmlComparison = 'UNRETRIEVED';
  let diff = null;
  let metaDiff = null;

  if (srcComp && !tgtComp) {
    changeType = 'Added';
    comparisonBasis = 'presence';
    if (srcXmlEntry?.xml) {
      diff = computeLineDiff(srcXmlEntry.xml, '');
    }
  } else if (!srcComp && tgtComp) {
    changeType = 'Deleted';
    comparisonBasis = 'presence';
    if (tgtXmlEntry?.xml) {
      diff = computeLineDiff('', tgtXmlEntry.xml);
    }
  } else if (srcXmlEntry?.xml && tgtXmlEntry?.xml) {
    comparisonBasis = 'xml_content';
    diff = computeLineDiff(srcXmlEntry.xml, tgtXmlEntry.xml);
    if (srcXmlEntry.metaXml || tgtXmlEntry.metaXml) {
      metaDiff = computeLineDiff(
        srcXmlEntry.metaXml || '',
        tgtXmlEntry.metaXml || ''
      );
    }

    const metaChanged = metaDiff ? !metaDiff.identical : false;
    if (diff.identical && !metaChanged) {
      changeType = 'Unchanged';
      xmlComparison = 'IDENTICAL_XML';
    } else {
      changeType = 'Modified';
      xmlComparison = 'DIFFERENT_XML';
    }
  } else {
    // Fallback to normalized metadata comparison if XML failed
    const singleDiff = compareTypeInventories({
      metadataType,
      sourceComponents: srcComp ? [srcComp] : [],
      targetComponents: tgtComp ? [tgtComp] : [],
    })[0];
    changeType = singleDiff?.changeType || 'Modified';
  }

  return {
    metadataType,
    fullName: srcComp?.fullName || fullName,
    targetFullName: tgtComp?.fullName || targetFullName,
    changeType,
    comparisonBasis,
    xmlComparison,
    sourceOrg: { id: sourceOrg.id, name: sourceOrg.name, alias: sourceOrg.alias },
    targetOrg: { id: targetOrg.id, name: targetOrg.name, alias: targetOrg.alias },
    source: srcComp
      ? {
          ...srcComp,
          hasXml: Boolean(srcXmlEntry?.xml),
          primaryFileName: srcXmlEntry?.primaryFileName || srcComp.fileName,
          xml: srcXmlEntry?.xml || null,
          metaXml: srcXmlEntry?.metaXml || null,
        }
      : null,
    target: tgtComp
      ? {
          ...tgtComp,
          hasXml: Boolean(tgtXmlEntry?.xml),
          primaryFileName: tgtXmlEntry?.primaryFileName || tgtComp.fileName,
          xml: tgtXmlEntry?.xml || null,
          metaXml: tgtXmlEntry?.metaXml || null,
        }
      : null,
    diff,
    metaDiff,
    warnings,
    comparedAt: new Date().toISOString(),
  };
}
