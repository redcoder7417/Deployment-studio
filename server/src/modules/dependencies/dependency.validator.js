import { AppError } from '../../utils/AppError.js';
import { validatePackageComponents } from '../packages/package.validator.js';

export const MAX_DEPENDENCY_ROOT_COMPONENTS = 100;

export function validateAnalyzeDependenciesRequest(body) {
  const {
    packageId = null,
    sourceOrgId,
    targetOrgId = null,
    components = null,
    retrieveMissingXml = true,
    useToolingDependencyApi = true,
  } = body || {};

  if (!sourceOrgId || typeof sourceOrgId !== 'string' || !sourceOrgId.trim()) {
    throw new AppError(
      'sourceOrgId is required for dependency analysis.',
      400,
      'INVALID_DEPENDENCY_INPUT'
    );
  }

  const cleanSourceOrgId = sourceOrgId.trim();
  const cleanTargetOrgId =
    typeof targetOrgId === 'string' && targetOrgId.trim()
      ? targetOrgId.trim()
      : null;

  if (cleanTargetOrgId && cleanTargetOrgId === cleanSourceOrgId) {
    throw new AppError(
      'Source and target organizations must be different.',
      400,
      'SAME_ORG_ASSOCIATION'
    );
  }

  const cleanPackageId =
    typeof packageId === 'string' && packageId.trim() ? packageId.trim() : null;

  let validatedComponents = null;
  if (!cleanPackageId) {
    const res = validatePackageComponents(components);
    if (res.components.length > MAX_DEPENDENCY_ROOT_COMPONENTS) {
      throw new AppError(
        `Cannot analyze more than ${MAX_DEPENDENCY_ROOT_COMPONENTS} components in a single run.`,
        400,
        'DEPENDENCY_LIMIT_EXCEEDED'
      );
    }
    validatedComponents = res.components;
  }

  return {
    packageId: cleanPackageId,
    sourceOrgId: cleanSourceOrgId,
    targetOrgId: cleanTargetOrgId,
    components: validatedComponents,
    retrieveMissingXml: Boolean(retrieveMissingXml),
    useToolingDependencyApi: Boolean(useToolingDependencyApi),
  };
}
