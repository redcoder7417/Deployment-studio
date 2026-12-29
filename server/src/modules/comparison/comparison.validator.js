import { AppError } from '../../utils/AppError.js';
import { CORE_METADATA_TYPE_NAMES } from '../metadata/metadata.types.js';
import {
  validateComponentFullName,
  validateMetadataType,
  validateObjectName,
} from '../metadata/metadata.validator.js';

export function validateComparisonRequest(body) {
  const {
    sourceOrgId,
    targetOrgId,
    metadataTypes,
    objectName = null,
    scope = 'core',
    refresh = false,
  } = body || {};

  if (!sourceOrgId || typeof sourceOrgId !== 'string' || !sourceOrgId.trim()) {
    throw new AppError('sourceOrgId is required.', 400, 'INVALID_COMPARISON_INPUT');
  }
  if (!targetOrgId || typeof targetOrgId !== 'string' || !targetOrgId.trim()) {
    throw new AppError('targetOrgId is required.', 400, 'INVALID_COMPARISON_INPUT');
  }
  if (sourceOrgId.trim() === targetOrgId.trim()) {
    throw new AppError(
      'Source and target organizations must be different.',
      400,
      'SAME_ORG_COMPARISON'
    );
  }

  let resolvedTypes = null;
  if (Array.isArray(metadataTypes) && metadataTypes.length > 0) {
    resolvedTypes = Array.from(
      new Set(
        metadataTypes.map(
          (t) => validateMetadataType(t, { allowDynamic: true }).name
        )
      )
    );
  } else if (scope === 'all') {
    resolvedTypes = null; // Determined dynamically from both orgs' describeMetadata()
  } else {
    resolvedTypes = [...CORE_METADATA_TYPE_NAMES];
  }

  const validObjectName = objectName ? validateObjectName(objectName) : null;

  return {
    sourceOrgId: sourceOrgId.trim(),
    targetOrgId: targetOrgId.trim(),
    metadataTypes: resolvedTypes,
    objectName: validObjectName,
    scope: resolvedTypes ? 'explicit' : 'all',
    refresh: Boolean(refresh),
  };
}

export function validateComponentComparisonRequest(body) {
  const {
    sourceOrgId,
    targetOrgId,
    metadataType,
    fullName,
    targetFullName,
    refresh = false,
  } = body || {};

  if (!sourceOrgId || typeof sourceOrgId !== 'string' || !sourceOrgId.trim()) {
    throw new AppError('sourceOrgId is required.', 400, 'INVALID_COMPARISON_INPUT');
  }
  if (!targetOrgId || typeof targetOrgId !== 'string' || !targetOrgId.trim()) {
    throw new AppError('targetOrgId is required.', 400, 'INVALID_COMPARISON_INPUT');
  }
  if (sourceOrgId.trim() === targetOrgId.trim()) {
    throw new AppError(
      'Source and target organizations must be different.',
      400,
      'SAME_ORG_COMPARISON'
    );
  }

  const typeConfig = validateMetadataType(metadataType, { allowDynamic: true });
  const validSourceName = validateComponentFullName(fullName);
  const validTargetName = targetFullName
    ? validateComponentFullName(targetFullName)
    : validSourceName;

  return {
    sourceOrgId: sourceOrgId.trim(),
    targetOrgId: targetOrgId.trim(),
    metadataType: typeConfig.name,
    fullName: validSourceName,
    targetFullName: validTargetName,
    refresh: Boolean(refresh),
  };
}
