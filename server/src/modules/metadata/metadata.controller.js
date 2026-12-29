import {
  discoverMetadataTypes,
  getComponentDetails,
  getMetadataCatalog,
  getMetadataRetrievalStatus,
  getOrganizationSyncHistory,
  listMetadataComponents,
  listObjectCustomFields,
  retrieveMetadataComponents,
} from './metadata.service.js';
import { checkCrossOrgAvailability } from './metadataAvailability.service.js';

export function getMetadataCatalogHandler(_req, res) {
  res.json({
    success: true,
    data: getMetadataCatalog(),
  });
}

export async function getMetadataTypesHandler(req, res, next) {
  try {
    const refresh = req.query.refresh === 'true';
    const result = await discoverMetadataTypes(req.params.orgId, {
      refresh,
      signal: req.operationSignal,
    });
    res.json({
      success: true,
      data: result.types,
      meta: {
        organizationId: result.organizationId,
        cached: result.cached,
        retrievedAt: result.retrievedAt,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getObjectFieldsHandler(req, res, next) {
  try {
    const refresh = req.query.refresh === 'true';
    const includeDeleted = req.query.includeDeleted === 'true';
    const result = await listObjectCustomFields(
      req.params.orgId,
      req.params.objectName,
      {
        refresh,
        includeDeleted,
        signal: req.operationSignal,
      }
    );
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMetadataComponentsHandler(req, res, next) {
  try {
    const refresh = req.query.refresh === 'true';
    const refreshMode =
      req.query.refreshMode === 'incremental' ? 'incremental' : 'full';
    const includeDeleted = req.query.includeDeleted === 'true';
    const objectName = req.query.objectName || null;
    const result = await listMetadataComponents(
      req.params.orgId,
      req.query.type,
      {
        refresh,
        refreshMode,
        includeDeleted,
        objectName,
        signal: req.operationSignal,
      }
    );
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function getMetadataSyncHistoryHandler(req, res, next) {
  try {
    const history = await getOrganizationSyncHistory(req.params.orgId, {
      metadataType: req.query.type || null,
      limit: req.query.limit || 25,
    });
    res.json({
      success: true,
      data: history,
    });
  } catch (error) {
    next(error);
  }
}

export async function checkMetadataAvailabilityHandler(req, res, next) {
  try {
    const result = await checkCrossOrgAvailability(req.body);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
}

export async function retrieveMetadataHandler(req, res, next) {
  try {
    const asyncMode =
      req.query.async === 'true' || req.body?.async === true;
    const result = await retrieveMetadataComponents(
      req.params.orgId,
      req.body,
      {
        asyncMode,
        signal: asyncMode ? undefined : req.operationSignal,
      }
    );

    if (result.async) {
      return res.status(202).json({
        success: true,
        data: result.job,
      });
    }

    return res.json({
      success: true,
      data: {
        job: result.job,
        components: result.components,
      },
    });
  } catch (error) {
    next(error);
  }
}

export async function getRetrievalStatusHandler(req, res, next) {
  try {
    const job = await getMetadataRetrievalStatus(
      req.params.orgId,
      req.params.jobId
    );
    res.json({
      success: true,
      data: job,
    });
  } catch (error) {
    next(error);
  }
}

export async function getComponentDetailsHandler(req, res, next) {
  try {
    const component = await getComponentDetails(
      req.params.orgId,
      req.params.type,
      req.params.fullName
    );
    res.json({
      success: true,
      data: component,
    });
  } catch (error) {
    next(error);
  }
}
