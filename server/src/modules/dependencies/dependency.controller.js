import { syncUserDataToAdminServer } from '../../services/adminAuthClient.js';
import {
  analyzeDependencies,
  getDependencyAnalysis,
  getDependencyAnalysisGraph,
  getDependencyAnalysisHistory,
  removeDependencyAnalysis,
} from './dependency.service.js';

export async function analyzeDependenciesHandler(req, res, next) {
  try {
    const result = await analyzeDependencies(req.body);
    syncUserDataToAdminServer({
      userId: req.user?.userId,
      entityType: 'dependency_analysis',
      entityId: result.analysisId,
      title: `${result.packageName || 'Draft'} (${result.sourceOrg?.name || ''})`,
      payload: result.summary || {},
    });
    res.status(201).json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function listDependencyAnalysesHandler(req, res, next) {
  try {
    const items = await getDependencyAnalysisHistory({
      packageId: req.query.packageId || null,
      limit: req.query.limit || 25,
    });
    res.json({
      success: true,
      data: items,
    });
  } catch (error) {
    next(error);
  }
}

export async function getDependencyAnalysisHandler(req, res, next) {
  try {
    const result = await getDependencyAnalysis(req.params.analysisId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function getDependencyGraphHandler(req, res, next) {
  try {
    const result = await getDependencyAnalysisGraph(req.params.analysisId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteDependencyAnalysisHandler(req, res, next) {
  try {
    const result = await removeDependencyAnalysis(req.params.analysisId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}
