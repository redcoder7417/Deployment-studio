import {
  cancelDeploymentJob,
  checkPackageValidationStatus,
  getDeploymentAnalytics,
  getDeploymentBackupInfo,
  getDeploymentJob,
  listDeployments,
  previewDestructiveChanges,
  rollbackDeploymentJob,
  startQuickDeploy,
  startValidationOrDeployment,
  syncDeploymentJobStatus,
} from './deployment.service.js';
import { detectPackageTestClasses } from './testDetection.service.js';

export async function detectTestClassesHandler(req, res, next) {
  try {
    const data = await detectPackageTestClasses(req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function checkValidationStatusHandler(req, res, next) {
  try {
    const data = await checkPackageValidationStatus(req.body || {});
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function startDeploymentHandler(req, res, next) {
  try {
    const job = await startValidationOrDeployment(req.body);
    res.status(201).json({ success: true, data: job });
  } catch (error) {
    next(error);
  }
}

export async function previewDestructiveHandler(req, res, next) {
  try {
    const preview = await previewDestructiveChanges(req.body || {});
    res.json({ success: true, data: preview });
  } catch (error) {
    next(error);
  }
}

export async function quickDeployHandler(req, res, next) {
  try {
    const job = await startQuickDeploy(req.params.jobId, req.body || {});
    res.status(201).json({ success: true, data: job });
  } catch (error) {
    next(error);
  }
}

export async function getBackupInfoHandler(req, res, next) {
  try {
    const info = await getDeploymentBackupInfo(req.params.jobId);
    res.json({ success: true, data: info });
  } catch (error) {
    next(error);
  }
}

export async function rollbackDeploymentHandler(req, res, next) {
  try {
    const result = await rollbackDeploymentJob(req.params.jobId, req.body || {});
    res.status(result.rollbackJob ? 201 : 200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listDeploymentsHandler(req, res, next) {
  try {
    const jobs = await listDeployments({
      operationType: req.query.operationType || null,
      status: req.query.status || null,
      targetOrgId: req.query.targetOrgId || null,
      search: req.query.search || null,
      limit: req.query.limit || 50,
    });
    res.json({ success: true, data: jobs });
  } catch (error) {
    next(error);
  }
}

export async function getDeploymentHandler(req, res, next) {
  try {
    const job = await getDeploymentJob(req.params.jobId);
    res.json({ success: true, data: job });
  } catch (error) {
    next(error);
  }
}

export async function syncDeploymentStatusHandler(req, res, next) {
  try {
    const job = await syncDeploymentJobStatus(req.params.jobId);
    res.json({ success: true, data: job });
  } catch (error) {
    next(error);
  }
}

export async function cancelDeploymentHandler(req, res, next) {
  try {
    const job = await cancelDeploymentJob(req.params.jobId);
    res.json({ success: true, data: job });
  } catch (error) {
    next(error);
  }
}

export async function getAnalyticsHandler(req, res, next) {
  try {
    const analytics = await getDeploymentAnalytics();
    res.json({ success: true, data: analytics });
  } catch (error) {
    next(error);
  }
}
