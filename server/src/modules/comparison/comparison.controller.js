import { syncUserDataToAdminServer } from '../../services/adminAuthClient.js';
import {
  compareComponentDetail,
  exportComparisonData,
  getComparisonDetails,
  getComparisonHistory,
  removeComparison,
  runOrgComparison,
} from './comparison.service.js';

export async function runComparisonHandler(req, res, next) {
  try {
    const result = await runOrgComparison(req.body);
    syncUserDataToAdminServer({
      userId: req.user?.userId,
      entityType: 'comparison',
      entityId: result.comparisonId,
      title: `${result.sourceOrg?.name || ''} → ${result.targetOrg?.name || ''}`,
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

export async function listComparisonsHandler(req, res, next) {
  try {
    const runs = await getComparisonHistory({ limit: req.query.limit || 20 });
    res.json({
      success: true,
      data: runs,
    });
  } catch (error) {
    next(error);
  }
}

export async function getComparisonHandler(req, res, next) {
  try {
    const result = await getComparisonDetails(req.params.comparisonId, {
      changeType: req.query.changeType || null,
      metadataType: req.query.metadataType || null,
      search: req.query.search || null,
    });
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteComparisonHandler(req, res, next) {
  try {
    const result = await removeComparison(req.params.comparisonId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function compareComponentHandler(req, res, next) {
  try {
    const result = await compareComponentDetail(req.body);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function exportComparisonHandler(req, res, next) {
  try {
    const exported = await exportComparisonData(req.params.comparisonId, {
      format: req.query.format || 'json',
      changeType: req.query.changeType || null,
      metadataType: req.query.metadataType || null,
      search: req.query.search || null,
    });

    res.setHeader('Content-Type', exported.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${exported.fileName}"`
    );
    res.send(exported.content);
  } catch (error) {
    next(error);
  }
}
