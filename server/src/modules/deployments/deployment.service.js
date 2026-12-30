import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';
import env from '../../config/env.js';
import {
  cancelDeploy,
  checkDeployStatus,
  deployRecentValidation,
  retrievePackageZip,
  startDeploy,
} from '../../integrations/salesforce/metadataApi.client.js';
import {
  extractSafeZipArchive,
  toArray,
} from '../../integrations/salesforce/salesforceXml.service.js';
import { parsePackageXml } from '../packages/packageXml.parser.js';
import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { AppError } from '../../utils/AppError.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import { buildDestructiveChangesZipBase64, generateDestructiveChangesXml } from '../packages/packageXml.generator.js';
import { validatePackageComponents } from '../packages/package.validator.js';
import { getWorkspaceSettingsRaw } from '../settings/settings.store.js';
import { analyzePackageRisk } from '../risk/risk.service.js';
import { requireDeploymentPasswordOrSetup } from '../security/security.service.js';
import {
  appendDeploymentEvent,
  assessQuickDeployEligibility,
  computeDeploymentAnalytics,
  computePackageContentHash,
  computeRetrievedFilesHash,
  createDeploymentJob,
  findSucceededValidationForPackage,
  getDeploymentBackup,
  getDeploymentJobById,
  listDeploymentJobs,
  listIncompleteDeploymentJobs,
  saveDeploymentBackup,
  updateDeploymentJob,
} from './deployment.store.js';

const VALID_TEST_LEVELS = new Set([
  'NoTestRun',
  'RunSpecifiedTests',
  'RunLocalTests',
  'RunAllTestsInOrg',
]);

function requireDeploymentTitle(rawTitle, label = 'Title') {
  const clean = typeof rawTitle === 'string' ? rawTitle.trim() : '';
  if (clean.length < 2) {
    throw new AppError(
      `${label} is required (at least 2 characters).`,
      400,
      'INVALID_DEPLOYMENT_TITLE'
    );
  }
  if (clean.length > 140) {
    throw new AppError(
      `${label} cannot exceed 140 characters.`,
      400,
      'INVALID_DEPLOYMENT_TITLE'
    );
  }
  return clean;
}

function isTemporaryStatusError(err) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  const status = Number(err.statusCode || err?.response?.status || 0);
  if (
    code === 'SF_NETWORK_ERROR' ||
    code === 'SF_RATE_LIMIT' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    code === 'ECONNREFUSED' ||
    code === 'EAI_AGAIN' ||
    code === 'ESOCKETTIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'ENOTFOUND' ||
    code === 'ECONNABORTED'
  ) {
    return true;
  }
  if (status === 429 || status >= 500) {
    return true;
  }
  const msg = String(err.message || '');
  return /timeout|timed out|ECONNRESET|ECONNREFUSED|ENOTFOUND|network error|temporarily unavailable|rate limit|request limit|service unavailable|bad gateway|gateway timeout|socket hang up/i.test(
    msg
  );
}

/**
 * Validates and inspects a client-supplied base64 ZIP archive, deriving
 * components from its package.xml and verifying all declared files exist inside.
 */
export async function inspectClientSuppliedZip(zipFileBase64) {
  let extracted;
  try {
    extracted = await extractSafeZipArchive(zipFileBase64);
  } catch (err) {
    throw new AppError(
      err.message || 'Invalid or unsafe client deployment ZIP archive.',
      400,
      err.code === 'INVALID_ZIP_ARCHIVE' ? 'INVALID_CLIENT_ZIP' : err.code || 'INVALID_CLIENT_ZIP'
    );
  }

  const packageXmlFile = extracted.files.find(
    (f) =>
      String(f.fileName || '')
        .replace(/\\/g, '/')
        .toLowerCase() === 'package.xml'
  );
  if (!packageXmlFile || typeof packageXmlFile.content !== 'string') {
    throw new AppError(
      'Client-supplied ZIP archive must contain a root package.xml manifest.',
      400,
      'INVALID_CLIENT_ZIP'
    );
  }

  let parsed;
  try {
    parsed = parsePackageXml(packageXmlFile.content);
  } catch (err) {
    throw new AppError(
      `Invalid package.xml inside client-supplied ZIP: ${err.message}`,
      400,
      err.code || 'INVALID_PACKAGE_XML'
    );
  }

  const completeness = verifyRetrievedPackageCompleteness({
    requestedComponents: parsed.components,
    retrieved: {
      files: extracted.files,
      fileProperties: [],
      messages: [],
    },
  });

  if (!completeness.complete) {
    const missingList = completeness.missingComponents
      .map((c) => `${c.metadataType}:${c.fullName}`)
      .join(', ');
    throw new AppError(
      `Client-supplied ZIP archive is missing declared component files: ${missingList}`,
      400,
      'INVALID_CLIENT_ZIP'
    );
  }

  return {
    files: extracted.files,
    totalBytes: extracted.totalBytes,
    apiVersion: parsed.apiVersion,
    components: parsed.components,
  };
}

// Map<jobId, { retrieveController, pollController, cancelRequested, startDeployInFlight, ... }>
const activeJobs = new Map();

function sleep(ms, signal = undefined) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AppError('Operation aborted.', 499, 'POLL_ABORTED'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(new AppError('Operation aborted.', 499, 'POLL_ABORTED'));
    }

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function nextBackoffDelay(currentMs, maxIntervalMs) {
  return Math.min(Math.max(Math.round(currentMs * 1.5), 1), maxIntervalMs);
}

function summarizeDeployError(statusRes) {
  if (statusRes.errorMessage) return statusRes.errorMessage;
  if (statusRes.componentFailures?.length > 0) {
    const first = statusRes.componentFailures[0];
    return `${first.componentType || 'Component'} ${first.fullName || ''}: ${first.problem}`;
  }
  if (statusRes.testFailures?.length > 0) {
    const first = statusRes.testFailures[0];
    return `Test ${first.name}.${first.methodName}: ${first.message}`;
  }
  return `Salesforce deployment ended with status ${statusRes.status}`;
}

function getFileStem(filePath) {
  const base = path.posix.basename(String(filePath || ''));
  if (base.endsWith('-meta.xml')) {
    const withoutMeta = base.slice(0, -'-meta.xml'.length);
    const dotIdx = withoutMeta.lastIndexOf('.');
    return dotIdx > 0 ? withoutMeta.slice(0, dotIdx) : withoutMeta;
  }
  const dotIdx = base.lastIndexOf('.');
  return dotIdx > 0 ? base.slice(0, dotIdx) : base;
}

function componentMatchesFile(comp, files) {
  const fullName = String(comp.fullName || '').trim();
  const shortName = fullName.includes('__')
    ? fullName.split('__').slice(1).join('__')
    : fullName;

  if (comp.metadataType === 'CustomField' && fullName.includes('.')) {
    const objectName = fullName.split('.')[0];
    return files.some((f) => {
      const fn = String(f.fileName || '');
      const stem = getFileStem(fn);
      return (
        stem === objectName ||
        stem === fullName ||
        fn.includes(`/${fullName}.`)
      );
    });
  }

  return files.some((f) => {
    const fn = String(f.fileName || '');
    const stem = getFileStem(fn);
    return stem === fullName || stem === shortName || fn === fullName;
  });
}

const metadataContentParser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
});

const CHILD_XML_DEFINITIONS = new Map([
  ['CustomField', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'fields', childDir: 'fields' }],
  ['ValidationRule', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'validationRules', childDir: 'validationRules' }],
  ['RecordType', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'recordTypes', childDir: 'recordTypes' }],
  ['WebLink', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'webLinks', childDir: 'webLinks' }],
  ['ListView', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'listViews', childDir: 'listViews' }],
  ['FieldSet', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'fieldSets', childDir: 'fieldSets' }],
  ['CompactLayout', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'compactLayouts', childDir: 'compactLayouts' }],
  ['BusinessProcess', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'businessProcesses', childDir: 'businessProcesses' }],
  ['Index', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'indexes', childDir: 'indexes' }],
  ['SharingReason', { parentType: 'CustomObject', parentDir: 'objects', parentExt: '.object', xmlTag: 'sharingReasons', childDir: 'sharingReasons' }],
  ['WorkflowRule', { parentType: 'Workflow', parentDir: 'workflows', parentExt: '.workflow', xmlTag: 'rules', childDir: 'rules' }],
  ['WorkflowFieldUpdate', { parentType: 'Workflow', parentDir: 'workflows', parentExt: '.workflow', xmlTag: 'fieldUpdates', childDir: 'fieldUpdates' }],
  ['WorkflowAlert', { parentType: 'Workflow', parentDir: 'workflows', parentExt: '.workflow', xmlTag: 'alerts', childDir: 'alerts' }],
  ['WorkflowOutboundMessage', { parentType: 'Workflow', parentDir: 'workflows', parentExt: '.workflow', xmlTag: 'outboundMessages', childDir: 'outboundMessages' }],
]);

const CHILD_TYPES_BY_PARENT = new Map();
for (const [childType, def] of CHILD_XML_DEFINITIONS.entries()) {
  if (!CHILD_TYPES_BY_PARENT.has(def.parentType)) {
    CHILD_TYPES_BY_PARENT.set(def.parentType, []);
  }
  CHILD_TYPES_BY_PARENT.get(def.parentType).push({ childType, ...def });
}

function stripNamespacePrefix(name) {
  const str = String(name || '').trim();
  if (!str) return '';
  const idx = str.indexOf('__');
  if (idx > 0) {
    // Only strip leading package prefix before another suffix/name (e.g. pkg__Field__c -> Field__c)
    const rest = str.slice(idx + 2);
    if (rest && !rest.startsWith('c') && !rest.startsWith('mdt') && !rest.startsWith('e')) {
      return rest;
    }
  }
  return str;
}

function extractChildComponentsFromRetrievedFiles(componentFiles = []) {
  const parsedParents = new Set();
  const childMemberKeys = new Set();

  for (const file of componentFiles) {
    const fn = String(file?.fileName || '').replace(/\\/g, '/');
    if (!fn) continue;

    // 1. Check decomposed SFDX-style child files (e.g. objects/Account/fields/Tier__c.field-meta.xml)
    for (const [childType, def] of CHILD_XML_DEFINITIONS.entries()) {
      const marker = `${def.parentDir}/`;
      const idx = fn.indexOf(marker);
      if (idx >= 0) {
        const rel = fn.slice(idx + marker.length);
        const parts = rel.split('/');
        if (parts.length >= 3 && parts[1] === def.childDir) {
          const parentName = parts[0];
          const memberName = getFileStem(parts[parts.length - 1]);
          if (parentName && memberName) {
            childMemberKeys.add(`${childType}::${parentName}.${memberName}`);
            childMemberKeys.add(`${childType}::${parentName}.${stripNamespacePrefix(memberName)}`);
          }
        }
      }
    }

    // 2. Check monolithic parent XML (e.g. objects/Account.object or objects/Account.object-meta.xml)
    if (typeof file?.content !== 'string' || !file.content.trim()) {
      continue;
    }

    for (const [parentType, childDefs] of CHILD_TYPES_BY_PARENT.entries()) {
      const { parentDir, parentExt } = childDefs[0];
      const inParentDir =
        fn.startsWith(`${parentDir}/`) || fn.includes(`/${parentDir}/`);
      if (
        !inParentDir ||
        (!fn.endsWith(parentExt) && !fn.endsWith(`${parentExt}-meta.xml`))
      ) {
        continue;
      }

      const parentName = getFileStem(fn);
      let parsed;
      try {
        parsed = metadataContentParser.parse(file.content);
      } catch {
        continue;
      }

      const rootObj = parsed?.[parentType];
      if (!rootObj || typeof rootObj !== 'object') {
        continue;
      }

      parsedParents.add(`${parentType}::${parentName}`);

      for (const def of childDefs) {
        const entries = toArray(rootObj[def.xmlTag]);
        for (const item of entries) {
          const memberName = String(item?.fullName || '').trim();
          if (!memberName) continue;
          childMemberKeys.add(`${def.childType}::${parentName}.${memberName}`);
          childMemberKeys.add(
            `${def.childType}::${parentName}.${stripNamespacePrefix(memberName)}`
          );
        }
      }
    }
  }

  return { parsedParents, childMemberKeys };
}

/**
 * Compares requested components against Salesforce's retrieved fileProperties,
 * retrieved XML contents (including child components under CustomObject),
 * ZIP files, and messages to detect missing components before deployment.
 */
export function verifyRetrievedPackageCompleteness({
  requestedComponents = [],
  retrieved = {},
}) {
  const messages = Array.isArray(retrieved?.messages) ? retrieved.messages : [];
  const rawFileProps = Array.isArray(retrieved?.fileProperties)
    ? retrieved.fileProperties
    : [];
  const rawFiles = Array.isArray(retrieved?.files) ? retrieved.files : [];

  const fileProperties = rawFileProps.filter(
    (fp) =>
      fp &&
      fp.type !== 'Package' &&
      String(fp.fileName || '').toLowerCase() !== 'package.xml'
  );
  const componentFiles = rawFiles.filter(
    (f) => f && path.posix.basename(String(f.fileName || '')).toLowerCase() !== 'package.xml'
  );

  const { parsedParents, childMemberKeys } =
    extractChildComponentsFromRetrievedFiles(componentFiles);

  const missingComponents = [];

  for (const comp of requestedComponents) {
    if (!comp?.metadataType || !comp?.fullName) continue;
    const requestedType = String(comp.metadataType).trim();
    const requestedName = String(comp.fullName).trim();
    const shortName = requestedName.includes('__')
      ? requestedName.split('__').slice(1).join('__')
      : requestedName;

    const childDef = CHILD_XML_DEFINITIONS.get(requestedType);
    let matched = false;

    if (childDef && requestedName.includes('.')) {
      const dotIdx = requestedName.indexOf('.');
      const parentName = requestedName.slice(0, dotIdx);
      const memberName = requestedName.slice(dotIdx + 1);
      const normalizedKey = `${requestedType}::${parentName}.${memberName}`;
      const shortMemberKey = `${requestedType}::${parentName}.${stripNamespacePrefix(memberName)}`;
      const parentWasParsed = parsedParents.has(
        `${childDef.parentType}::${parentName}`
      );

      if (
        childMemberKeys.has(normalizedKey) ||
        childMemberKeys.has(shortMemberKey)
      ) {
        matched = true;
      } else if (!parentWasParsed) {
        // Parent XML content was not available to inspect; fallback strictly to exact child fileProperties or file path
        if (fileProperties.length > 0) {
          matched = fileProperties.some((fp) => {
            if (String(fp.type || '') !== requestedType) return false;
            const fpName = String(fp.fullName || '').trim();
            let decodedName = fpName;
            try {
              decodedName = decodeURIComponent(fpName);
            } catch {
              // Keep raw name when not URL-encoded
            }
            return (
              fpName === requestedName ||
              decodedName === requestedName ||
              fpName === shortName ||
              decodedName === shortName
            );
          });
        } else if (componentFiles.length > 0) {
          matched = componentFiles.some((f) => {
            const fn = String(f.fileName || '');
            const stem = getFileStem(fn);
            return (
              stem === requestedName ||
              stem === memberName ||
              fn.includes(`/${requestedName}.`)
            );
          });
        }
      }
      // If parentWasParsed is true and childMemberKeys did not contain this child,
      // matched remains false even if fileProperties listed CustomObject or child type!
    } else if (fileProperties.length > 0) {
      matched = fileProperties.some((fp) => {
        if (String(fp.type || '') !== requestedType) return false;
        const fpName = String(fp.fullName || '').trim();
        let decodedName = fpName;
        try {
          decodedName = decodeURIComponent(fpName);
        } catch {
          // Keep raw name when not URL-encoded
        }
        return (
          fpName === requestedName ||
          decodedName === requestedName ||
          fpName === shortName ||
          decodedName === shortName
        );
      });
    } else if (componentFiles.length > 0) {
      matched = componentMatchesFile(
        { metadataType: requestedType, fullName: requestedName },
        componentFiles
      );
    }

    if (!matched) {
      missingComponents.push({
        metadataType: requestedType,
        fullName: requestedName,
      });
    }
  }

  const retrievalMessages = messages
    .map((m) => ({
      fileName: m?.fileName || null,
      problem: m?.problem || String(m || ''),
    }))
    .filter((m) => Boolean(m.problem));

  return {
    complete: missingComponents.length === 0 && retrievalMessages.length === 0,
    missingComponents,
    retrievalMessages,
  };
}

function buildFinalStatusPatch(statusRes, checkOnly, fallbackNow = new Date().toISOString()) {
  const normalizedStatus = String(statusRes.status || '').toLowerCase();
  const isCanceled =
    normalizedStatus === 'canceled' || normalizedStatus === 'cancelled';

  if (isCanceled) {
    return {
      isCanceled: true,
      finalOk: false,
      errMsg: null,
      patch: {
        status: 'Cancelled',
        currentStage: 'Cancelled',
        validationStatus: checkOnly ? 'Cancelled' : 'Not Run',
        deploymentStatus: checkOnly ? 'Validation Only' : 'Cancelled',
        componentsDeployed: statusRes.numberComponentsDeployed,
        componentsErrors: statusRes.numberComponentErrors,
        testsTotal: statusRes.numberTestsTotal,
        testsCompleted: statusRes.numberTestsCompleted,
        testsFailed: statusRes.numberTestErrors,
        errorMessage: null,
        completedAt: statusRes.completedDate || fallbackNow,
        details: {
          componentSuccesses: statusRes.componentSuccesses,
          componentFailures: statusRes.componentFailures,
          testFailures: statusRes.testFailures,
          codeCoverageWarnings: statusRes.codeCoverageWarnings,
        },
      },
    };
  }

  const finalOk = Boolean(statusRes.success);
  const errMsg = finalOk ? null : summarizeDeployError(statusRes);

  return {
    isCanceled: false,
    finalOk,
    errMsg,
    patch: {
      status: finalOk ? 'Succeeded' : 'Failed',
      currentStage: finalOk ? 'Completed' : 'Failed',
      validationStatus: finalOk ? 'Validated' : 'Failed',
      deploymentStatus: checkOnly
        ? 'Validation Only'
        : finalOk
          ? 'Succeeded'
          : 'Failed',
      componentsDeployed: statusRes.numberComponentsDeployed,
      componentsErrors: statusRes.numberComponentErrors,
      testsTotal: statusRes.numberTestsTotal,
      testsCompleted: statusRes.numberTestsCompleted,
      testsFailed: statusRes.numberTestErrors,
      errorMessage: errMsg,
      completedAt: statusRes.completedDate || fallbackNow,
      details: {
        componentSuccesses: statusRes.componentSuccesses,
        componentFailures: statusRes.componentFailures,
        testFailures: statusRes.testFailures,
        codeCoverageWarnings: statusRes.codeCoverageWarnings,
      },
    },
  };
}

async function pollDeployUntilDone({
  jobId,
  sfAsyncId,
  targetOrgId,
  checkOnly,
  apiVersion,
  authRunner,
  checkDeployStatusFn,
  pollIntervalMs,
  maxIntervalMs,
  maxDurationMs,
  maxPolls,
}) {
  const entry = activeJobs.get(jobId);
  const pollSignal = entry?.pollController?.signal;
  const effectiveApiVersion = apiVersion || env.sfApiVersion;
  const effectiveMaxDuration = Math.max(
    Number(maxDurationMs) || env.deployMaxDurationMs,
    100
  );
  const effectiveInitialDelay = Math.max(
    Number(pollIntervalMs) || env.deployPollInitialMs,
    1
  );
  const effectiveMaxInterval = Math.max(
    Number(maxIntervalMs) || env.deployPollMaxIntervalMs,
    effectiveInitialDelay
  );

  const deadline = Date.now() + effectiveMaxDuration;
  let currentDelay = effectiveInitialDelay;
  let lastStatus = null;
  let lastStatusError = null;
  let pollRetryCount = 0;

  for (
    let attempt = 1;
    maxPolls === undefined || attempt <= maxPolls;
    attempt += 1
  ) {
    if (pollSignal?.aborted) {
      break;
    }

    try {
      lastStatus = await authRunner(targetOrgId, (creds) =>
        checkDeployStatusFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          asyncProcessId: sfAsyncId,
          includeDetails: true,
          apiVersion: effectiveApiVersion,
        })
      );
      lastStatusError = null;

      const existingJob = await getDeploymentJobById(jobId);
      const isCancelling =
        Boolean(entry?.cancelRequested) || existingJob?.status === 'Cancelling';

      await updateDeploymentJob(jobId, {
        ...(isCancelling
          ? {
              status: 'Cancelling',
              currentStage: `Cancelling on Salesforce (${lastStatus.status || 'InProgress'})`,
            }
          : {
              currentStage: lastStatus.status || 'InProgress',
            }),
        componentsDeployed: lastStatus.numberComponentsDeployed,
        componentsErrors: lastStatus.numberComponentErrors,
        testsTotal: lastStatus.numberTestsTotal,
        testsCompleted: lastStatus.numberTestsCompleted,
        testsFailed: lastStatus.numberTestErrors,
      });

      if (lastStatus.done) {
        break;
      }
    } catch (pollErr) {
      if (
        pollErr?.code === 'POLL_ABORTED' ||
        pollErr?.code === 'OPERATION_CANCELLED'
      ) {
        break;
      }
      if (!isTemporaryStatusError(pollErr)) {
        throw pollErr;
      }

      pollRetryCount += 1;
      lastStatusError = pollErr;
      if (pollRetryCount === 1 || pollRetryCount % 5 === 0) {
        await appendDeploymentEvent(
          jobId,
          'Status Check Retry',
          `Temporary error while checking Salesforce deployment status (attempt ${pollRetryCount}): ${pollErr.message}. Retrying...`,
          'warning'
        );
      }
      await updateDeploymentJob(jobId, {
        currentStage: `Retrying Status Check (${pollRetryCount})`,
      });
    }

    if (maxPolls !== undefined && attempt >= maxPolls) {
      break;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      break;
    }

    try {
      await sleep(Math.min(currentDelay, remainingMs), pollSignal);
    } catch (sleepErr) {
      if (sleepErr.code === 'POLL_ABORTED') break;
      throw sleepErr;
    }
    currentDelay = nextBackoffDelay(currentDelay, effectiveMaxInterval);
  }

  if (!lastStatus || !lastStatus.done) {
    const current = await getDeploymentJobById(jobId);
    if (current?.status === 'Cancelled') return current;

    const unknownMsg = lastStatusError
      ? `Temporary error while checking Salesforce deployment status after ${pollRetryCount} attempt(s): ${lastStatusError.message}. Status is Unknown; use Sync in Process Monitor to verify.`
      : 'Polling upper limit reached before Salesforce returned done=true. Use Sync in Process Monitor to check final status.';
    const unknownStage = lastStatusError
      ? 'Status Unknown (Temporary Status Check Error)'
      : 'Status Unknown (Polling Timed Out)';

    await appendDeploymentEvent(jobId, 'Unknown', unknownMsg, 'warning');
    return updateDeploymentJob(jobId, {
      status: 'Unknown',
      currentStage: unknownStage,
      validationStatus: checkOnly
        ? 'Unknown'
        : current?.validationStatus || 'Not Run',
      deploymentStatus: checkOnly ? 'Validation Only' : 'Unknown',
      errorMessage: unknownMsg,
      completedAt: null,
    });
  }

  const finalResult = buildFinalStatusPatch(lastStatus, checkOnly);
  if (finalResult.isCanceled) {
    await appendDeploymentEvent(
      jobId,
      'Cancelled',
      'Salesforce confirmed the job was cancelled.',
      'warning'
    );
  } else {
    await appendDeploymentEvent(
      jobId,
      finalResult.finalOk ? 'Completed' : 'Failed',
      finalResult.finalOk
        ? `${checkOnly ? 'Validation' : 'Deployment'} succeeded (${lastStatus.numberComponentsDeployed} components processed).`
        : finalResult.errMsg,
      finalResult.finalOk ? 'info' : 'error'
    );
  }

  return updateDeploymentJob(jobId, finalResult.patch);
}

async function executeDeploymentLifecycle({
  jobId,
  sourceOrgId,
  targetOrgId,
  components,
  apiVersion,
  packageHash = null,
  requireValidationBeforeProd = false,
  isProdTarget = false,
  zipFileBase64,
  checkOnly,
  testLevel,
  runTests,
  rollbackOnError,
  ignoreWarnings,
  purgeOnDelete,
  allowMissingComponents,
  skipBackup,
  authRunner,
  retrieveZipFn,
  startDeployFn,
  checkDeployStatusFn,
  cancelDeployFn,
  pollIntervalMs,
  maxIntervalMs,
  maxDurationMs,
  maxPolls,
}) {
  const effectiveApiVersion = apiVersion || env.sfApiVersion;
  const entry = {
    retrieveController: new AbortController(),
    pollController: new AbortController(),
    cancelRequested: false,
    startDeployInFlight: false,
    sfAsyncId: null,
    authRunner,
    checkDeployStatusFn,
    cancelDeployFn,
    apiVersion: effectiveApiVersion,
    targetOrgId,
    checkOnly,
    pollIntervalMs,
    maxIntervalMs,
    maxDurationMs,
    maxPolls,
  };
  activeJobs.set(jobId, entry);

  try {
    let packageZipBase64 = zipFileBase64 || null;

    if (!packageZipBase64) {
      await updateDeploymentJob(jobId, {
        status: 'Running',
        currentStage: 'Retrieving Source Package',
        ...(checkOnly
          ? { validationStatus: 'In Progress' }
          : { deploymentStatus: 'In Progress' }),
      });
      await appendDeploymentEvent(
        jobId,
        'Retrieving Source Package',
        `Retrieving ${components.length} component(s) from source organization.`
      );

      const retrieved = await authRunner(sourceOrgId, (creds) =>
        retrieveZipFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          components,
          apiVersion: effectiveApiVersion,
          pollIntervalMs,
          maxIntervalMs,
          maxDurationMs,
          maxPolls,
          signal: entry.retrieveController.signal,
        })
      );

      const completeness = verifyRetrievedPackageCompleteness({
        requestedComponents: components,
        retrieved,
      });

      if (!completeness.complete) {
        const missingLabels = completeness.missingComponents.map(
          (c) => `${c.metadataType}:${c.fullName}`
        );
        const problemTexts = completeness.retrievalMessages.map((m) =>
          m.fileName ? `${m.fileName}: ${m.problem}` : m.problem
        );
        const parts = [];
        if (missingLabels.length > 0) {
          parts.push(`Missing component(s): ${missingLabels.join(', ')}`);
        }
        if (problemTexts.length > 0) {
          parts.push(`Salesforce messages: ${problemTexts.join('; ')}`);
        }
        const detailMessage = parts.join(' | ');

        if (!allowMissingComponents) {
          const err = new AppError(
            `Package retrieval incomplete and blocked by default. ${detailMessage}`,
            422,
            'MISSING_RETRIEVED_COMPONENTS'
          );
          err.missingComponents = completeness.missingComponents;
          err.retrievalMessages = completeness.retrievalMessages;
          throw err;
        }

        await appendDeploymentEvent(
          jobId,
          'Missing Components Warning',
          `Proceeding with allowMissingComponents=true. ${detailMessage}`,
          'warning'
        );
      }

      packageZipBase64 = retrieved.zipFileBase64;
      const retrievedContentHash = computeRetrievedFilesHash({
        files: retrieved.files,
        zipFileBase64: retrieved.zipFileBase64,
        apiVersion: effectiveApiVersion,
        components,
      });
      await updateDeploymentJob(jobId, { contentHash: retrievedContentHash });

      if (!checkOnly) {
        const contentMatchedValidation = await findSucceededValidationForPackage({
          targetOrgId,
          packageHash,
          contentHash: retrievedContentHash,
          requireContentMatch: true,
        });
        if (!contentMatchedValidation) {
          throw new AppError(
            isProdTarget
              ? 'Production deployment blocked: retrieved file contents do not match any prior succeeded check-only validation. Re-run check-only validation before deploying.'
              : 'Deployment blocked: retrieved file contents do not match any prior succeeded check-only validation. Deployments can only be processed for validated packages.',
            400,
            isProdTarget ? 'PROD_VALIDATION_REQUIRED' : 'VALIDATION_REQUIRED'
          );
        }
      }

      await appendDeploymentEvent(
        jobId,
        'Package Archive Ready',
        `Retrieved ${retrieved.files.length} files (${retrieved.totalBytes} bytes) from source org.`
      );
    } else {
      await updateDeploymentJob(jobId, {
        status: 'Running',
        currentStage: 'Submitting to Salesforce',
        ...(checkOnly
          ? { validationStatus: 'In Progress' }
          : { deploymentStatus: 'In Progress' }),
      });
    }

    if (entry.cancelRequested || entry.retrieveController.signal.aborted) {
      throw new AppError('Job cancelled before submission.', 499, 'DEPLOY_CANCELLED');
    }

    // Phase 4.2 + Phase 1.2: Capture target org pre-deploy backup before mutating live target
    // Runs for both source-retrieved packages and client-supplied ZIPs. Stops deployment if backup fails.
    if (!checkOnly && !skipBackup && components.length > 0) {
      await updateDeploymentJob(jobId, {
        currentStage: 'Backing Up Target Org',
      });
      await appendDeploymentEvent(
        jobId,
        'Backing Up Target Org',
        `Retrieving existing versions of ${components.length} component(s) from target organization before deploying.`
      );

      let targetRetrieved;
      try {
        targetRetrieved = await authRunner(targetOrgId, (creds) =>
          retrieveZipFn({
            instanceUrl: creds.instanceUrl,
            accessToken: creds.accessToken,
            components,
            apiVersion: effectiveApiVersion,
            pollIntervalMs,
            maxIntervalMs,
            maxDurationMs,
            maxPolls,
            signal: entry.retrieveController.signal,
          })
        );
      } catch (backupErr) {
        if (
          backupErr.code === 'RETRIEVE_CANCELLED' ||
          backupErr.code === 'OPERATION_CANCELLED' ||
          backupErr.code === 'RETRIEVE_TIMEOUT'
        ) {
          throw backupErr;
        }
        throw new AppError(
          `Target org backup retrieval failed; deployment stopped safely: ${backupErr.message}`,
          backupErr.statusCode || 502,
          'BACKUP_RETRIEVE_FAILED'
        );
      }

      const targetCompleteness = verifyRetrievedPackageCompleteness({
        requestedComponents: components,
        retrieved: targetRetrieved,
      });

      const nonNotFoundMessages = targetCompleteness.retrievalMessages.filter(
        (m) =>
          !/cannot be found|not found|does not exist|no metadata|entity.*not.*available/i.test(
            m.problem
          )
      );
      if (nonNotFoundMessages.length > 0) {
        throw new AppError(
          `Target org backup retrieval reported errors; deployment stopped safely: ${nonNotFoundMessages
            .map((m) => m.problem)
            .join('; ')}`,
          502,
          'BACKUP_RETRIEVE_FAILED'
        );
      }

      const missingKeySet = new Set(
        targetCompleteness.missingComponents.map(
          (c) => `${c.metadataType}::${c.fullName}`
        )
      );
      const existingComponents = components.filter(
        (c) => !missingKeySet.has(`${c.metadataType}::${c.fullName}`)
      );
      const missingOnTarget = targetCompleteness.missingComponents;
      const backupZipBase64 =
        existingComponents.length > 0 ? targetRetrieved.zipFileBase64 || '' : '';

      await saveDeploymentBackup({
        jobId,
        targetOrgId,
        apiVersion: effectiveApiVersion,
        backupZipBase64,
        existingComponents,
        missingOnTarget,
      });
      await appendDeploymentEvent(
        jobId,
        'Target Backup Stored',
        `Backed up ${existingComponents.length} pre-existing target component(s); ${missingOnTarget.length} new component(s) absent on target.`
      );
    }

    await updateDeploymentJob(jobId, {
      currentStage: 'Submitting to Salesforce',
    });
    await appendDeploymentEvent(
      jobId,
      'Submitting to Salesforce',
      `Submitting ${checkOnly ? 'check-only validation' : 'deployment'} (${testLevel}) to target organization.`
    );

    entry.startDeployInFlight = true;
    let started;
    try {
      started = await authRunner(targetOrgId, (creds) =>
        startDeployFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          zipFileBase64: packageZipBase64,
          deployOptions: {
            checkOnly,
            testLevel,
            runTests,
            rollbackOnError,
            ignoreWarnings,
            purgeOnDelete: Boolean(purgeOnDelete),
            singlePackage: true,
          },
          apiVersion: effectiveApiVersion,
        })
      );
    } finally {
      entry.startDeployInFlight = false;
    }

    entry.sfAsyncId = started.asyncProcessId;
    await updateDeploymentJob(jobId, {
      sfAsyncId: started.asyncProcessId,
      currentStage: entry.cancelRequested
        ? 'Cancelling on Salesforce'
        : 'Waiting for Salesforce',
    });
    await appendDeploymentEvent(
      jobId,
      'Waiting for Salesforce',
      `Salesforce Async Job ID assigned: ${started.asyncProcessId}`
    );

    // If user requested cancel while startDeploy was in-flight, immediately call cancelDeploy now that we have sfAsyncId
    if (entry.cancelRequested) {
      try {
        await authRunner(targetOrgId, (creds) =>
          cancelDeployFn({
            instanceUrl: creds.instanceUrl,
            accessToken: creds.accessToken,
            asyncProcessId: started.asyncProcessId,
            apiVersion: effectiveApiVersion,
          })
        );
        await updateDeploymentJob(jobId, {
          status: 'Cancelling',
          currentStage: 'Cancelling on Salesforce',
        });
        await appendDeploymentEvent(
          jobId,
          'Cancel Requested',
          `Sent cancelDeploy to Salesforce for ${started.asyncProcessId}; waiting for confirmation.`,
          'warning'
        );
      } catch (cancelErr) {
        entry.cancelRequested = false;
        const failMsg = `Failed to cancel Salesforce deployment ${started.asyncProcessId}: ${cancelErr.message}`;
        await appendDeploymentEvent(jobId, 'Cancel Failed', failMsg, 'error');
        await updateDeploymentJob(jobId, {
          status: 'Running',
          currentStage: 'Cancel Failed',
          errorMessage: failMsg,
        });
      }
    }

    return await pollDeployUntilDone({
      jobId,
      sfAsyncId: started.asyncProcessId,
      targetOrgId,
      checkOnly,
      apiVersion: effectiveApiVersion,
      authRunner,
      checkDeployStatusFn,
      pollIntervalMs,
      maxIntervalMs,
      maxDurationMs,
      maxPolls,
    });
  } catch (err) {
    if (err.code === 'RETRIEVE_TIMEOUT' || (entry.sfAsyncId && isTemporaryStatusError(err))) {
      const timeoutMsg =
        err.message ||
        'Metadata operation timed out or hit a temporary error before Salesforce returned done=true.';
      await appendDeploymentEvent(jobId, 'Unknown', timeoutMsg, 'warning');
      return updateDeploymentJob(jobId, {
        status: 'Unknown',
        currentStage:
          err.code === 'RETRIEVE_TIMEOUT'
            ? 'Status Unknown (Retrieval Timed Out)'
            : 'Status Unknown (Temporary Status Check Error)',
        validationStatus: checkOnly ? 'Unknown' : 'Not Run',
        deploymentStatus: checkOnly ? 'Validation Only' : 'Unknown',
        errorMessage: timeoutMsg,
        completedAt: null,
      });
    }

    const now = new Date().toISOString();
    const isCancelled =
      err.code === 'DEPLOY_CANCELLED' ||
      err.code === 'RETRIEVE_CANCELLED' ||
      err.code === 'OPERATION_CANCELLED';
    await appendDeploymentEvent(
      jobId,
      isCancelled ? 'Cancelled' : 'Failed',
      err.message || 'Deployment execution failed.',
      isCancelled ? 'warning' : 'error'
    );

    return updateDeploymentJob(jobId, {
      status: isCancelled ? 'Cancelled' : 'Failed',
      currentStage: isCancelled ? 'Cancelled' : 'Failed',
      validationStatus: checkOnly
        ? isCancelled
          ? 'Cancelled'
          : 'Failed'
        : 'Not Run',
      deploymentStatus: checkOnly
        ? 'Validation Only'
        : isCancelled
          ? 'Cancelled'
          : 'Failed',
      errorMessage: err.message || 'Deployment execution failed.',
      details:
        err.missingComponents || err.retrievalMessages
          ? {
              componentSuccesses: [],
              componentFailures: [],
              testFailures: [],
              codeCoverageWarnings: [],
              missingComponents: err.missingComponents || [],
              retrievalMessages: err.retrievalMessages || [],
            }
          : undefined,
      completedAt: now,
    });
  } finally {
    activeJobs.delete(jobId);
  }
}

async function enforceProductionGuardrails({
  targetOrg,
  sourceOrgId = null,
  packageId = null,
  components = [],
  body = {},
}) {
  if (targetOrg?.environmentType !== 'Production') {
    return {
      confirmedOrgName: null,
      riskAssessmentId: null,
      riskLevel: null,
      riskOverrideReason: null,
    };
  }

  const typedOrgName = String(body.confirmOrgName || '').trim();
  if (typedOrgName !== targetOrg.name) {
    throw new AppError(
      `Production deployment confirmation requires typing the exact target organization name "${targetOrg.name}".`,
      400,
      'PROD_ORG_NAME_CONFIRMATION_REQUIRED'
    );
  }

  let riskAssessmentId = null;
  let riskLevel = null;
  let riskOverrideReason = null;

  if (Array.isArray(components) && components.length > 0) {
    const assessment = await analyzePackageRisk({
      packageId,
      sourceOrgId,
      targetOrgId: targetOrg.id,
      components,
    });
    riskAssessmentId = assessment.assessmentId;
    riskLevel = assessment.riskLevel;

    if (assessment.riskLevel === 'Critical') {
      const reason = String(body.criticalRiskOverrideReason || '').trim();
      if (reason.length < 5) {
        throw new AppError(
          `Production deployment blocked: Risk score ${assessment.riskScore}/100 (Critical). Record an explicit override reason (at least 5 characters) to proceed.`,
          400,
          'CRITICAL_RISK_BLOCKED'
        );
      }
      riskOverrideReason = reason;
    }
  }

  return {
    confirmedOrgName: typedOrgName,
    riskAssessmentId,
    riskLevel,
    riskOverrideReason,
  };
}

export async function checkPackageValidationStatus(body = {}) {
  const {
    sourceOrgId,
    targetOrgId,
    packageId = null,
    components: rawComponents = null,
    apiVersion = null,
    zipFileBase64 = null,
  } = body;

  if (!targetOrgId) {
    throw new AppError('targetOrgId is required.', 400, 'VALIDATION_ERROR');
  }

  const targetOrg = await findOrganizationByIdRaw(targetOrgId);
  if (!targetOrg) {
    throw new AppError('Target organization not found.', 404, 'TARGET_ORG_NOT_FOUND');
  }

  const workspaceSettings = await getWorkspaceSettingsRaw();
  let effectiveApiVersion = String(
    apiVersion || targetOrg.effectiveApiVersion || workspaceSettings.defaultApiVersion || env.sfApiVersion
  );
  let components = Array.isArray(rawComponents) ? rawComponents : [];

  if (packageId) {
    const pkg = await getPackageById(packageId);
    if (pkg) {
      effectiveApiVersion = String(apiVersion || pkg.apiVersion || effectiveApiVersion);
      components = pkg.components || [];
    }
  } else if (sourceOrgId && components.length === 0 && !zipFileBase64) {
    return {
      validated: false,
      validationJob: null,
      targetOrg: { id: targetOrg.id, name: targetOrg.name, environmentType: targetOrg.environmentType },
    };
  }

  let clientZipContentHash = null;
  if (zipFileBase64) {
    const inspectedClientZip = await inspectAndDeriveClientZip(zipFileBase64);
    components = inspectedClientZip.components;
    if (inspectedClientZip.apiVersion) {
      effectiveApiVersion = String(inspectedClientZip.apiVersion);
    }
    clientZipContentHash = computeRetrievedFilesHash({
      files: inspectedClientZip.files,
      zipFileBase64,
      apiVersion: effectiveApiVersion,
      components,
    });
  }

  const packageHash = computePackageContentHash({
    components,
    apiVersion: effectiveApiVersion,
  });

  const matchedValidation = await findSucceededValidationForPackage({
    targetOrgId,
    packageHash,
    contentHash: clientZipContentHash,
    requireContentMatch: Boolean(clientZipContentHash),
  });

  return {
    validated: Boolean(matchedValidation),
    validationJob: matchedValidation || null,
    targetOrg: {
      id: targetOrg.id,
      name: targetOrg.name,
      environmentType: targetOrg.environmentType,
    },
  };
}

/**
 * Initiates a Salesforce check-only Validation (DS-012) or Deployment (DS-013).
 */
export async function startValidationOrDeployment(
  body = {},
  {
    authRunner = withOrgAuthRetry,
    retrieveZipFn = retrievePackageZip,
    startDeployFn = startDeploy,
    checkDeployStatusFn = checkDeployStatus,
    cancelDeployFn = cancelDeploy,
    pollIntervalMs = env.deployPollInitialMs,
    maxIntervalMs = env.deployPollMaxIntervalMs,
    maxDurationMs = body.maxPollDurationMs ?? env.deployMaxDurationMs,
    maxPolls = undefined,
  } = {}
) {
  if (body.operationType === 'destructive') {
    return startDestructiveDeployment(body, {
      authRunner,
      retrieveZipFn,
      startDeployFn,
      checkDeployStatusFn,
      cancelDeployFn,
      pollIntervalMs,
      maxIntervalMs,
      maxDurationMs,
      maxPolls,
    });
  }

  const operationType =
    body.operationType === 'deployment' ? 'deployment' : 'validation';
  const checkOnly = operationType === 'validation' ? true : Boolean(body.checkOnly);

  if (!checkOnly && body.confirmDeploy !== true) {
    throw new AppError(
      'Explicit deployment confirmation (confirmDeploy: true) is required before modifying a target Salesforce org.',
      400,
      'DEPLOY_CONFIRMATION_REQUIRED'
    );
  }

  let packageId = body.packageId || null;
  let packageName = null;
  let sourceOrgId = body.sourceOrgId || null;
  let targetOrgId = body.targetOrgId || null;
  let components = Array.isArray(body.components) ? body.components : [];
  let apiVersion = body.apiVersion || env.sfApiVersion;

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
    components = pkg.components || [];
    apiVersion = body.apiVersion || pkg.apiVersion || env.sfApiVersion;
    sourceOrgId = sourceOrgId || pkg.sourceOrgId || null;
    targetOrgId = targetOrgId || pkg.targetOrgId || null;
  }

  if (!sourceOrgId || !targetOrgId) {
    throw new AppError(
      'Both sourceOrgId and targetOrgId are required.',
      400,
      'VALIDATION_ERROR'
    );
  }

  if (sourceOrgId === targetOrgId) {
    throw new AppError(
      'Source and Target organizations must be different.',
      400,
      'VALIDATION_ERROR'
    );
  }

  let inspectedZip = null;
  if (body.zipFileBase64) {
    inspectedZip = await inspectClientSuppliedZip(body.zipFileBase64);
    if (components && components.length > 0) {
      const expectedKeys = components
        .map((c) => `${String(c.metadataType).trim()}::${String(c.fullName).trim()}`)
        .sort();
      const zipKeys = inspectedZip.components
        .map((c) => `${String(c.metadataType).trim()}::${String(c.fullName).trim()}`)
        .sort();
      if (
        expectedKeys.length !== zipKeys.length ||
        expectedKeys.some((k, idx) => k !== zipKeys[idx])
      ) {
        throw new AppError(
          'Client-supplied ZIP package.xml components do not match the selected package components.',
          400,
          'ZIP_MANIFEST_MISMATCH'
        );
      }
    }
    components = inspectedZip.components;
  }

  if (!components || components.length === 0) {
    throw new AppError(
      'Package components or a valid ZIP archive with package.xml are required.',
      400,
      'EMPTY_PACKAGE'
    );
  }

  const targetOrg = await findOrganizationByIdRaw(targetOrgId);
  if (!targetOrg) {
    throw new AppError(
      `Target organization "${targetOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  const workspaceSettings = await getWorkspaceSettingsRaw();
  // Production deployments default to RunLocalTests when testLevel is not explicitly specified
  const testLevel =
    body.testLevel ||
    (!checkOnly && targetOrg.environmentType === 'Production'
      ? 'RunLocalTests'
      : workspaceSettings.defaultTestLevel || 'NoTestRun');
  if (!VALID_TEST_LEVELS.has(testLevel)) {
    throw new AppError(`Invalid testLevel "${testLevel}".`, 400, 'VALIDATION_ERROR');
  }

  const rollbackOnError =
    body.rollbackOnError !== undefined
      ? Boolean(body.rollbackOnError)
      : workspaceSettings.rollbackOnError !== undefined
        ? Boolean(workspaceSettings.rollbackOnError)
        : true;

  const runTests = Array.isArray(body.runTests)
    ? body.runTests.map((t) => String(t).trim()).filter(Boolean)
    : [];
  if (testLevel === 'RunSpecifiedTests' && runTests.length === 0) {
    throw new AppError(
      'At least one test class name is required when testLevel is RunSpecifiedTests.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const sourceOrg = await findOrganizationByIdRaw(sourceOrgId);
  if (!sourceOrg) {
    throw new AppError(
      `Source organization "${sourceOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  const effectiveApiVersion =
    body.apiVersion ||
    inspectedZip?.apiVersion ||
    (packageId ? apiVersion : null) ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    sourceOrg.apiVersionOverride ||
    sourceOrg.detectedApiVersion ||
    workspaceSettings.defaultApiVersion ||
    env.sfApiVersion;

  const packageHash = computePackageContentHash({
    components,
    apiVersion: effectiveApiVersion,
  });

  const clientZipContentHash = inspectedZip
    ? computeRetrievedFilesHash({
        files: inspectedZip.files,
        zipFileBase64: body.zipFileBase64,
        apiVersion: effectiveApiVersion,
        components,
      })
    : null;

  if (!checkOnly) {
    const matchedValidation = await findSucceededValidationForPackage({
      targetOrgId,
      packageHash,
      contentHash: clientZipContentHash,
      requireContentMatch: Boolean(clientZipContentHash),
    });
    if (!matchedValidation) {
      const isProd = targetOrg.environmentType === 'Production';
      throw new AppError(
        isProd
          ? `Production deployment to "${targetOrg.name}" requires a prior successful check-only validation of the exact same package content.`
          : `Deployment to "${targetOrg.name}" can only be processed for validated packages. Run a check-only validation of the exact same package content first.`,
        400,
        isProd ? 'PROD_VALIDATION_REQUIRED' : 'VALIDATION_REQUIRED'
      );
    }
  }

  let prodGuardrails = {
    confirmedOrgName: null,
    riskAssessmentId: null,
    riskLevel: null,
    riskOverrideReason: null,
  };
  const deploymentName = requireDeploymentTitle(
    body.deploymentName,
    checkOnly ? 'Validation title' : 'Deployment title'
  );

  if (!checkOnly && targetOrg.environmentType === 'Production') {
    prodGuardrails = await enforceProductionGuardrails({
      targetOrg,
      sourceOrgId,
      packageId,
      components,
      body,
    });
  }

  let authResult = null;
  if (!checkOnly) {
    authResult = requireDeploymentPasswordOrSetup(body, {
      actor: body.initiatedBy || 'Deploy Studio User',
    });
  }

  const job = await createDeploymentJob({
    packageId,
    packageName,
    deploymentName,
    sourceOrg,
    targetOrg,
    operationType,
    checkOnly,
    apiVersion: effectiveApiVersion,
    packageHash,
    contentHash: clientZipContentHash,
    riskAssessmentId: prodGuardrails.riskAssessmentId,
    riskLevel: prodGuardrails.riskLevel,
    riskOverrideReason: prodGuardrails.riskOverrideReason,
    confirmedOrgName: prodGuardrails.confirmedOrgName,
    testLevel,
    runTests,
    rollbackOnError,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    components,
    initiatedBy: body.initiatedBy || 'Deploy Studio User',
  });

  if (prodGuardrails.riskOverrideReason) {
    await appendDeploymentEvent(
      job.jobId,
      'Critical Risk Override',
      `Critical risk override recorded by user: ${prodGuardrails.riskOverrideReason}`,
      'warning'
    );
  }

  const runnerPromise = executeDeploymentLifecycle({
    jobId: job.jobId,
    sourceOrgId,
    targetOrgId,
    components,
    apiVersion: effectiveApiVersion,
    packageHash,
    requireValidationBeforeProd: Boolean(workspaceSettings.requireValidationBeforeProd),
    isProdTarget: targetOrg.environmentType === 'Production',
    zipFileBase64: body.zipFileBase64 || null,
    checkOnly,
    testLevel,
    runTests,
    rollbackOnError,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    allowMissingComponents: Boolean(body.allowMissingComponents),
    skipBackup: Boolean(body.skipBackup),
    authRunner,
    retrieveZipFn,
    startDeployFn,
    checkDeployStatusFn,
    cancelDeployFn,
    pollIntervalMs,
    maxIntervalMs,
    maxDurationMs,
    maxPolls,
  });

  if (body.waitForCompletion === true) {
    const completed = await runnerPromise;
    return authResult?.recoveryCodes
      ? { ...completed, initialRecoveryCodes: authResult.recoveryCodes }
      : completed;
  }

  // Run asynchronously so Process Monitor can track progress cleanly
  runnerPromise.catch(() => {});
  return authResult?.recoveryCodes
    ? { ...job, initialRecoveryCodes: authResult.recoveryCodes }
    : job;
}

function classifyRollbackScope(origJob, backup) {
  const successes = Array.isArray(origJob?.details?.componentSuccesses)
    ? origJob.details.componentSuccesses
    : [];
  const createdFromSuccesses = successes
    .filter((c) => c?.created && c?.componentType && c?.fullName)
    .map((c) => ({
      metadataType: c.componentType,
      fullName: c.fullName,
    }));

  const existingKeys = new Set(
    (backup?.existingComponents || []).map(
      (c) => `${c.metadataType}::${c.fullName}`
    )
  );
  const createdMap = new Map();
  for (const c of createdFromSuccesses) {
    createdMap.set(`${c.metadataType}::${c.fullName}`, c);
  }
  for (const c of backup?.missingOnTarget || []) {
    const key = `${c.metadataType}::${c.fullName}`;
    if (!existingKeys.has(key) && !createdMap.has(key)) {
      createdMap.set(key, {
        metadataType: c.metadataType,
        fullName: c.fullName,
      });
    }
  }

  return {
    restorableComponents: backup?.existingComponents || [],
    createdComponentsNeedingDestructiveChange: Array.from(createdMap.values()),
  };
}

export async function getDeploymentBackupInfo(jobId) {
  const job = await getDeploymentJob(jobId);
  const backup = await getDeploymentBackup(jobId, { includeZip: false });
  if (!backup) {
    throw new AppError(
      `No target org backup snapshot exists for deployment "${jobId}".`,
      404,
      'BACKUP_NOT_FOUND'
    );
  }
  const scope = classifyRollbackScope(job, backup);
  return {
    ...backup,
    ...scope,
  };
}

/**
 * Phase 4.2: Restores backed-up target versions of changed components
 * and reports newly created components that require destructiveChanges.xml.
 */
export async function rollbackDeploymentJob(
  jobId,
  body = {},
  {
    authRunner = withOrgAuthRetry,
    startDeployFn = startDeploy,
    checkDeployStatusFn = checkDeployStatus,
    cancelDeployFn = cancelDeploy,
    pollIntervalMs = env.deployPollInitialMs,
    maxIntervalMs = env.deployPollMaxIntervalMs,
    maxDurationMs = body.maxPollDurationMs ?? env.deployMaxDurationMs,
    maxPolls = undefined,
  } = {}
) {
  if (body.confirmDeploy !== true) {
    throw new AppError(
      'Explicit confirmation (confirmDeploy: true) is required before rolling back a target Salesforce org.',
      400,
      'DEPLOY_CONFIRMATION_REQUIRED'
    );
  }

  const origJob = await getDeploymentJob(jobId);
  if (origJob.checkOnly) {
    throw new AppError(
      'Check-only validations do not modify the target org and cannot be rolled back.',
      400,
      'ROLLBACK_NOT_APPLICABLE'
    );
  }

  const backup = await getDeploymentBackup(jobId, { includeZip: true });
  if (!backup) {
    throw new AppError(
      `No target org backup snapshot exists for deployment "${jobId}".`,
      404,
      'BACKUP_NOT_FOUND'
    );
  }

  const { restorableComponents, createdComponentsNeedingDestructiveChange } =
    classifyRollbackScope(origJob, backup);

  if (restorableComponents.length === 0 || !backup.backupZipBase64) {
    return {
      rollbackJob: null,
      restoredComponents: [],
      createdComponentsNeedingDestructiveChange,
      message:
        'No pre-existing components were modified; newly created components require a destructive change to delete.',
    };
  }

  const targetOrg = await findOrganizationByIdRaw(origJob.targetOrg.id);
  if (!targetOrg) {
    throw new AppError(
      `Target organization "${origJob.targetOrg.id}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  const effectiveApiVersion =
    backup.apiVersion ||
    origJob.apiVersion ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    env.sfApiVersion;

  const workspaceSettings = await getWorkspaceSettingsRaw();
  const testLevel =
    body.testLevel ||
    (targetOrg.environmentType === 'Production'
      ? 'RunLocalTests'
      : workspaceSettings.defaultTestLevel || origJob.testLevel || 'NoTestRun');

  const rollbackJob = await createDeploymentJob({
    packageId: origJob.packageId,
    packageName: origJob.packageName,
    deploymentName: `Rollback: ${origJob.deploymentName}`,
    sourceOrg: targetOrg,
    targetOrg,
    operationType: 'rollback',
    checkOnly: false,
    apiVersion: effectiveApiVersion,
    rollbackOfJobId: origJob.jobId,
    testLevel,
    runTests: Array.isArray(body.runTests) ? body.runTests : origJob.runTests || [],
    rollbackOnError: true,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    components: restorableComponents,
    initiatedBy: body.initiatedBy || 'Deploy Studio User',
  });

  const runnerPromise = executeDeploymentLifecycle({
    jobId: rollbackJob.jobId,
    sourceOrgId: targetOrg.id,
    targetOrgId: targetOrg.id,
    components: restorableComponents,
    apiVersion: effectiveApiVersion,
    zipFileBase64: backup.backupZipBase64,
    checkOnly: false,
    testLevel,
    runTests: Array.isArray(body.runTests) ? body.runTests : origJob.runTests || [],
    rollbackOnError: true,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    allowMissingComponents: false,
    skipBackup: true,
    authRunner,
    startDeployFn,
    checkDeployStatusFn,
    cancelDeployFn,
    pollIntervalMs,
    maxIntervalMs,
    maxDurationMs,
    maxPolls,
  });

  if (body.waitForCompletion === true) {
    const finished = await runnerPromise;
    return {
      rollbackJob: finished,
      restoredComponents: restorableComponents,
      createdComponentsNeedingDestructiveChange,
    };
  }

  runnerPromise.catch(() => {});
  return {
    rollbackJob,
    restoredComponents: restorableComponents,
    createdComponentsNeedingDestructiveChange,
  };
}

/**
 * Restores backed-up components extracted and verified from an archive ZIP
 * using standard rollback confirmations.
 */
export async function executeArchiveRestoreDeployment({
  origJobId,
  origTitle,
  packageId = null,
  packageName = null,
  targetOrg,
  apiVersion,
  backupZipBase64,
  restorableComponents,
  createdComponentsNeedingDestructiveChange = [],
  body = {},
  deps = {},
}) {
  if (body.confirmDeploy !== true) {
    throw new AppError(
      'Explicit confirmation (confirmDeploy: true) is required before restoring from an archive.',
      400,
      'DEPLOY_CONFIRMATION_REQUIRED'
    );
  }

  const workspaceSettings = await getWorkspaceSettingsRaw();
  const effectiveApiVersion =
    apiVersion ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    workspaceSettings.defaultApiVersion ||
    env.sfApiVersion;

  const testLevel =
    body.testLevel ||
    (targetOrg.environmentType === 'Production'
      ? 'RunLocalTests'
      : workspaceSettings.defaultTestLevel || 'NoTestRun');
  if (!VALID_TEST_LEVELS.has(testLevel)) {
    throw new AppError(`Invalid testLevel "${testLevel}".`, 400, 'VALIDATION_ERROR');
  }

  const runTests = Array.isArray(body.runTests)
    ? body.runTests.map((t) => String(t).trim()).filter(Boolean)
    : [];

  if (targetOrg.environmentType === 'Production') {
    const typedOrgName = String(body.confirmOrgName || '').trim();
    if (typedOrgName !== targetOrg.name) {
      throw new AppError(
        `Production restore confirmation requires typing the exact target organization name "${targetOrg.name}".`,
        400,
        'PROD_ORG_NAME_CONFIRMATION_REQUIRED'
      );
    }
  }

  const deploymentName =
    String(body.deploymentName || '').trim() ||
    `Archive Restore: ${origTitle || origJobId}`;

  const rollbackJob = await createDeploymentJob({
    packageId,
    packageName,
    deploymentName,
    sourceOrg: targetOrg,
    targetOrg,
    operationType: 'rollback',
    checkOnly: false,
    apiVersion: effectiveApiVersion,
    rollbackOfJobId: origJobId,
    confirmedOrgName:
      targetOrg.environmentType === 'Production' ? targetOrg.name : null,
    testLevel,
    runTests,
    rollbackOnError: true,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    components: restorableComponents,
    initiatedBy: body.initiatedBy || 'Deploy Studio User',
  });

  const runnerPromise = executeDeploymentLifecycle({
    jobId: rollbackJob.jobId,
    sourceOrgId: targetOrg.id,
    targetOrgId: targetOrg.id,
    components: restorableComponents,
    apiVersion: effectiveApiVersion,
    zipFileBase64: backupZipBase64,
    checkOnly: false,
    testLevel,
    runTests,
    rollbackOnError: true,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    allowMissingComponents: false,
    skipBackup: true,
    authRunner: deps.authRunner || withOrgAuthRetry,
    startDeployFn: deps.startDeployFn || startDeploy,
    checkDeployStatusFn: deps.checkDeployStatusFn || checkDeployStatus,
    cancelDeployFn: deps.cancelDeployFn || cancelDeploy,
    pollIntervalMs: deps.pollIntervalMs || env.deployPollInitialMs,
    maxIntervalMs: deps.maxIntervalMs || env.deployPollMaxIntervalMs,
    maxDurationMs:
      deps.maxDurationMs || body.maxPollDurationMs || env.deployMaxDurationMs,
    maxPolls: deps.maxPolls,
  });

  if (body.waitForCompletion === true) {
    const finished = await runnerPromise;
    return {
      rollbackJob: finished,
      restoredComponents: restorableComponents,
      createdComponentsNeedingDestructiveChange,
    };
  }

  runnerPromise.catch(() => {});
  return {
    rollbackJob,
    restoredComponents: restorableComponents,
    createdComponentsNeedingDestructiveChange,
  };
}

/**
 * Phase 4.3: Generates destructiveChanges.xml preview and required typed confirmation string.
 */
export async function previewDestructiveChanges(body = {}) {
  const targetOrgId = body.targetOrgId;
  if (!targetOrgId) {
    throw new AppError('targetOrgId is required.', 400, 'VALIDATION_ERROR');
  }
  const targetOrg = await findOrganizationByIdRaw(targetOrgId);
  if (!targetOrg) {
    throw new AppError(`Target organization "${targetOrgId}" not found.`, 404, 'ORG_NOT_FOUND');
  }

  const { components: validComponents, duplicatesRemoved } =
    validatePackageComponents(body.components || []);
  const workspaceSettings = await getWorkspaceSettingsRaw();
  const apiVersion =
    body.apiVersion ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    workspaceSettings.defaultApiVersion ||
    env.sfApiVersion;
  const placement = body.placement === 'post' ? 'post' : 'pre';

  const built = await buildDestructiveChangesZipBase64({
    components: validComponents,
    apiVersion,
    placement,
  });

  return {
    targetOrg: {
      id: targetOrg.id,
      name: targetOrg.name,
      alias: targetOrg.alias,
      environmentType: targetOrg.environmentType,
    },
    apiVersion,
    placement,
    destructiveFileName: built.destructiveFileName,
    componentCount: validComponents.length,
    duplicatesRemoved,
    components: validComponents,
    typesSummary: built.typesSummary,
    packageXml: built.packageXml,
    destructiveChangesXml: built.destructiveChangesXml,
    requiredConfirmationText: `DELETE ${targetOrg.name}`,
  };
}

/**
 * Phase 4.3: Executes destructive deletion on target org via destructiveChanges.xml
 * with mandatory typed confirmation and pre-delete target backup.
 */
export async function startDestructiveDeployment(
  body = {},
  {
    authRunner = withOrgAuthRetry,
    retrieveZipFn = retrievePackageZip,
    startDeployFn = startDeploy,
    checkDeployStatusFn = checkDeployStatus,
    cancelDeployFn = cancelDeploy,
    pollIntervalMs = env.deployPollInitialMs,
    maxIntervalMs = env.deployPollMaxIntervalMs,
    maxDurationMs = body.maxPollDurationMs ?? env.deployMaxDurationMs,
    maxPolls = undefined,
  } = {}
) {
  if (body.confirmDeploy !== true) {
    throw new AppError(
      'Explicit confirmation (confirmDeploy: true) is required for destructive changes.',
      400,
      'DEPLOY_CONFIRMATION_REQUIRED'
    );
  }
  const targetOrgId = body.targetOrgId;
  if (!targetOrgId) {
    throw new AppError('targetOrgId is required.', 400, 'VALIDATION_ERROR');
  }
  const targetOrg = await findOrganizationByIdRaw(targetOrgId);
  if (!targetOrg) {
    throw new AppError(`Target organization "${targetOrgId}" not found.`, 404, 'ORG_NOT_FOUND');
  }

  const expectedPhrase = `DELETE ${targetOrg.name}`;
  if (String(body.confirmDestructiveText || '').trim() !== expectedPhrase) {
    throw new AppError(
      `Typed destructive confirmation failed. Enter "${expectedPhrase}" exactly to proceed.`,
      400,
      'DESTRUCTIVE_CONFIRMATION_REQUIRED'
    );
  }

  const { components: validComponents } = validatePackageComponents(
    body.components || []
  );

  const workspaceSettings = await getWorkspaceSettingsRaw();
  const effectiveApiVersion =
    body.apiVersion ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    workspaceSettings.defaultApiVersion ||
    env.sfApiVersion;
  const placement = body.placement === 'post' ? 'post' : 'pre';

  const testLevel =
    body.testLevel ||
    (targetOrg.environmentType === 'Production'
      ? 'RunLocalTests'
      : workspaceSettings.defaultTestLevel || 'NoTestRun');
  if (!VALID_TEST_LEVELS.has(testLevel)) {
    throw new AppError(`Invalid testLevel "${testLevel}".`, 400, 'VALIDATION_ERROR');
  }

  const runTests = Array.isArray(body.runTests)
    ? body.runTests.map((t) => String(t).trim()).filter(Boolean)
    : [];
  if (testLevel === 'RunSpecifiedTests' && runTests.length === 0) {
    throw new AppError(
      'At least one test class name is required when testLevel is RunSpecifiedTests.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const prodGuardrails = await enforceProductionGuardrails({
    targetOrg,
    sourceOrgId: null,
    packageId: body.packageId || null,
    components: validComponents,
    body: {
      ...body,
      // When typing DELETE <targetOrg.name> in destructive mode on Prod, accept either explicit confirmOrgName or matching org name
      confirmOrgName: body.confirmOrgName || targetOrg.name,
    },
  });

  const authResult = requireDeploymentPasswordOrSetup(body, {
    actor: body.initiatedBy || 'Deploy Studio User',
  });

  const deploymentName = requireDeploymentTitle(
    body.deploymentName,
    'Destructive deployment title'
  );

  const built = await buildDestructiveChangesZipBase64({
    components: validComponents,
    apiVersion: effectiveApiVersion,
    placement,
  });

  const job = await createDeploymentJob({
    packageId: body.packageId || null,
    packageName: null,
    deploymentName,
    sourceOrg: targetOrg,
    targetOrg,
    operationType: 'destructive',
    checkOnly: false,
    apiVersion: effectiveApiVersion,
    packageHash: computePackageContentHash({
      components: validComponents,
      apiVersion: effectiveApiVersion,
    }),
    riskAssessmentId: prodGuardrails.riskAssessmentId,
    riskLevel: prodGuardrails.riskLevel,
    riskOverrideReason: prodGuardrails.riskOverrideReason,
    confirmedOrgName: prodGuardrails.confirmedOrgName,
    testLevel,
    runTests,
    rollbackOnError: true,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    components: validComponents,
    initiatedBy: body.initiatedBy || 'Deploy Studio User',
  });

  const runnerPromise = (async () => {
    try {
      // Capture target backup before deleting when skipBackup is not set
      if (!body.skipBackup) {
        await appendDeploymentEvent(
          job.jobId,
          'Backing Up Target Org',
          `Backing up ${validComponents.length} component(s) before destructive deletion.`
        );
        let targetRetrieved;
        try {
          targetRetrieved = await authRunner(targetOrg.id, (creds) =>
            retrieveZipFn({
              instanceUrl: creds.instanceUrl,
              accessToken: creds.accessToken,
              components: validComponents,
              apiVersion: effectiveApiVersion,
              pollIntervalMs,
              maxIntervalMs,
              maxDurationMs,
              maxPolls,
            })
          );
        } catch (backupErr) {
          throw new AppError(
            `Target org backup retrieval failed before destructive deployment; aborted safely: ${backupErr.message}`,
            backupErr.statusCode || 502,
            'BACKUP_RETRIEVE_FAILED'
          );
        }

        const targetCompleteness = verifyRetrievedPackageCompleteness({
          requestedComponents: validComponents,
          retrieved: targetRetrieved,
        });
        const missingKeySet = new Set(
          targetCompleteness.missingComponents.map(
            (c) => `${c.metadataType}::${c.fullName}`
          )
        );
        const existingComponents = validComponents.filter(
          (c) => !missingKeySet.has(`${c.metadataType}::${c.fullName}`)
        );
        await saveDeploymentBackup({
          jobId: job.jobId,
          targetOrgId: targetOrg.id,
          apiVersion: effectiveApiVersion,
          backupZipBase64:
            existingComponents.length > 0
              ? targetRetrieved.zipFileBase64 || ''
              : '',
          existingComponents,
          missingOnTarget: targetCompleteness.missingComponents,
        });
      }

      return await executeDeploymentLifecycle({
        jobId: job.jobId,
        sourceOrgId: targetOrg.id,
        targetOrgId: targetOrg.id,
        components: validComponents,
        apiVersion: effectiveApiVersion,
        zipFileBase64: built.zipFileBase64,
        checkOnly: false,
        testLevel,
        runTests,
        rollbackOnError: true,
        ignoreWarnings: Boolean(body.ignoreWarnings),
        purgeOnDelete: Boolean(body.purgeOnDelete),
        allowMissingComponents: false,
        skipBackup: true,
        authRunner,
        startDeployFn,
        checkDeployStatusFn,
        cancelDeployFn,
        pollIntervalMs,
        maxIntervalMs,
        maxDurationMs,
        maxPolls,
      });
    } catch (err) {
      await appendDeploymentEvent(
        job.jobId,
        'Failed',
        err.message || 'Destructive deployment failed.',
        'error'
      );
      return updateDeploymentJob(job.jobId, {
        status: 'Failed',
        currentStage: 'Failed',
        deploymentStatus: 'Failed',
        errorMessage: err.message || 'Destructive deployment failed.',
        completedAt: new Date().toISOString(),
      });
    }
  })();

  if (body.waitForCompletion === true) {
    return runnerPromise;
  }
  runnerPromise.catch(() => {});
  return job;
}

export async function getDeploymentJob(jobId) {
  const job = await getDeploymentJobById(jobId);
  if (!job) {
    throw new AppError(`Deployment job "${jobId}" not found.`, 404, 'JOB_NOT_FOUND');
  }
  return job;
}

export async function listDeployments(filters = {}) {
  return listDeploymentJobs(filters);
}

export async function syncDeploymentJobStatus(
  jobId,
  {
    authRunner = withOrgAuthRetry,
    checkDeployStatusFn = checkDeployStatus,
    maxRetries = 2,
    retryDelayMs = 150,
  } = {}
) {
  const job = await getDeploymentJob(jobId);
  if (!job.sfAsyncId) return job;

  let statusRes = null;
  let lastTempErr = null;
  const totalAttempts = Math.max(Number(maxRetries) || 0, 0) + 1;

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      statusRes = await authRunner(job.targetOrg.id, (creds) =>
        checkDeployStatusFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          asyncProcessId: job.sfAsyncId,
          includeDetails: true,
          apiVersion: job.apiVersion || env.sfApiVersion,
        })
      );
      lastTempErr = null;
      break;
    } catch (err) {
      if (!isTemporaryStatusError(err)) {
        throw err;
      }
      lastTempErr = err;
      if (attempt < totalAttempts && retryDelayMs > 0) {
        await sleep(retryDelayMs * attempt);
      }
    }
  }

  if (lastTempErr) {
    const unknownMsg = `Temporary error while checking Salesforce deployment status after ${totalAttempts} attempt(s): ${lastTempErr.message}. Status is Unknown.`;
    await appendDeploymentEvent(jobId, 'Unknown', unknownMsg, 'warning');
    return updateDeploymentJob(jobId, {
      status: 'Unknown',
      currentStage: 'Status Unknown (Temporary Status Check Error)',
      validationStatus: job.checkOnly ? 'Unknown' : job.validationStatus,
      deploymentStatus: job.checkOnly ? 'Validation Only' : 'Unknown',
      errorMessage: unknownMsg,
      completedAt: null,
    });
  }

  if (statusRes.done) {
    const finalResult = buildFinalStatusPatch(statusRes, job.checkOnly);
    if (job.status !== finalResult.patch.status) {
      await appendDeploymentEvent(
        jobId,
        finalResult.patch.currentStage,
        finalResult.isCanceled
          ? 'Salesforce confirmed cancellation during status sync.'
          : finalResult.finalOk
            ? `${job.checkOnly ? 'Validation' : 'Deployment'} succeeded during status sync.`
            : finalResult.errMsg,
        finalResult.isCanceled ? 'warning' : finalResult.finalOk ? 'info' : 'error'
      );
    }
    return updateDeploymentJob(jobId, finalResult.patch);
  }

  const isCancelling = job.status === 'Cancelling';
  return updateDeploymentJob(jobId, {
    ...(isCancelling
      ? {
          status: 'Cancelling',
          currentStage: `Cancelling on Salesforce (${statusRes.status || 'InProgress'})`,
        }
      : {
          status: 'Running',
          currentStage: statusRes.status || 'InProgress',
        }),
    componentsDeployed: statusRes.numberComponentsDeployed,
    componentsErrors: statusRes.numberComponentErrors,
    testsTotal: statusRes.numberTestsTotal,
    testsCompleted: statusRes.numberTestsCompleted,
    testsFailed: statusRes.numberTestErrors,
  });
}

function startBackgroundResumePoller(job, options = {}) {
  if (activeJobs.has(job.jobId)) return null;

  const authRunner = options.authRunner || withOrgAuthRetry;
  const checkDeployStatusFn = options.checkDeployStatusFn || checkDeployStatus;
  const cancelDeployFn = options.cancelDeployFn || cancelDeploy;
  const effectiveApiVersion = job.apiVersion || env.sfApiVersion;

  const entry = {
    retrieveController: new AbortController(),
    pollController: new AbortController(),
    cancelRequested: job.status === 'Cancelling',
    startDeployInFlight: false,
    authRunner,
    checkDeployStatusFn,
    cancelDeployFn,
    apiVersion: effectiveApiVersion,
    targetOrgId: job.targetOrg.id,
    checkOnly: Boolean(job.checkOnly),
  };
  activeJobs.set(job.jobId, entry);

  const promise = pollDeployUntilDone({
    jobId: job.jobId,
    sfAsyncId: job.sfAsyncId,
    targetOrgId: job.targetOrg.id,
    checkOnly: Boolean(job.checkOnly),
    apiVersion: effectiveApiVersion,
    authRunner,
    checkDeployStatusFn,
    pollIntervalMs: options.pollIntervalMs || env.deployPollInitialMs,
    maxIntervalMs: options.maxIntervalMs || env.deployPollMaxIntervalMs,
    maxDurationMs: options.maxDurationMs || env.deployMaxDurationMs,
    maxPolls: options.maxPolls,
  })
    .catch(async (err) => {
      await appendDeploymentEvent(
        job.jobId,
        'Unknown',
        `Resumed polling interrupted: ${err.message}`,
        'warning'
      );
      return updateDeploymentJob(job.jobId, {
        status: 'Unknown',
        currentStage: 'Status Unknown (Polling Interrupted)',
        errorMessage: err.message,
      });
    })
    .finally(() => {
      activeJobs.delete(job.jobId);
    });

  return promise;
}

export async function resumePendingDeploymentJobs(options = {}) {
  const incomplete = await listIncompleteDeploymentJobs();
  const resumedPromises = [];

  for (const job of incomplete) {
    if (activeJobs.has(job.jobId)) continue;

    if (!job.sfAsyncId) {
      await appendDeploymentEvent(
        job.jobId,
        'Unknown',
        'Server restarted before Salesforce Async ID was assigned.',
        'warning'
      );
      await updateDeploymentJob(job.jobId, {
        status: 'Unknown',
        currentStage: 'Status Unknown (Interrupted Before Submission)',
        validationStatus: job.checkOnly ? 'Unknown' : job.validationStatus,
        deploymentStatus: job.checkOnly ? 'Validation Only' : 'Unknown',
        errorMessage: 'Server restarted before Salesforce Async ID was assigned.',
      });
      continue;
    }

    await appendDeploymentEvent(
      job.jobId,
      'Resumed Polling',
      `Resumed polling Salesforce Async Job ${job.sfAsyncId} after server startup.`
    );
    const p = startBackgroundResumePoller(job, options);
    if (p) resumedPromises.push({ jobId: job.jobId, promise: p });
  }

  return resumedPromises;
}

export async function cancelDeploymentJob(
  jobId,
  {
    authRunner = withOrgAuthRetry,
    cancelDeployFn = cancelDeploy,
    checkDeployStatusFn = checkDeployStatus,
  } = {}
) {
  const job = await getDeploymentJob(jobId);
  if (
    job.status !== 'Queued' &&
    job.status !== 'Running' &&
    job.status !== 'Cancelling'
  ) {
    throw new AppError(
      `Job "${jobId}" is already ${job.status} and cannot be cancelled.`,
      400,
      'JOB_NOT_CANCELLABLE'
    );
  }

  const entry = activeJobs.get(jobId);
  if (entry) {
    entry.cancelRequested = true;
  }

  // Case 1: Async ID has NOT arrived yet (either retrieving or startDeploy is in-flight)
  if (!job.sfAsyncId) {
    if (entry && !entry.startDeployInFlight) {
      entry.retrieveController.abort();
    }
    const stageMsg = entry?.startDeployInFlight
      ? 'Cancelling (Waiting for Salesforce Async ID)'
      : 'Cancelling';
    await appendDeploymentEvent(
      jobId,
      'Cancelling',
      'Cancellation requested; waiting to abort or forward cancelDeploy to Salesforce.',
      'warning'
    );
    return updateDeploymentJob(jobId, {
      status: 'Cancelling',
      currentStage: stageMsg,
    });
  }

  // Case 2: Async ID exists -> keep status as Cancelling until Salesforce confirms done=true
  const previousStatus = job.status === 'Cancelling' ? 'Running' : job.status;
  await updateDeploymentJob(jobId, {
    status: 'Cancelling',
    currentStage: 'Requesting Salesforce Cancel',
  });
  await appendDeploymentEvent(
    jobId,
    'Cancelling',
    `Sending cancelDeploy request for Salesforce job ${job.sfAsyncId}.`,
    'warning'
  );

  try {
    await authRunner(job.targetOrg.id, (creds) =>
      cancelDeployFn({
        instanceUrl: creds.instanceUrl,
        accessToken: creds.accessToken,
        asyncProcessId: job.sfAsyncId,
        apiVersion: job.apiVersion || env.sfApiVersion,
      })
    );
  } catch (err) {
    if (entry) {
      entry.cancelRequested = false;
    }
    const failMsg = `Failed to cancel deployment on Salesforce: ${err.message}`;
    await appendDeploymentEvent(jobId, 'Cancel Failed', failMsg, 'error');
    await updateDeploymentJob(jobId, {
      status: previousStatus,
      currentStage: 'Cancel Failed',
      errorMessage: failMsg,
    });
    throw new AppError(failMsg, err.statusCode || 502, 'CANCEL_DEPLOY_FAILED');
  }

  await appendDeploymentEvent(
    jobId,
    'Cancel Requested',
    'Salesforce accepted cancelDeploy; waiting for confirmation.',
    'warning'
  );
  const updated = await updateDeploymentJob(jobId, {
    status: 'Cancelling',
    currentStage: 'Cancelling on Salesforce',
    errorMessage: null,
  });

  if (!entry) {
    startBackgroundResumePoller(updated, {
      authRunner,
      checkDeployStatusFn,
      cancelDeployFn,
    });
  }

  return updated;
}

export async function getDeploymentAnalytics() {
  return computeDeploymentAnalytics();
}

/**
 * Phase 4.1: Quick deploys a previously succeeded, still-eligible validation that ran Apex tests.
 */
export async function startQuickDeploy(
  validationJobId,
  body = {},
  {
    authRunner = withOrgAuthRetry,
    deployRecentValidationFn = deployRecentValidation,
    checkDeployStatusFn = checkDeployStatus,
    cancelDeployFn = cancelDeploy,
    pollIntervalMs = env.deployPollInitialMs,
    maxIntervalMs = env.deployPollMaxIntervalMs,
    maxDurationMs = body.maxPollDurationMs ?? env.deployMaxDurationMs,
    maxPolls = undefined,
  } = {}
) {
  if (body.confirmDeploy !== true) {
    throw new AppError(
      'Explicit deployment confirmation (confirmDeploy: true) is required before executing Quick Deploy.',
      400,
      'DEPLOY_CONFIRMATION_REQUIRED'
    );
  }

  const valJob = await getDeploymentJob(validationJobId);
  const eligibility = assessQuickDeployEligibility(valJob);
  if (!eligibility.eligible) {
    throw new AppError(
      eligibility.reason,
      400,
      'QUICK_DEPLOY_INELIGIBLE'
    );
  }

  const targetOrg = await findOrganizationByIdRaw(valJob.targetOrg.id);
  if (!targetOrg) {
    throw new AppError(
      `Target organization "${valJob.targetOrg.id}" not found.`,
      404,
      'ORG_NOT_FOUND'
    );
  }

  const prodGuardrails = await enforceProductionGuardrails({
    targetOrg,
    sourceOrgId: valJob.sourceOrg?.id || null,
    packageId: valJob.packageId,
    components: valJob.components || [],
    body,
  });

  const authResult = requireDeploymentPasswordOrSetup(body, {
    actor: body.initiatedBy || 'Deploy Studio User',
  });

  const effectiveApiVersion =
    body.apiVersion ||
    valJob.apiVersion ||
    targetOrg.apiVersionOverride ||
    targetOrg.detectedApiVersion ||
    env.sfApiVersion;

  const deploymentName = requireDeploymentTitle(
    body.deploymentName,
    'Quick deployment title'
  );

  const job = await createDeploymentJob({
    packageId: valJob.packageId,
    packageName: valJob.packageName,
    deploymentName,
    sourceOrg: valJob.sourceOrg,
    targetOrg,
    operationType: 'deployment',
    checkOnly: false,
    apiVersion: effectiveApiVersion,
    packageHash: valJob.packageHash,
    sourceValidationJobId: valJob.jobId,
    riskAssessmentId: prodGuardrails.riskAssessmentId,
    riskLevel: prodGuardrails.riskLevel,
    riskOverrideReason: prodGuardrails.riskOverrideReason,
    confirmedOrgName: prodGuardrails.confirmedOrgName,
    testLevel: valJob.testLevel,
    runTests: valJob.runTests || [],
    rollbackOnError: valJob.rollbackOnError,
    ignoreWarnings: valJob.ignoreWarnings,
    components: valJob.components || [],
    initiatedBy: body.initiatedBy || 'Deploy Studio User',
  });

  const runnerPromise = (async () => {
    const entry = {
      retrieveController: new AbortController(),
      pollController: new AbortController(),
      cancelRequested: false,
      startDeployInFlight: false,
      authRunner,
      checkDeployStatusFn,
      cancelDeployFn,
      apiVersion: effectiveApiVersion,
      targetOrgId: targetOrg.id,
      checkOnly: false,
    };
    activeJobs.set(job.jobId, entry);

    try {
      await updateDeploymentJob(job.jobId, {
        status: 'Running',
        currentStage: 'Submitting Quick Deploy',
        deploymentStatus: 'In Progress',
      });
      await appendDeploymentEvent(
        job.jobId,
        'Submitting Quick Deploy',
        `Triggering deployRecentValidation for validated Salesforce job ${valJob.sfAsyncId}.`
      );

      entry.startDeployInFlight = true;
      let started;
      try {
        started = await authRunner(targetOrg.id, (creds) =>
          deployRecentValidationFn({
            instanceUrl: creds.instanceUrl,
            accessToken: creds.accessToken,
            validationId: valJob.sfAsyncId,
            apiVersion: effectiveApiVersion,
          })
        );
      } finally {
        entry.startDeployInFlight = false;
      }

      const usedAt = new Date().toISOString();
      await updateDeploymentJob(valJob.jobId, { quickDeployUsedAt: usedAt });
      await appendDeploymentEvent(
        valJob.jobId,
        'Quick Deploy Triggered',
        `Quick Deploy started as ${started.asyncProcessId} (Deploy Studio job ${job.jobId}).`
      );

      await updateDeploymentJob(job.jobId, {
        sfAsyncId: started.asyncProcessId,
        currentStage: entry.cancelRequested
          ? 'Cancelling on Salesforce'
          : 'Waiting for Salesforce',
      });
      await appendDeploymentEvent(
        job.jobId,
        'Waiting for Salesforce',
        `Salesforce Async Job ID assigned: ${started.asyncProcessId}`
      );

      if (entry.cancelRequested) {
        try {
          await authRunner(targetOrg.id, (creds) =>
            cancelDeployFn({
              instanceUrl: creds.instanceUrl,
              accessToken: creds.accessToken,
              asyncProcessId: started.asyncProcessId,
              apiVersion: effectiveApiVersion,
            })
          );
          await updateDeploymentJob(job.jobId, {
            status: 'Cancelling',
            currentStage: 'Cancelling on Salesforce',
          });
        } catch (cancelErr) {
          entry.cancelRequested = false;
          await appendDeploymentEvent(
            job.jobId,
            'Cancel Failed',
            `Failed to cancel Quick Deploy ${started.asyncProcessId}: ${cancelErr.message}`,
            'error'
          );
        }
      }

      return await pollDeployUntilDone({
        jobId: job.jobId,
        sfAsyncId: started.asyncProcessId,
        targetOrgId: targetOrg.id,
        checkOnly: false,
        apiVersion: effectiveApiVersion,
        authRunner,
        checkDeployStatusFn,
        pollIntervalMs,
        maxIntervalMs,
        maxDurationMs,
        maxPolls,
      });
    } catch (err) {
      await appendDeploymentEvent(
        job.jobId,
        'Failed',
        err.message || 'Quick Deploy failed.',
        'error'
      );
      return updateDeploymentJob(job.jobId, {
        status: 'Failed',
        currentStage: 'Failed',
        deploymentStatus: 'Failed',
        errorMessage: err.message || 'Quick Deploy failed.',
        completedAt: new Date().toISOString(),
      });
    } finally {
      activeJobs.delete(job.jobId);
    }
  })();

  if (body.waitForCompletion === true) {
    return runnerPromise;
  }
  runnerPromise.catch(() => {});
  return job;
}
