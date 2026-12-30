import {
  getDeploymentSecurityStatus,
  getSecurityAuditHistory,
  recoverPasswordWithCode,
  setupInitialDeploymentPassword,
  verifyDeploymentPassword,
} from './security.service.js';

export async function getSecurityStatusHandler(_req, res, next) {
  try {
    const status = getDeploymentSecurityStatus();
    res.json({ success: true, data: status });
  } catch (error) {
    next(error);
  }
}

export async function setupPasswordHandler(req, res, next) {
  try {
    const result = setupInitialDeploymentPassword(req.body || {});
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function verifyPasswordHandler(req, res, next) {
  try {
    verifyDeploymentPassword(req.body?.password);
    res.json({
      success: true,
      data: { verified: true, status: getDeploymentSecurityStatus() },
    });
  } catch (error) {
    next(error);
  }
}

export async function recoverPasswordHandler(req, res, next) {
  try {
    const result = recoverPasswordWithCode(req.body || {});
    res.json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function getAuditLogHandler(req, res, next) {
  try {
    const logs = getSecurityAuditHistory({ limit: req.query.limit || 100 });
    res.json({ success: true, data: logs });
  } catch (error) {
    next(error);
  }
}
