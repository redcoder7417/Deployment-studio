import env from '../../config/env.js';
import {
  cancelDeploy,
  checkDeployStatus,
  retrievePackageZip,
  startDeploy,
} from '../../integrations/salesforce/metadataApi.client.js';
import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import {
  checkUserDeploymentCredit,
  deductDeploymentCredit,
  syncUserDataToAdminServer,
} from '../../services/adminAuthClient.js';
import { withOrgAuthRetry } from '../../services/salesforceAuthService.js';
import { AppError } from '../../utils/AppError.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import {
  appendDeploymentEvent,
  computeDeploymentAnalytics,
  createDeploymentJob,
  getDeploymentJobById,
  listDeploymentJobs,
  updateDeploymentJob,
} from './deployment.store.js';

const VALID_TEST_LEVELS = new Set([
  'NoTestRun',
  'RunSpecifiedTests',
  'RunLocalTests',
  'RunAllTestsInOrg',
]);

const activeControllers = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

async function executeDeploymentLifecycle({
  jobId,
  user,
  deploymentName,
  targetOrgName,
  sourceOrgId,
  targetOrgId,
  components,
  apiVersion,
  zipFileBase64,
  checkOnly,
  testLevel,
  runTests,
  rollbackOnError,
  ignoreWarnings,
  authRunner,
  retrieveZipFn,
  startDeployFn,
  checkDeployStatusFn,
  deductCreditFn,
  syncUserDataFn,
  pollIntervalMs,
  maxPolls,
}) {
  const controller = new AbortController();
  activeControllers.set(jobId, controller);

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
          apiVersion: apiVersion || env.sfApiVersion,
          pollIntervalMs,
          maxPolls,
          signal: controller.signal,
        })
      );
      packageZipBase64 = retrieved.zipFileBase64;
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

    if (controller.signal.aborted) {
      throw new AppError('Job cancelled before submission.', 499, 'DEPLOY_CANCELLED');
    }

    await updateDeploymentJob(jobId, {
      currentStage: 'Submitting to Salesforce',
    });
    await appendDeploymentEvent(
      jobId,
      'Submitting to Salesforce',
      `Submitting ${checkOnly ? 'check-only validation' : 'deployment'} (${testLevel}) to target organization.`
    );

    const started = await authRunner(targetOrgId, (creds) =>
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
          singlePackage: true,
        },
        apiVersion: apiVersion || env.sfApiVersion,
      })
    );

    await updateDeploymentJob(jobId, {
      sfAsyncId: started.asyncProcessId,
      currentStage: 'Waiting for Salesforce',
    });
    await appendDeploymentEvent(
      jobId,
      'Waiting for Salesforce',
      `Salesforce Async Job ID assigned: ${started.asyncProcessId}`
    );

    let lastStatus = null;
    for (let attempt = 1; attempt <= maxPolls; attempt += 1) {
      if (controller.signal.aborted) {
        break;
      }

      lastStatus = await authRunner(targetOrgId, (creds) =>
        checkDeployStatusFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          asyncProcessId: started.asyncProcessId,
          includeDetails: true,
          apiVersion: apiVersion || env.sfApiVersion,
        })
      );

      await updateDeploymentJob(jobId, {
        currentStage: lastStatus.status || 'InProgress',
        componentsDeployed: lastStatus.numberComponentsDeployed,
        componentsErrors: lastStatus.numberComponentErrors,
        testsTotal: lastStatus.numberTestsTotal,
        testsCompleted: lastStatus.numberTestsCompleted,
        testsFailed: lastStatus.numberTestErrors,
      });

      if (lastStatus.done) {
        break;
      }

      if (attempt < maxPolls) {
        await sleep(pollIntervalMs);
      }
    }

    if (!lastStatus || !lastStatus.done) {
      const current = await getDeploymentJobById(jobId);
      if (current?.status === 'Cancelled') return current;
      throw new AppError(
        'Timed out waiting for Salesforce deployment status completion.',
        504,
        'DEPLOY_POLL_TIMEOUT'
      );
    }

    const now = new Date().toISOString();
    const isCanceled = String(lastStatus.status).toLowerCase() === 'canceled' ||
      String(lastStatus.status).toLowerCase() === 'cancelled';

    if (isCanceled) {
      await appendDeploymentEvent(
        jobId,
        'Cancelled',
        'Salesforce reported that the job was cancelled.',
        'warning'
      );
      return updateDeploymentJob(jobId, {
        status: 'Cancelled',
        currentStage: 'Cancelled',
        validationStatus: checkOnly ? 'Cancelled' : 'Not Run',
        deploymentStatus: checkOnly ? 'Validation Only' : 'Cancelled',
        completedAt: lastStatus.completedDate || now,
        details: {
          componentSuccesses: lastStatus.componentSuccesses,
          componentFailures: lastStatus.componentFailures,
          testFailures: lastStatus.testFailures,
          codeCoverageWarnings: lastStatus.codeCoverageWarnings,
        },
      });
    }

    const finalOk = Boolean(lastStatus.success);
    const errMsg = finalOk ? null : summarizeDeployError(lastStatus);

    await appendDeploymentEvent(
      jobId,
      finalOk ? 'Completed' : 'Failed',
      finalOk
        ? `${checkOnly ? 'Validation' : 'Deployment'} succeeded (${lastStatus.numberComponentsDeployed} components processed).`
        : errMsg,
      finalOk ? 'info' : 'error'
    );

    // Deduct exactly 1 credit ONLY after Salesforce confirms a real deployment succeeded
    if (!checkOnly && finalOk && user?.userId && user.userId !== 'test-user') {
      try {
        await deductCreditFn({
          userId: user.userId,
          jobId,
          deploymentName,
          targetOrgName,
        });
        await appendDeploymentEvent(
          jobId,
          'Credit Deducted',
          '1 deployment credit deducted for successful deployment.'
        );
      } catch (creditErr) {
        await appendDeploymentEvent(
          jobId,
          'Credit Sync Warning',
          `Deployment succeeded on Salesforce; credit ledger update note: ${creditErr.message}`,
          'warning'
        );
      }
    }

    const updatedJob = await updateDeploymentJob(jobId, {
      status: finalOk ? 'Succeeded' : 'Failed',
      currentStage: finalOk ? 'Completed' : 'Failed',
      validationStatus: checkOnly
        ? finalOk
          ? 'Validated'
          : 'Failed'
        : finalOk
          ? 'Validated'
          : 'Failed',
      deploymentStatus: checkOnly
        ? 'Validation Only'
        : finalOk
          ? 'Succeeded'
          : 'Failed',
      componentsDeployed: lastStatus.numberComponentsDeployed,
      componentsErrors: lastStatus.numberComponentErrors,
      testsTotal: lastStatus.numberTestsTotal,
      testsCompleted: lastStatus.numberTestsCompleted,
      testsFailed: lastStatus.numberTestErrors,
      errorMessage: errMsg,
      completedAt: lastStatus.completedDate || now,
      details: {
        componentSuccesses: lastStatus.componentSuccesses,
        componentFailures: lastStatus.componentFailures,
        testFailures: lastStatus.testFailures,
        codeCoverageWarnings: lastStatus.codeCoverageWarnings,
      },
    });

    if (user?.userId && user.userId !== 'test-user' && updatedJob) {
      syncUserDataFn({
        userId: user.userId,
        entityType: 'deployment',
        entityId: updatedJob.jobId,
        title: updatedJob.deploymentName,
        payload: {
          sfAsyncId: updatedJob.sfAsyncId,
          operationType: updatedJob.operationType,
          status: updatedJob.status,
          targetOrg: updatedJob.targetOrg?.name,
          componentCount: updatedJob.componentCount,
          completedAt: updatedJob.completedAt,
        },
      }).catch(() => {});
    }

    return updatedJob;
  } catch (err) {
    const now = new Date().toISOString();
    const isCancelled = err.code === 'DEPLOY_CANCELLED' || err.code === 'RETRIEVE_CANCELLED';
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
      completedAt: now,
    });
  } finally {
    activeControllers.delete(jobId);
  }
}

/**
 * Initiates a Salesforce check-only Validation (DS-012) or Deployment (DS-013).
 */
export async function startValidationOrDeployment(
  body = {},
  {
    user = null,
    authRunner = withOrgAuthRetry,
    retrieveZipFn = retrievePackageZip,
    startDeployFn = startDeploy,
    checkDeployStatusFn = checkDeployStatus,
    checkCreditFn = checkUserDeploymentCredit,
    deductCreditFn = deductDeploymentCredit,
    syncUserDataFn = syncUserDataToAdminServer,
    pollIntervalMs = 2000,
    maxPolls = 45,
  } = {}
) {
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

  // Enforce pre-flight credit eligibility ONLY on real deployments (never on validations)
  if (!checkOnly && user?.userId && user.userId !== 'test-user') {
    const creditCheck = await checkCreditFn(user.userId);
    if (!creditCheck?.allowed) {
      throw new AppError(
        'Deployment blocked: insufficient deployment credits on your account. Contact your administrator.',
        402,
        creditCheck?.reason || 'INSUFFICIENT_CREDITS'
      );
    }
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

  if (!body.zipFileBase64 && (!components || components.length === 0)) {
    throw new AppError(
      'Package components or a ZIP archive are required.',
      400,
      'EMPTY_PACKAGE'
    );
  }

  const testLevel = body.testLevel || 'NoTestRun';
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

  const sourceOrg = await findOrganizationByIdRaw(sourceOrgId);
  if (!sourceOrg) {
    throw new AppError(
      `Source organization "${sourceOrgId}" not found.`,
      404,
      'ORG_NOT_FOUND'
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

  const deploymentName =
    String(body.deploymentName || '').trim() ||
    `${packageName || 'Ad-hoc Package'} (${checkOnly ? 'Validation' : 'Deploy'})`;

  const job = await createDeploymentJob({
    packageId,
    packageName,
    deploymentName,
    sourceOrg,
    targetOrg,
    operationType,
    checkOnly,
    testLevel,
    runTests,
    rollbackOnError: body.rollbackOnError !== false,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    components,
    initiatedBy:
      user?.fullName || user?.username || body.initiatedBy || 'Deploy Studio User',
  });

  if (user?.userId && user.userId !== 'test-user') {
    syncUserDataFn({
      userId: user.userId,
      entityType: 'deployment',
      entityId: job.jobId,
      title: job.deploymentName,
      payload: {
        operationType: job.operationType,
        status: job.status,
        targetOrg: targetOrg.name,
        componentCount: components.length,
      },
    }).catch(() => {});
  }

  const runnerPromise = executeDeploymentLifecycle({
    jobId: job.jobId,
    user,
    deploymentName,
    targetOrgName: targetOrg.name,
    sourceOrgId,
    targetOrgId,
    components,
    apiVersion,
    zipFileBase64: body.zipFileBase64 || null,
    checkOnly,
    testLevel,
    runTests,
    rollbackOnError: body.rollbackOnError !== false,
    ignoreWarnings: Boolean(body.ignoreWarnings),
    authRunner,
    retrieveZipFn,
    startDeployFn,
    checkDeployStatusFn,
    deductCreditFn,
    syncUserDataFn,
    pollIntervalMs,
    maxPolls,
  });

  if (body.waitForCompletion === true) {
    return runnerPromise;
  }

  // Run asynchronously so Process Monitor can track progress cleanly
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
  { authRunner = withOrgAuthRetry, checkDeployStatusFn = checkDeployStatus } = {}
) {
  const job = await getDeploymentJob(jobId);
  if (!job.sfAsyncId) return job;

  const statusRes = await authRunner(job.targetOrg.id, (creds) =>
    checkDeployStatusFn({
      instanceUrl: creds.instanceUrl,
      accessToken: creds.accessToken,
      asyncProcessId: job.sfAsyncId,
      includeDetails: true,
    })
  );

  const patch = {
    currentStage: statusRes.status,
    componentsDeployed: statusRes.numberComponentsDeployed,
    componentsErrors: statusRes.numberComponentErrors,
    testsTotal: statusRes.numberTestsTotal,
    testsCompleted: statusRes.numberTestsCompleted,
    testsFailed: statusRes.numberTestErrors,
  };

  if (statusRes.done) {
    const ok = Boolean(statusRes.success);
    patch.status = ok ? 'Succeeded' : 'Failed';
    patch.validationStatus = job.checkOnly ? (ok ? 'Validated' : 'Failed') : ok ? 'Validated' : 'Failed';
    patch.deploymentStatus = job.checkOnly ? 'Validation Only' : ok ? 'Succeeded' : 'Failed';
    patch.errorMessage = ok ? null : summarizeDeployError(statusRes);
    patch.completedAt = statusRes.completedDate || new Date().toISOString();
    patch.details = {
      componentSuccesses: statusRes.componentSuccesses,
      componentFailures: statusRes.componentFailures,
      testFailures: statusRes.testFailures,
      codeCoverageWarnings: statusRes.codeCoverageWarnings,
    };
  }

  return updateDeploymentJob(jobId, patch);
}

export async function cancelDeploymentJob(
  jobId,
  { authRunner = withOrgAuthRetry, cancelDeployFn = cancelDeploy } = {}
) {
  const job = await getDeploymentJob(jobId);
  if (job.status !== 'Queued' && job.status !== 'Running') {
    throw new AppError(
      `Job "${jobId}" is already ${job.status} and cannot be cancelled.`,
      400,
      'JOB_NOT_CANCELLABLE'
    );
  }

  const controller = activeControllers.get(jobId);
  if (controller) {
    controller.abort();
  }

  if (job.sfAsyncId) {
    try {
      await authRunner(job.targetOrg.id, (creds) =>
        cancelDeployFn({
          instanceUrl: creds.instanceUrl,
          accessToken: creds.accessToken,
          asyncProcessId: job.sfAsyncId,
        })
      );
    } catch (err) {
      await appendDeploymentEvent(
        jobId,
        'Cancel Warning',
        `Salesforce cancelDeploy returned: ${err.message}`,
        'warning'
      );
    }
  }

  await appendDeploymentEvent(jobId, 'Cancelled', 'Cancelled by user request.', 'warning');
  return updateDeploymentJob(jobId, {
    status: 'Cancelled',
    currentStage: 'Cancelled',
    validationStatus: job.checkOnly ? 'Cancelled' : job.validationStatus,
    deploymentStatus: job.checkOnly ? 'Validation Only' : 'Cancelled',
    completedAt: new Date().toISOString(),
  });
}

export async function getDeploymentAnalytics() {
  return computeDeploymentAnalytics();
}
