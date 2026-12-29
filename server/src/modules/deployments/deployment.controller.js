import {
  cancelDeploymentJob,
  getDeploymentAnalytics,
  getDeploymentJob,
  listDeployments,
  startQuickDeploy,
  startValidationOrDeployment,
  syncDeploymentJobStatus,
} from './deployment.service.js';

export async function startDeploymentHandler(req, res, next) {
  try {
    const job = await startValidationOrDeployment(req.body);
    res.status(201).json({ success: true, data: job });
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
