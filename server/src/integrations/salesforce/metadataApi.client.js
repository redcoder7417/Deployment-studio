import axios from 'axios';
import env from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import {
  createCancelledError,
  isOperationCancelledError,
  throwIfAborted,
} from '../../utils/operationRegistry.js';
import { validateSalesforceUrl } from '../../utils/sfEndpoints.js';
import {
  buildCancelDeploySoap,
  buildCheckDeployStatusSoap,
  buildCheckRetrieveStatusSoap,
  buildDeployRecentValidationSoap,
  buildDeploySoap,
  buildDescribeMetadataSoap,
  buildListMetadataSoap,
  buildRetrieveManifestSoap,
  buildRetrieveSoap,
  extractSafeZipArchive,
  parseMetadataSoapResponse,
  toArray,
} from './salesforceXml.service.js';

const DEFAULT_SOAP_TIMEOUT_MS = 180000;

function nextBackoffDelay(currentMs, maxIntervalMs) {
  return Math.min(Math.max(Math.round(currentMs * 1.5), 1), maxIntervalMs);
}

function isTemporaryRetrieveStatusError(error) {
  if (!error) return false;
  const code = String(error.code || '').toUpperCase();
  const status = Number(error.statusCode || error?.response?.status || 0);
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
  return status === 429 || status >= 500;
}

async function postSoapRequest({
  instanceUrl,
  soapEnvelope,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  timeoutMs = DEFAULT_SOAP_TIMEOUT_MS,
  signal = undefined,
}) {
  throwIfAborted(signal);
  const validOrigin = validateSalesforceUrl(instanceUrl);
  const endpoint = `${validOrigin}/services/Soap/m/${apiVersion}`;

  try {
    const response = await httpClient.post(endpoint, soapEnvelope, {
      headers: {
        'Content-Type': 'text/xml; charset=UTF-8',
        SOAPAction: '""',
      },
      timeout: timeoutMs,
      responseType: 'text',
      ...(signal ? { signal } : {}),
    });
    return response.data;
  } catch (error) {
    if (isOperationCancelledError(error)) {
      throw createCancelledError('Salesforce Metadata API request terminated by user.');
    }
    // Salesforce SOAP faults often return HTTP 500 with a valid SOAP Fault XML body
    if (error?.response?.data && typeof error.response.data === 'string') {
      return error.response.data;
    }

    if (error?.response?.status === 401) {
      throw new AppError(
        'Salesforce session expired or is invalid.',
        401,
        'INVALID_SF_TOKEN'
      );
    }

    if (error?.response?.status === 403) {
      throw new AppError(
        'Insufficient permissions to access Salesforce Metadata API.',
        403,
        'SF_INSUFFICIENT_PERMISSIONS'
      );
    }

    throw new AppError(
      `Failed to communicate with Salesforce Metadata API: ${error.message || 'Network error'}`,
      502,
      'SF_NETWORK_ERROR'
    );
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AppError('Metadata retrieval cancelled.', 499, 'RETRIEVE_CANCELLED'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    function onAbort() {
      clearTimeout(timer);
      reject(new AppError('Metadata retrieval cancelled.', 499, 'RETRIEVE_CANCELLED'));
    }

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Discovers metadata types supported by the target Salesforce organization.
 */
export async function describeMetadata({
  instanceUrl,
  accessToken,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildDescribeMetadataSoap(accessToken, apiVersion);
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(xmlText, 'describeMetadataResponse');
  const metadataObjects = toArray(result?.metadataObjects).map((obj) => ({
    xmlName: obj.xmlName,
    directoryName: obj.directoryName || null,
    suffix: obj.suffix || null,
    inFolder: obj.inFolder === 'true' || obj.inFolder === true,
    metaFile: obj.metaFile === 'true' || obj.metaFile === true,
    childXmlNames: toArray(obj.childXmlNames),
  }));

  return {
    organizationNamespace: result?.organizationNamespace || null,
    partialSaveAllowed:
      result?.partialSaveAllowed === 'true' || result?.partialSaveAllowed === true,
    testRequired:
      result?.testRequired === 'true' || result?.testRequired === true,
    metadataObjects,
  };
}

/**
 * Lists metadata components for one or more queries (up to 3 per SOAP call per Salesforce limit).
 */
export async function listMetadata({
  instanceUrl,
  accessToken,
  metadataType,
  folder = null,
  queries = null,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const effectiveQueries =
    Array.isArray(queries) && queries.length > 0
      ? queries
      : [{ type: metadataType, folder }];

  const allResults = [];

  for (let i = 0; i < effectiveQueries.length; i += 3) {
    throwIfAborted(signal);
    const batch = effectiveQueries.slice(i, i + 3);
    const envelope = buildListMetadataSoap(accessToken, batch, apiVersion);

    const xmlText = await postSoapRequest({
      instanceUrl,
      soapEnvelope: envelope,
      apiVersion,
      httpClient,
      signal,
    });

    const result = parseMetadataSoapResponse(xmlText, 'listMetadataResponse');
    for (const item of toArray(result)) {
      allResults.push({
        id: item.id || null,
        fullName: item.fullName,
        fileName: item.fileName || null,
        type: item.type || batch[0]?.type || metadataType,
        namespacePrefix: item.namespacePrefix || null,
        lastModifiedDate: item.lastModifiedDate || null,
        lastModifiedByName: item.lastModifiedByName || null,
        lastModifiedById: item.lastModifiedById || null,
        manageableState: item.manageableState || null,
        createdDate: item.createdDate || null,
        createdByName: item.createdByName || null,
      });
    }
  }

  return allResults;
}

/**
 * Initiates an asynchronous Metadata API retrieve() request.
 */
async function startRetrieve({
  instanceUrl,
  accessToken,
  metadataType,
  fullNames,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildRetrieveSoap(
    accessToken,
    apiVersion,
    metadataType,
    fullNames
  );
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(xmlText, 'retrieveResponse');
  if (!result?.id) {
    throw new AppError(
      'Salesforce retrieve did not return an async process ID.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  return {
    asyncProcessId: result.id,
    done: result.done === 'true' || result.done === true,
    state: result.state || 'Queued',
  };
}

/**
 * Checks the status of an asynchronous Metadata API retrieve operation.
 */
async function checkRetrieveStatus({
  instanceUrl,
  accessToken,
  asyncProcessId,
  includeZip = true,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildCheckRetrieveStatusSoap(
    accessToken,
    asyncProcessId,
    includeZip
  );
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(
    xmlText,
    'checkRetrieveStatusResponse'
  );

  return {
    id: result?.id || asyncProcessId,
    done: result?.done === 'true' || result?.done === true,
    status: result?.status || 'InProgress',
    state: result?.state || result?.status || 'InProgress',
    success: result?.success === 'true' || result?.success === true,
    errorMessage: result?.errorMessage || null,
    errorStatusCode: result?.errorStatusCode || null,
    messages: toArray(result?.messages).map((msg) => ({
      fileName: msg.fileName || null,
      problem: msg.problem || String(msg),
    })),
    fileProperties: toArray(result?.fileProperties),
    zipFile: result?.zipFile || null,
  };
}

/**
 * Submits retrieve(), polls checkRetrieveStatus() with backoff and configurable upper limit,
 * and safely extracts the returned ZIP archive.
 */
export async function retrieveAndExtract({
  instanceUrl,
  accessToken,
  metadataType,
  fullNames,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  pollIntervalMs = env.retrievePollInitialMs,
  maxIntervalMs = env.retrievePollMaxIntervalMs,
  maxDurationMs = env.retrieveMaxDurationMs,
  maxPolls = undefined,
  onProgress,
  signal,
}) {
  onProgress?.('Requesting retrieval');
  const started = await startRetrieve({
    instanceUrl,
    accessToken,
    metadataType,
    fullNames,
    apiVersion,
    httpClient,
    signal,
  });

  onProgress?.('Waiting for Salesforce');

  let statusResult = null;
  const deadline = Date.now() + Math.max(Number(maxDurationMs) || env.retrieveMaxDurationMs, 100);
  const effectiveMaxInterval = Math.max(Number(maxIntervalMs) || pollIntervalMs, pollIntervalMs);
  let currentDelay = Math.max(Number(pollIntervalMs) || 1, 1);

  for (let attempt = 1; maxPolls === undefined || attempt <= maxPolls; attempt += 1) {
    if (signal?.aborted) {
      throw new AppError(
        'Metadata retrieval cancelled.',
        499,
        'RETRIEVE_CANCELLED'
      );
    }

    try {
      statusResult = await checkRetrieveStatus({
        instanceUrl,
        accessToken,
        asyncProcessId: started.asyncProcessId,
        includeZip: true,
        apiVersion,
        httpClient,
        signal,
      });

      if (statusResult.done) {
        break;
      }
    } catch (pollErr) {
      if (
        pollErr?.code === 'RETRIEVE_CANCELLED' ||
        pollErr?.code === 'OPERATION_CANCELLED' ||
        !isTemporaryRetrieveStatusError(pollErr)
      ) {
        throw pollErr;
      }
    }

    if (maxPolls !== undefined && attempt >= maxPolls) {
      break;
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      break;
    }

    await sleep(Math.min(currentDelay, remainingMs), signal);
    currentDelay = nextBackoffDelay(currentDelay, effectiveMaxInterval);
  }

  if (!statusResult || !statusResult.done) {
    throw new AppError(
      'Salesforce metadata retrieval timed out while waiting for completion.',
      504,
      'RETRIEVE_TIMEOUT'
    );
  }

  if (!statusResult.success) {
    const detail =
      statusResult.errorMessage ||
      statusResult.messages.map((m) => m.problem).join('; ') ||
      `Salesforce retrieval failed with status ${statusResult.status}`;
    throw new AppError(detail, 502, statusResult.errorStatusCode || 'SF_RETRIEVE_FAILED');
  }

  onProgress?.('Processing retrieved archive');
  const extracted = await extractSafeZipArchive(statusResult.zipFile);

  return {
    asyncProcessId: statusResult.id,
    status: statusResult.status,
    messages: statusResult.messages,
    fileProperties: statusResult.fileProperties,
    files: extracted.files,
    totalBytes: extracted.totalBytes,
  };
}

/**
 * Retrieves a complete singlePackage ZIP archive for a multi-type component list
 * (e.g. a Deployment Package) from a connected source Salesforce org.
 */
export async function retrievePackageZip({
  instanceUrl,
  accessToken,
  components,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  pollIntervalMs = env.retrievePollInitialMs,
  maxIntervalMs = env.retrievePollMaxIntervalMs,
  maxDurationMs = env.retrieveMaxDurationMs,
  maxPolls = undefined,
  onProgress,
  signal,
}) {
  onProgress?.('Requesting package archive from source org');
  const envelope = buildRetrieveManifestSoap(accessToken, apiVersion, components);
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const startRes = parseMetadataSoapResponse(xmlText, 'retrieveResponse');
  if (!startRes?.id) {
    throw new AppError(
      'Salesforce retrieve did not return an async process ID.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  let statusResult = null;
  const deadline = Date.now() + Math.max(Number(maxDurationMs) || env.retrieveMaxDurationMs, 100);
  const effectiveMaxInterval = Math.max(Number(maxIntervalMs) || pollIntervalMs, pollIntervalMs);
  let currentDelay = Math.max(Number(pollIntervalMs) || 1, 1);

  for (let attempt = 1; maxPolls === undefined || attempt <= maxPolls; attempt += 1) {
    try {
      statusResult = await checkRetrieveStatus({
        instanceUrl,
        accessToken,
        asyncProcessId: startRes.id,
        includeZip: true,
        apiVersion,
        httpClient,
        signal,
      });
      if (statusResult.done) break;
    } catch (pollErr) {
      if (
        pollErr?.code === 'RETRIEVE_CANCELLED' ||
        pollErr?.code === 'OPERATION_CANCELLED' ||
        !isTemporaryRetrieveStatusError(pollErr)
      ) {
        throw pollErr;
      }
    }
    if (maxPolls !== undefined && attempt >= maxPolls) break;
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) break;
    await sleep(Math.min(currentDelay, remainingMs), signal);
    currentDelay = nextBackoffDelay(currentDelay, effectiveMaxInterval);
  }

  if (!statusResult || !statusResult.done) {
    throw new AppError(
      'Salesforce package retrieval timed out.',
      504,
      'RETRIEVE_TIMEOUT'
    );
  }

  if (!statusResult.success || !statusResult.zipFile) {
    const detail =
      statusResult.errorMessage ||
      statusResult.messages.map((m) => m.problem).join('; ') ||
      `Salesforce package retrieval failed (${statusResult.status})`;
    throw new AppError(detail, 502, statusResult.errorStatusCode || 'SF_RETRIEVE_FAILED');
  }

  // Validate ZIP structure safely against path traversal before deploying
  const extracted = await extractSafeZipArchive(statusResult.zipFile);

  return {
    asyncProcessId: statusResult.id,
    zipFileBase64: statusResult.zipFile,
    files: extracted.files,
    fileProperties: statusResult.fileProperties || [],
    totalBytes: extracted.totalBytes,
    messages: statusResult.messages,
  };
}

/**
 * Initiates an asynchronous Salesforce Metadata API deploy() (validation or deployment).
 */
export async function startDeploy({
  instanceUrl,
  accessToken,
  zipFileBase64,
  deployOptions = {},
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildDeploySoap(accessToken, zipFileBase64, deployOptions);
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(xmlText, 'deployResponse');
  if (!result?.id) {
    throw new AppError(
      'Salesforce deploy did not return an async process ID.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  return {
    asyncProcessId: result.id,
    done: result.done === 'true' || result.done === true,
    state: result.state || 'Queued',
  };
}

/**
 * Checks the status and component/test details of an async Metadata API deploy().
 */
export async function checkDeployStatus({
  instanceUrl,
  accessToken,
  asyncProcessId,
  includeDetails = true,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildCheckDeployStatusSoap(
    accessToken,
    asyncProcessId,
    includeDetails
  );
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(
    xmlText,
    'checkDeployStatusResponse'
  );

  const componentSuccesses = toArray(result?.details?.componentSuccesses).map((c) => ({
    componentType: c.componentType || null,
    fullName: c.fullName || null,
    fileName: c.fileName || null,
    created: c.created === 'true' || c.created === true,
    changed: c.changed === 'true' || c.changed === true,
    deleted: c.deleted === 'true' || c.deleted === true,
    success: c.success === 'true' || c.success === true,
  }));

  const componentFailures = toArray(result?.details?.componentFailures).map((c) => ({
    componentType: c.componentType || null,
    fullName: c.fullName || null,
    fileName: c.fileName || null,
    lineNumber: c.lineNumber ? Number(c.lineNumber) : null,
    columnNumber: c.columnNumber ? Number(c.columnNumber) : null,
    problem: c.problem || 'Deployment error',
    problemType: c.problemType || 'Error',
  }));

  const testResult = result?.details?.runTestResult || null;
  const testFailures = toArray(testResult?.failures).map((f) => ({
    name: f.name || null,
    methodName: f.methodName || null,
    message: f.message || 'Test failure',
    stackTrace: f.stackTrace || null,
  }));

  const codeCoverageWarnings = toArray(testResult?.codeCoverageWarnings).map((w) => ({
    name: w.name || null,
    message: w.message || 'Coverage warning',
  }));

  return {
    id: result?.id || asyncProcessId,
    done: result?.done === 'true' || result?.done === true,
    status: result?.status || 'InProgress',
    stateDetail: result?.stateDetail || null,
    success: result?.success === 'true' || result?.success === true,
    checkOnly: result?.checkOnly === 'true' || result?.checkOnly === true,
    numberComponentsDeployed: Number(result?.numberComponentsDeployed || 0),
    numberComponentErrors: Number(result?.numberComponentErrors || 0),
    numberComponentsTotal: Number(result?.numberComponentsTotal || 0),
    numberTestsCompleted: Number(result?.numberTestsCompleted || 0),
    numberTestErrors: Number(result?.numberTestErrors || 0),
    numberTestsTotal: Number(result?.numberTestsTotal || 0),
    errorMessage: result?.errorMessage || null,
    errorStatusCode: result?.errorStatusCode || null,
    createdDate: result?.createdDate || null,
    completedDate: result?.completedDate || null,
    componentSuccesses,
    componentFailures,
    testFailures,
    codeCoverageWarnings,
  };
}

/**
 * Requests cancellation of an in-progress Salesforce Metadata API deploy().
 */
export async function cancelDeploy({
  instanceUrl,
  accessToken,
  asyncProcessId,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
}) {
  const envelope = buildCancelDeploySoap(accessToken, asyncProcessId);
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
  });

  const result = parseMetadataSoapResponse(xmlText, 'cancelDeployResponse');
  return {
    id: result?.id || asyncProcessId,
    done: result?.done === 'true' || result?.done === true,
  };
}

/**
 * Triggers a Salesforce Quick Deploy using a prior successful check-only validation ID.
 */
export async function deployRecentValidation({
  instanceUrl,
  accessToken,
  validationId,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
  signal = undefined,
}) {
  const envelope = buildDeployRecentValidationSoap(accessToken, validationId);
  const xmlText = await postSoapRequest({
    instanceUrl,
    soapEnvelope: envelope,
    apiVersion,
    httpClient,
    signal,
  });

  const result = parseMetadataSoapResponse(
    xmlText,
    'deployRecentValidationResponse'
  );
  const asyncProcessId =
    typeof result === 'string' ? result.trim() : result?.id || null;
  if (!asyncProcessId) {
    throw new AppError(
      'Salesforce deployRecentValidation did not return an async process ID.',
      502,
      'SF_INVALID_RESPONSE'
    );
  }

  return {
    asyncProcessId,
    done: false,
    state: 'Queued',
  };
}
