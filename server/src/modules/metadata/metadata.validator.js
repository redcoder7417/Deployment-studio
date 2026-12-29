import { AppError } from '../../utils/AppError.js';
import {
  getMetadataTypeConfig,
  resolveDynamicMetadataTypeConfig,
} from './metadata.types.js';

export const MAX_RETRIEVE_COMPONENTS = 25;

// Disallow control characters, wildcards, and XML/path special characters in fullNames
const UNSAFE_NAME_REGEX = /[\x00-\x1f<>*"'\\]/;
const VALID_METADATA_TYPE_SYNTAX = /^[A-Za-z][A-Za-z0-9_]{1,80}$/;
const VALID_OBJECT_NAME_SYNTAX = /^[A-Za-z][A-Za-z0-9_]{0,120}$/;

export function validateObjectName(rawObjectName) {
  if (!rawObjectName || typeof rawObjectName !== 'string' || !rawObjectName.trim()) {
    throw new AppError(
      'Salesforce object API name is required.',
      400,
      'INVALID_OBJECT_NAME'
    );
  }
  const trimmed = rawObjectName.trim();
  if (!VALID_OBJECT_NAME_SYNTAX.test(trimmed)) {
    throw new AppError(
      `Invalid Salesforce object API name "${trimmed}".`,
      400,
      'INVALID_OBJECT_NAME'
    );
  }
  return trimmed;
}

export function validateMetadataType(typeName, { allowDynamic = false } = {}) {
  if (!typeName || typeof typeName !== 'string') {
    throw new AppError(
      'Metadata type query parameter is required.',
      400,
      'MISSING_METADATA_TYPE'
    );
  }

  const trimmed = typeName.trim();
  if (!VALID_METADATA_TYPE_SYNTAX.test(trimmed)) {
    throw new AppError(
      `Invalid metadata type format "${trimmed}".`,
      400,
      'UNSUPPORTED_METADATA_TYPE'
    );
  }

  const config = getMetadataTypeConfig(trimmed);
  if (!config) {
    if (allowDynamic) {
      return resolveDynamicMetadataTypeConfig(trimmed);
    }
    throw new AppError(
      `Unsupported metadata type "${trimmed}".`,
      400,
      'UNSUPPORTED_METADATA_TYPE'
    );
  }

  return config;
}

export function validateComponentFullName(fullName) {
  if (!fullName || typeof fullName !== 'string' || !fullName.trim()) {
    throw new AppError(
      'Component fullName is required.',
      400,
      'INVALID_COMPONENT_NAME'
    );
  }

  const trimmed = fullName.trim();
  if (trimmed.length > 256 || UNSAFE_NAME_REGEX.test(trimmed)) {
    throw new AppError(
      `Invalid component name "${trimmed}".`,
      400,
      'INVALID_COMPONENT_NAME'
    );
  }

  return trimmed;
}

export function validateRetrieveRequest(body) {
  const { metadataType, fullNames } = body || {};
  const typeConfig = validateMetadataType(metadataType, { allowDynamic: true });

  if (!Array.isArray(fullNames) || fullNames.length === 0) {
    throw new AppError(
      'fullNames must be a non-empty array of component API names.',
      400,
      'INVALID_RETRIEVE_INPUT'
    );
  }

  if (fullNames.length > MAX_RETRIEVE_COMPONENTS) {
    throw new AppError(
      `Cannot retrieve more than ${MAX_RETRIEVE_COMPONENTS} components in a single request.`,
      400,
      'RETRIEVE_LIMIT_EXCEEDED'
    );
  }

  const normalizedNames = Array.from(
    new Set(fullNames.map((name) => validateComponentFullName(name)))
  );

  return {
    typeConfig,
    metadataType: typeConfig.name,
    fullNames: normalizedNames,
  };
}

export const MAX_AVAILABILITY_COMPONENTS = 50;

export function validateAvailabilityRequest(body) {
  const {
    sourceOrgId,
    targetOrgId,
    components,
    refresh = false,
    autoSync = true,
  } = body || {};

  if (!sourceOrgId || typeof sourceOrgId !== 'string' || !sourceOrgId.trim()) {
    throw new AppError('sourceOrgId is required.', 400, 'INVALID_AVAILABILITY_INPUT');
  }
  if (!targetOrgId || typeof targetOrgId !== 'string' || !targetOrgId.trim()) {
    throw new AppError('targetOrgId is required.', 400, 'INVALID_AVAILABILITY_INPUT');
  }
  if (sourceOrgId.trim() === targetOrgId.trim()) {
    throw new AppError(
      'Source and target organizations must be different.',
      400,
      'SAME_ORG_COMPARISON'
    );
  }
  if (!Array.isArray(components) || components.length === 0) {
    throw new AppError(
      'components must be a non-empty array of { metadataType, fullName }.',
      400,
      'INVALID_AVAILABILITY_INPUT'
    );
  }
  if (components.length > MAX_AVAILABILITY_COMPONENTS) {
    throw new AppError(
      `Cannot check availability for more than ${MAX_AVAILABILITY_COMPONENTS} components per request.`,
      400,
      'AVAILABILITY_LIMIT_EXCEEDED'
    );
  }

  const seen = new Set();
  const normalizedComponents = [];

  for (const item of components) {
    const typeConfig = validateMetadataType(item?.metadataType);
    const fullName = validateComponentFullName(item?.fullName);
    const dedupKey = `${typeConfig.name}::${fullName}`;
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      normalizedComponents.push({
        metadataType: typeConfig.name,
        fullName,
      });
    }
  }

  return {
    sourceOrgId: sourceOrgId.trim(),
    targetOrgId: targetOrgId.trim(),
    components: normalizedComponents,
    refresh: Boolean(refresh),
    autoSync: Boolean(autoSync),
  };
}
