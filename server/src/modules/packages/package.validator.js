import env from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import {
  validateComponentFullName,
  validateMetadataType,
} from '../metadata/metadata.validator.js';

const MAX_PACKAGE_COMPONENTS = 500;
const API_VERSION_REGEX = /^\d{2}\.0$/;
const ALLOWED_CHANGE_TYPES = new Set(['Added', 'Modified', 'Deleted', 'Unchanged']);

export function validateApiVersion(rawVersion) {
  if (rawVersion === undefined || rawVersion === null || rawVersion === '') {
    return env.sfApiVersion;
  }

  const str = String(rawVersion).trim();
  if (!API_VERSION_REGEX.test(str)) {
    throw new AppError(
      'API version must be in Salesforce format (e.g. "62.0").',
      400,
      'INVALID_API_VERSION'
    );
  }

  const num = Number(str);
  if (num < 30 || num > 75) {
    throw new AppError(
      'API version must be between 30.0 and 75.0.',
      400,
      'INVALID_API_VERSION'
    );
  }

  return str;
}

export function validatePackageComponents(components) {
  if (!Array.isArray(components) || components.length === 0) {
    throw new AppError(
      'At least one metadata component is required to build a package manifest.',
      400,
      'EMPTY_PACKAGE'
    );
  }

  if (components.length > MAX_PACKAGE_COMPONENTS) {
    throw new AppError(
      `Package cannot exceed ${MAX_PACKAGE_COMPONENTS} components.`,
      400,
      'PACKAGE_LIMIT_EXCEEDED'
    );
  }

  const deduped = [];
  const seen = new Set();
  let duplicatesRemoved = 0;

  for (const item of components) {
    const typeConfig = validateMetadataType(item?.metadataType, {
      allowDynamic: true,
    });
    const fullName = validateComponentFullName(item?.fullName);
    const key = `${typeConfig.name}::${fullName.toLowerCase()}`;

    if (seen.has(key)) {
      duplicatesRemoved += 1;
      continue;
    }

    seen.add(key);
    deduped.push({
      metadataType: typeConfig.name,
      fullName,
    });
  }

  return {
    components: deduped.sort((a, b) =>
      a.metadataType === b.metadataType
        ? a.fullName.localeCompare(b.fullName)
        : a.metadataType.localeCompare(b.metadataType)
    ),
    duplicatesRemoved,
  };
}

export function validateManifestRequest(body) {
  const { apiVersion, components } = body || {};
  const validVersion = validateApiVersion(apiVersion);
  const { components: validComponents, duplicatesRemoved } =
    validatePackageComponents(components);

  return {
    apiVersion: validVersion,
    components: validComponents,
    duplicatesRemoved,
  };
}

export function validateComparisonPackageRequest(body) {
  const {
    comparisonId,
    changeTypes = ['Added', 'Modified'],
    metadataTypes = null,
    apiVersion,
  } = body || {};

  if (!comparisonId || typeof comparisonId !== 'string' || !comparisonId.trim()) {
    throw new AppError('comparisonId is required.', 400, 'INVALID_COMPARISON_ID');
  }

  if (!Array.isArray(changeTypes) || changeTypes.length === 0) {
    throw new AppError(
      'changeTypes must be a non-empty array (e.g. ["Added", "Modified"]).',
      400,
      'INVALID_CHANGE_TYPES'
    );
  }

  const validChangeTypes = Array.from(
    new Set(
      changeTypes.map((ct) => {
        if (!ALLOWED_CHANGE_TYPES.has(ct)) {
          throw new AppError(
            `Invalid changeType "${ct}".`,
            400,
            'INVALID_CHANGE_TYPES'
          );
        }
        return ct;
      })
    )
  );

  const validMetadataTypes =
    Array.isArray(metadataTypes) && metadataTypes.length > 0
      ? Array.from(
          new Set(
            metadataTypes.map(
              (t) => validateMetadataType(t, { allowDynamic: true }).name
            )
          )
        )
      : null;

  return {
    comparisonId: comparisonId.trim(),
    changeTypes: validChangeTypes,
    metadataTypes: validMetadataTypes,
    apiVersion: validateApiVersion(apiVersion),
  };
}

export function validatePackageTitle(rawName, label = 'Package title') {
  if (!rawName || typeof rawName !== 'string' || rawName.trim().length < 2) {
    throw new AppError(
      `${label} must be at least 2 characters.`,
      400,
      'INVALID_PACKAGE_NAME'
    );
  }
  if (rawName.trim().length > 120) {
    throw new AppError(
      `${label} cannot exceed 120 characters.`,
      400,
      'INVALID_PACKAGE_NAME'
    );
  }
  return rawName.trim();
}

export function validateSavePackageRequest(body) {
  const {
    name,
    description = '',
    sourceOrgId = null,
    targetOrgId = null,
    apiVersion,
    components,
    changeNote = '',
  } = body || {};

  const cleanName = validatePackageTitle(name, 'Package name');

  const cleanSourceOrg =
    typeof sourceOrgId === 'string' && sourceOrgId.trim()
      ? sourceOrgId.trim()
      : null;
  const cleanTargetOrg =
    typeof targetOrgId === 'string' && targetOrgId.trim()
      ? targetOrgId.trim()
      : null;

  if (cleanSourceOrg && cleanTargetOrg && cleanSourceOrg === cleanTargetOrg) {
    throw new AppError(
      'Source and target organizations cannot be the same.',
      400,
      'SAME_ORG_ASSOCIATION'
    );
  }

  const validVersion = validateApiVersion(apiVersion);
  const { components: validComponents, duplicatesRemoved } =
    validatePackageComponents(components);

  return {
    name: cleanName,
    description: typeof description === 'string' ? description.trim().slice(0, 500) : '',
    sourceOrgId: cleanSourceOrg,
    targetOrgId: cleanTargetOrg,
    apiVersion: validVersion,
    components: validComponents,
    duplicatesRemoved,
    changeNote: typeof changeNote === 'string' ? changeNote.trim().slice(0, 240) : '',
  };
}
