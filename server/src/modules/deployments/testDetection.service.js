import { queryTooling } from '../../integrations/salesforce/toolingApi.client.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import {
  getCachedInventory,
  getComponentXmlCache,
} from '../metadata/metadataStore.js';

const TEST_ANNOTATION_RE = /@isTest\b|\btestMethod\b/i;
const TEST_NAME_RE = /(?:Test|Tests|_Test)$/i;
const TEST_PREFIX_RE = /^Test[A-Z_]/;

export function hasApexTestAnnotation(bodyText) {
  return TEST_ANNOTATION_RE.test(String(bodyText || ''));
}

export function matchesApexTestNaming(className) {
  const name = String(className || '').trim();
  if (!name) return false;
  return TEST_NAME_RE.test(name) || TEST_PREFIX_RE.test(name);
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deriveApexStems(name) {
  const clean = String(name || '').trim();
  if (!clean) return [];
  const stems = new Set([clean.toLowerCase()]);
  const stripped = clean
    .replace(/(?:Controller|Service|Handler|Helper|Trigger|Batch|Queueable|Schedulable|Impl)$/i, '')
    .trim();
  if (stripped && stripped.length >= 2) {
    stems.add(stripped.toLowerCase());
  }
  return Array.from(stems);
}

function buildNameMatchersForPackagedApex(nonTestApexNames) {
  const patterns = [];
  for (const name of nonTestApexNames) {
    for (const stem of deriveApexStems(name)) {
      patterns.push(`${stem}test`);
      patterns.push(`${stem}tests`);
      patterns.push(`${stem}_test`);
      patterns.push(`test${stem}`);
      patterns.push(`test_${stem}`);
    }
  }
  return new Set(patterns);
}

function extractBodyTextFromXmlCache(cached) {
  if (!cached) return '';
  if (cached.xml && typeof cached.xml === 'string') return cached.xml;
  if (Array.isArray(cached.files)) {
    return cached.files.map((f) => String(f?.content || '')).join('\n');
  }
  return '';
}

async function fetchOrgApexSignals(
  orgId,
  {
    authRunner = withOrgAuthRetry,
    queryToolingFn = queryTooling,
    getCachedInventoryFn = getCachedInventory,
    getComponentXmlCacheFn = getComponentXmlCache,
    signal = undefined,
  }
) {
  const warnings = [];
  const byName = new Map();

  const recordEntry = ({
    name,
    namespacePrefix = null,
    body = '',
    status = 'Active',
    source = 'Inventory',
  }) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const prev = byName.get(cleanName) || {
      name: cleanName,
      namespacePrefix: namespacePrefix || null,
      body: '',
      status: status || 'Active',
      sources: new Set(),
    };
    if (body && body.length > prev.body.length) {
      prev.body = body;
    }
    if (namespacePrefix) prev.namespacePrefix = namespacePrefix;
    if (status) prev.status = status;
    prev.sources.add(source);
    byName.set(cleanName, prev);
  };

  // 1. Seed from local cached inventory & XML cache first (fast, works offline too)
  try {
    const inv = await getCachedInventoryFn(orgId, 'ApexClass');
    const items = inv?.components || [];
    for (const item of items) {
      let cachedBody = '';
      if (item.hasXml) {
        const xmlRow = await getComponentXmlCacheFn(
          orgId,
          'ApexClass',
          item.fullName
        ).catch(() => null);
        cachedBody = extractBodyTextFromXmlCache(xmlRow);
      }
      recordEntry({
        name: item.name || item.fullName,
        namespacePrefix: item.namespacePrefix || null,
        body: cachedBody,
        status: item.status || 'Active',
        source: cachedBody ? 'Cached XML' : 'Cached Inventory',
      });
    }
  } catch {
    // Non-fatal
  }

  // 2. Query live Tooling API for @isTest bodies (unmanaged local classes)
  try {
    let records = [];
    try {
      const res = await authRunner(orgId, (creds) =>
        queryToolingFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          soql: 'SELECT Id, Name, NamespacePrefix, Status, Body FROM ApexClass WHERE NamespacePrefix = null ORDER BY Name ASC',
          apiVersion: creds.apiVersion,
          signal,
        })
      );
      records = res?.records || [];
    } catch (bodyErr) {
      // Fallback if Body field is unavailable or query is restricted
      const fallbackRes = await authRunner(orgId, (creds) =>
        queryToolingFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          soql: 'SELECT Id, Name, NamespacePrefix, Status FROM ApexClass WHERE NamespacePrefix = null ORDER BY Name ASC',
          apiVersion: creds.apiVersion,
          signal,
        })
      );
      records = fallbackRes?.records || [];
      warnings.push(
        `Apex class Body could not be inspected (${bodyErr.message}); used naming conventions as fallback.`
      );
    }

    for (const rec of records) {
      recordEntry({
        name: rec.Name,
        namespacePrefix: rec.NamespacePrefix || null,
        body: typeof rec.Body === 'string' ? rec.Body : '',
        status: rec.Status || 'Active',
        source: typeof rec.Body === 'string' && rec.Body ? 'Tooling Body' : 'Tooling API',
      });
    }
  } catch (err) {
    warnings.push(`Tooling API query failed for org ${orgId}: ${err.message}`);
  }

  return { byName, warnings };
}

/**
 * Auto-detects Apex @isTest classes from the selected package and connected Source/Target orgs,
 * ranks direct package/reference/naming matches ahead of other present org test classes,
 * and returns comma-separated test class strings formatted for RunSpecifiedTests.
 */
export async function detectPackageTestClasses(body = {}, deps = {}) {
  const {
    sourceOrgId = null,
    targetOrgId = null,
    packageId = null,
    components: rawComponents = null,
  } = body;

  if (!sourceOrgId && !targetOrgId) {
    throw new AppError(
      'At least one connected organization (targetOrgId or sourceOrgId) is required to detect test classes.',
      400,
      'VALIDATION_ERROR'
    );
  }

  let components = Array.isArray(rawComponents) ? rawComponents : [];
  let effectiveSourceOrgId = sourceOrgId || null;
  let effectiveTargetOrgId = targetOrgId || null;

  if (packageId) {
    const pkg = await getDeploymentPackageById(packageId);
    if (!pkg) {
      throw new AppError(`Package "${packageId}" not found.`, 404, 'PACKAGE_NOT_FOUND');
    }
    components = pkg.components || [];
    if (!effectiveSourceOrgId && pkg.sourceOrgId) effectiveSourceOrgId = pkg.sourceOrgId;
    if (!effectiveTargetOrgId && pkg.targetOrgId) effectiveTargetOrgId = pkg.targetOrgId;
  }

  if (effectiveTargetOrgId) {
    const tgt = await findOrganizationByIdRaw(effectiveTargetOrgId);
    if (!tgt) {
      throw new AppError('Target organization not found.', 404, 'TARGET_ORG_NOT_FOUND');
    }
  }
  if (effectiveSourceOrgId) {
    const src = await findOrganizationByIdRaw(effectiveSourceOrgId);
    if (!src) {
      throw new AppError('Source organization not found.', 404, 'SOURCE_ORG_NOT_FOUND');
    }
  }

  const packagedApexClasses = new Set(
    components
      .filter((c) => c?.metadataType === 'ApexClass' && c?.fullName)
      .map((c) => String(c.fullName).trim())
  );
  const packagedApexTriggers = new Set(
    components
      .filter((c) => c?.metadataType === 'ApexTrigger' && c?.fullName)
      .map((c) => String(c.fullName).trim())
  );
  const hasApexInPackage =
    packagedApexClasses.size > 0 || packagedApexTriggers.size > 0;

  const warnings = [];
  const targetSignals = effectiveTargetOrgId
    ? await fetchOrgApexSignals(effectiveTargetOrgId, deps)
    : { byName: new Map(), warnings: [] };
  warnings.push(...targetSignals.warnings);

  const sourceSignals =
    effectiveSourceOrgId && effectiveSourceOrgId !== effectiveTargetOrgId
      ? await fetchOrgApexSignals(effectiveSourceOrgId, deps)
      : effectiveSourceOrgId
        ? targetSignals
        : { byName: new Map(), warnings: [] };
  if (effectiveSourceOrgId !== effectiveTargetOrgId) {
    warnings.push(...sourceSignals.warnings);
  }

  const allClassNames = new Set([
    ...packagedApexClasses,
    ...targetSignals.byName.keys(),
    ...sourceSignals.byName.keys(),
  ]);

  // First determine which Apex classes in the package are NOT themselves test classes
  const mergedRecords = new Map();
  for (const name of allClassNames) {
    const tgtRec = targetSignals.byName.get(name);
    const srcRec = sourceSignals.byName.get(name);
    const namespacePrefix =
      tgtRec?.namespacePrefix || srcRec?.namespacePrefix || null;
    if (namespacePrefix) {
      // Skip managed package classes: RunSpecifiedTests operates on local unmanaged tests
      continue;
    }

    const bodyText = srcRec?.body || tgtRec?.body || '';
    const hasBody = Boolean(bodyText);
    const isTest = hasBody
      ? hasApexTestAnnotation(bodyText)
      : matchesApexTestNaming(name);

    const status = tgtRec?.status || srcRec?.status || 'Active';
    if (String(status).toLowerCase() === 'deleted') continue;

    mergedRecords.set(name, {
      name,
      body: bodyText,
      hasBody,
      isTest,
      detectionMethod: hasBody ? '@isTest annotation' : 'Test naming convention',
      inPackage: packagedApexClasses.has(name),
      inTargetOrg: Boolean(tgtRec),
      inSourceOrg: Boolean(srcRec),
      runnableOnTarget: Boolean(
        packagedApexClasses.has(name) ||
          tgtRec ||
          (!effectiveTargetOrgId && srcRec)
      ),
    });
  }

  const nonTestPackagedApex = [
    ...Array.from(packagedApexClasses).filter(
      (n) => !mergedRecords.get(n)?.isTest
    ),
    ...Array.from(packagedApexTriggers),
  ];

  const expectedTestNameSet = buildNameMatchersForPackagedApex(nonTestPackagedApex);
  const refRegexes = nonTestApexRegexList(nonTestPackagedApex);

  const detectedTests = [];
  const missingSourceTests = [];

  for (const rec of mergedRecords.values()) {
    if (!rec.isTest) continue;

    const lowerName = rec.name.toLowerCase();
    const matchesPackagedApexName = expectedTestNameSet.has(lowerName);
    const referencedClasses = [];
    if (rec.body && refRegexes.length > 0) {
      for (const { apexName, regex } of refRegexes) {
        if (apexName !== rec.name && regex.test(rec.body)) {
          referencedClasses.push(apexName);
        }
      }
    }

    const referencesPackagedApex = referencedClasses.length > 0;
    const matched = Boolean(
      rec.inPackage || referencesPackagedApex || matchesPackagedApexName
    );

    const reasons = [];
    if (rec.inPackage) reasons.push('Included in Package');
    if (referencesPackagedApex) {
      reasons.push(`References ${referencedClasses.slice(0, 3).join(', ')}`);
    }
    if (matchesPackagedApexName && !referencesPackagedApex) {
      reasons.push('Matches packaged Apex name');
    }
    if (reasons.length === 0) {
      reasons.push(
        rec.hasBody ? 'Present @isTest class in org' : 'Test naming pattern in org'
      );
    }

    const item = {
      name: rec.name,
      inPackage: rec.inPackage,
      inTargetOrg: rec.inTargetOrg,
      inSourceOrg: rec.inSourceOrg,
      runnableOnTarget: rec.runnableOnTarget,
      matched,
      referencedClasses,
      detectionMethod: rec.detectionMethod,
      reasons,
    };

    if (rec.runnableOnTarget) {
      detectedTests.push(item);
    } else if (matched && rec.inSourceOrg) {
      missingSourceTests.push(item);
    }
  }

  detectedTests.sort((a, b) => {
    if (a.matched !== b.matched) return a.matched ? -1 : 1;
    if (a.inPackage !== b.inPackage) return a.inPackage ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const matchedTestClasses = detectedTests.filter((t) => t.matched);

  return {
    hasApexInPackage,
    packagedApexCount: packagedApexClasses.size + packagedApexTriggers.size,
    suggestedTestLevel: detectedTests.length > 0 ? 'RunSpecifiedTests' : null,
    allPresentCount: detectedTests.length,
    matchedCount: matchedTestClasses.length,
    allPresentCommaSeparated: detectedTests.map((t) => t.name).join(', '),
    matchedCommaSeparated: matchedTestClasses.map((t) => t.name).join(', '),
    allPresentTestClasses: detectedTests,
    matchedTestClasses,
    missingSourceTests,
    warnings: Array.from(new Set(warnings)),
  };
}

function nonTestApexRegexList(nonTestApexNames) {
  return nonTestApexNames
    .map((apexName) => ({
      apexName,
      regex: new RegExp(`\\b${escapeRegExp(apexName)}\\b`, 'i'),
    }));
}
