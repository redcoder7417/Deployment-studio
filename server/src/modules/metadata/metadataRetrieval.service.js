import crypto from 'node:crypto';
import path from 'node:path';
import { retrieveAndExtract } from '../../integrations/salesforce/metadataApi.client.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { AppError } from '../../utils/AppError.js';
import { saveComponentXmlEntries } from './metadataStore.js';
import { buildStableComponentId } from './metadata.normalizer.js';

const MAX_RETAINED_JOBS = 100;
const retrievalJobs = new Map();

function pruneOldJobs() {
  if (retrievalJobs.size <= MAX_RETAINED_JOBS) return;
  const keys = Array.from(retrievalJobs.keys());
  const removeCount = retrievalJobs.size - MAX_RETAINED_JOBS;
  for (let i = 0; i < removeCount; i += 1) {
    retrievalJobs.delete(keys[i]);
  }
}

function getBaseStem(filePath) {
  const base = path.posix.basename(filePath);
  if (base.endsWith('-meta.xml')) {
    const withoutMeta = base.slice(0, -'-meta.xml'.length);
    const dotIdx = withoutMeta.lastIndexOf('.');
    return dotIdx > 0 ? withoutMeta.slice(0, dotIdx) : withoutMeta;
  }
  const dotIdx = base.lastIndexOf('.');
  return dotIdx > 0 ? base.slice(0, dotIdx) : base;
}

function matchFilesForComponent(metadataType, fullName, files) {
  // Ignore package.xml when matching component files
  const componentFiles = files.filter(
    (f) => path.posix.basename(f.fileName).toLowerCase() !== 'package.xml'
  );

  // Strip namespace prefix if matching packaged file paths or match exact fullName
  const shortName = fullName.includes('__')
    ? fullName.split('__').slice(1).join('__')
    : fullName;

  if (metadataType === 'CustomField' && fullName.includes('.')) {
    const objectName = fullName.split('.')[0];
    return componentFiles.filter((f) => {
      const stem = getBaseStem(f.fileName);
      return (
        stem === objectName ||
        stem === fullName ||
        f.fileName.includes(`/${fullName}.`)
      );
    });
  }

  return componentFiles.filter((f) => {
    const stem = getBaseStem(f.fileName);
    return stem === fullName || stem === shortName;
  });
}

function buildComponentResult({
  organizationId,
  metadataType,
  fullName,
  matchedFiles,
  retrievedAt,
}) {
  const metaFile = matchedFiles.find((f) => f.fileName.endsWith('-meta.xml'));
  const sourceFile = matchedFiles.find((f) => !f.fileName.endsWith('-meta.xml'));
  const primaryFile = sourceFile || metaFile || null;

  return {
    id: buildStableComponentId(organizationId, metadataType, fullName),
    fullName,
    metadataType,
    retrievedAt,
    hasXml: Boolean(primaryFile),
    primaryFileName: primaryFile?.fileName || null,
    xml: primaryFile?.content || null,
    metaXml:
      sourceFile && metaFile
        ? metaFile.content
        : null,
    files: matchedFiles.map((f) => ({
      fileName: f.fileName,
      sizeBytes: f.sizeBytes,
    })),
  };
}

export function sanitizeJob(job) {
  if (!job) return null;
  return {
    jobId: job.jobId,
    organizationId: job.organizationId,
    metadataType: job.metadataType,
    status: job.status,
    currentStep: job.currentStep,
    stepsCompleted: job.stepsCompleted,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    totalComponents: job.totalComponents,
    retrievedComponents: job.retrievedComponents,
    warnings: job.warnings,
    error: job.error,
    components: job.components,
  };
}

export function getRetrievalJob(organizationId, jobId) {
  const job = retrievalJobs.get(jobId);
  if (!job || job.organizationId !== organizationId) {
    throw new AppError(
      `Metadata retrieval job "${jobId}" not found.`,
      404,
      'JOB_NOT_FOUND'
    );
  }
  return sanitizeJob(job);
}

/**
 * Starts a metadata XML retrieval job and runs it asynchronously.
 * Callers can await `completionPromise` or return immediately with `job` for polling.
 */
export function startMetadataRetrievalJob({
  organizationId,
  metadataType,
  fullNames,
  authRunner = withOrgAuthRetry,
  retrieveClient = retrieveAndExtract,
  pollIntervalMs,
  maxPolls,
  signal = undefined,
}) {
  pruneOldJobs();

  const jobId = `ret-${crypto.randomUUID()}`;
  const abortController = new AbortController();
  let onExternalAbort = null;
  if (signal) {
    if (signal.aborted) {
      abortController.abort(signal.reason);
    } else {
      onExternalAbort = () => abortController.abort(signal.reason);
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const job = {
    jobId,
    organizationId,
    metadataType,
    fullNames,
    status: 'Queued',
    currentStep: 'Initializing connection',
    stepsCompleted: [],
    startedAt: new Date().toISOString(),
    completedAt: null,
    totalComponents: fullNames.length,
    retrievedComponents: null,
    warnings: [],
    error: null,
    components: null,
    _abortController: abortController,
  };

  retrievalJobs.set(jobId, job);

  const advanceStep = (stepName) => {
    if (job.currentStep && !job.stepsCompleted.includes(job.currentStep)) {
      job.stepsCompleted.push(job.currentStep);
    }
    job.currentStep = stepName;
  };

  const completionPromise = (async () => {
    try {
      job.status = 'Running';

      const extracted = await authRunner(organizationId, (creds) =>
        retrieveClient({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          apiVersion: creds.apiVersion,
          metadataType,
          fullNames,
          pollIntervalMs,
          maxPolls,
          signal: abortController.signal,
          onProgress: (step) => advanceStep(step),
        })
      );

      advanceStep('Normalizing results');

      const retrievedAt = new Date().toISOString();
      const components = fullNames.map((fullName) => {
        const matchedFiles = matchFilesForComponent(
          metadataType,
          fullName,
          extracted.files
        );
        return buildComponentResult({
          organizationId,
          metadataType,
          fullName,
          matchedFiles,
          retrievedAt,
        });
      });

      const retrievedWithXml = components.filter((c) => c.hasXml);
      await saveComponentXmlEntries(
        organizationId,
        metadataType,
        retrievedWithXml
      );

      const warnings = (extracted.messages || []).map((m) =>
        m.fileName ? `${m.fileName}: ${m.problem}` : m.problem
      );

      const missingNames = components
        .filter((c) => !c.hasXml)
        .map((c) => c.fullName);
      if (missingNames.length > 0) {
        warnings.push(
          `No source/XML files returned in archive for: ${missingNames.join(', ')}`
        );
      }

      if (job.currentStep && !job.stepsCompleted.includes(job.currentStep)) {
        job.stepsCompleted.push(job.currentStep);
      }

      job.warnings = warnings;
      job.retrievedComponents = retrievedWithXml.length;
      job.components = components;
      job.completedAt = retrievedAt;
      job.status =
        warnings.length > 0 ? 'Completed with Warnings' : 'Completed';
      job.currentStep = job.status;

      return sanitizeJob(job);
    } catch (error) {
      const isCancelled = error.code === 'RETRIEVE_CANCELLED';
      const isTimedOut = error.code === 'RETRIEVE_TIMEOUT';
      job.completedAt = isTimedOut ? null : new Date().toISOString();
      job.error = error.message || 'Metadata retrieval failed.';
      job.status = isCancelled
        ? 'Cancelled'
        : isTimedOut
          ? 'Unknown'
          : 'Failed';
      job.currentStep = isTimedOut
        ? 'Status Unknown (Polling Timed Out)'
        : job.status;
      throw error;
    } finally {
      if (signal && onExternalAbort) {
        signal.removeEventListener('abort', onExternalAbort);
      }
    }
  })();

  return {
    job: sanitizeJob(job),
    completionPromise,
  };
}

export function cancelRetrievalJob(organizationId, jobId) {
  const job = retrievalJobs.get(jobId);
  if (!job || job.organizationId !== organizationId) {
    throw new AppError(
      `Metadata retrieval job "${jobId}" not found.`,
      404,
      'JOB_NOT_FOUND'
    );
  }
  job._abortController?.abort();
  return sanitizeJob(job);
}
