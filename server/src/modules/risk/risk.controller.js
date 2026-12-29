import {
  analyzePackageRisk,
  getRiskAssessment,
  getRiskHistory,
} from './risk.service.js';

export async function analyzeRiskHandler(req, res, next) {
  try {
    const result = await analyzePackageRisk(req.body);
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
}

export async function listRiskHandler(req, res, next) {
  try {
    const items = await getRiskHistory({
      packageId: req.query.packageId || null,
      limit: req.query.limit || 20,
    });
    res.json({ success: true, data: items });
  } catch (error) {
    next(error);
  }
}

export async function getRiskHandler(req, res, next) {
  try {
    const item = await getRiskAssessment(req.params.assessmentId);
    res.json({ success: true, data: item });
  } catch (error) {
    next(error);
  }
}
