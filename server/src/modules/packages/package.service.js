import env from '../../config/env.js';
import {
  findOrganizationByIdRaw,
  listOrganizations,
} from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import { getComparisonById } from '../comparison/comparison.store.js';
import {
  SUPPORTED_METADATA_TYPES,
  buildProfilePermissionWarnings,
} from '../metadata/metadata.types.js';
import {
  createDeploymentPackage,
  deleteDeploymentPackage,
  getDeploymentPackageById,
  listDeploymentPackages,
  listPackageVersions,
  updateDeploymentPackage,
} from './package.store.js';
import {
  validateComparisonPackageRequest,
  validateManifestRequest,
  validatePackageComponents,
  validatePackageTitle,
  validateSavePackageRequest,
} from './package.validator.js';
import { generatePackageXml } from './packageXml.generator.js';
import { parsePackageXml } from './packageXml.parser.js';

export function getPackageBuilderConfig() {
  return {
    defaultApiVersion: env.sfApiVersion,
    supportedApiVersions: ['66.0', '65.0', '64.0', '63.0', '62.0', '61.0', '60.0', '59.0', '58.0'],
    metadataTypes: SUPPORTED_METADATA_TYPES.map((t) => ({
      name: t.name,
      label: t.label,
      category: t.category,
      isCore: Boolean(t.isCore),
    })),
  };
}

export function buildPackageManifest(body) {
  const { apiVersion, components, duplicatesRemoved } =
    validateManifestRequest(body);

  const { packageXml, typesSummary } = generatePackageXml({
    components,
    apiVersion,
  });

  const warnings = buildProfilePermissionWarnings(components);

  return {
    apiVersion,
    totalComponents: components.length,
    duplicatesRemoved,
    typesSummary,
    components,
    packageXml,
    warnings,
    generatedAt: new Date().toISOString(),
  };
}

export async function buildPackageFromComparison(body) {
  const { comparisonId, changeTypes, metadataTypes, apiVersion } =
    validateComparisonPackageRequest(body);

  const comparison = await getComparisonById(comparisonId);
  if (!comparison) {
    throw new AppError(
      `Comparison run "${comparisonId}" not found.`,
      404,
      'COMPARISON_NOT_FOUND'
    );
  }

  const changeSet = new Set(changeTypes);
  const typeSet = metadataTypes ? new Set(metadataTypes) : null;

  const warnings = [];
  if (changeSet.has('Deleted')) {
    warnings.push(
      'Deleted components (target-only) are included in selection; deployable deletions require destructiveChanges.xml in a later module.'
    );
  }

  const selectedItems = (comparison.items || []).filter((item) => {
    const matchesChange = changeSet.has(item.changeType);
    const matchesType = !typeSet || typeSet.has(item.metadataType);
    return matchesChange && matchesType;
  });

  if (selectedItems.length === 0) {
    throw new AppError(
      'No components in this comparison matched the selected change types and metadata filters.',
      400,
      'NO_MATCHING_COMPONENTS'
    );
  }

  const { components, duplicatesRemoved } = validatePackageComponents(
    selectedItems.map((item) => ({
      metadataType: item.metadataType,
      fullName: item.fullName,
    }))
  );

  const { packageXml, typesSummary } = generatePackageXml({
    components,
    apiVersion,
  });

  warnings.push(...buildProfilePermissionWarnings(components));

  return {
    comparisonId: comparison.comparisonId,
    sourceOrg: comparison.sourceOrg,
    targetOrg: comparison.targetOrg,
    apiVersion,
    totalComponents: components.length,
    duplicatesRemoved,
    typesSummary,
    components,
    packageXml,
    warnings,
    generatedAt: new Date().toISOString(),
  };
}

async function verifyOrgAssociations(sourceOrgId, targetOrgId) {
  if (sourceOrgId) {
    const src = await findOrganizationByIdRaw(sourceOrgId);
    if (!src) {
      throw new AppError(
        `Source organization "${sourceOrgId}" not found.`,
        404,
        'ORG_NOT_FOUND'
      );
    }
  }
  if (targetOrgId) {
    const tgt = await findOrganizationByIdRaw(targetOrgId);
    if (!tgt) {
      throw new AppError(
        `Target organization "${targetOrgId}" not found.`,
        404,
        'ORG_NOT_FOUND'
      );
    }
  }
}

async function enrichPackageWithOrgNames(pkg) {
  if (!pkg) return null;
  const orgs = await listOrganizations();
  const orgMap = new Map(orgs.map((o) => [o.id, o]));
  const src = pkg.sourceOrgId ? orgMap.get(pkg.sourceOrgId) : null;
  const tgt = pkg.targetOrgId ? orgMap.get(pkg.targetOrgId) : null;

  return {
    ...pkg,
    sourceOrg: src ? { id: src.id, name: src.name, alias: src.alias } : null,
    targetOrg: tgt ? { id: tgt.id, name: tgt.name, alias: tgt.alias } : null,
  };
}

export async function listSavedPackages({ limit = 50 } = {}) {
  const packages = await listDeploymentPackages({ limit });
  const orgs = await listOrganizations();
  const orgMap = new Map(orgs.map((o) => [o.id, o]));

  return packages.map((pkg) => {
    const src = pkg.sourceOrgId ? orgMap.get(pkg.sourceOrgId) : null;
    const tgt = pkg.targetOrgId ? orgMap.get(pkg.targetOrgId) : null;
    return {
      ...pkg,
      sourceOrg: src ? { id: src.id, name: src.name, alias: src.alias } : null,
      targetOrg: tgt ? { id: tgt.id, name: tgt.name, alias: tgt.alias } : null,
    };
  });
}

export async function saveNewPackage(body) {
  const validated = validateSavePackageRequest(body);
  await verifyOrgAssociations(validated.sourceOrgId, validated.targetOrgId);

  const { packageXml, typesSummary } = generatePackageXml({
    components: validated.components,
    apiVersion: validated.apiVersion,
  });

  const saved = await createDeploymentPackage({
    ...validated,
    packageXml,
    typesSummary,
    changeNote: validated.changeNote || 'Initial package version',
    validationStatus: 'Valid',
  });

  return enrichPackageWithOrgNames(saved);
}

export async function getSavedPackage(packageId, versionNumber = null) {
  const pkg = await getDeploymentPackageById(packageId, versionNumber);
  if (!pkg) {
    throw new AppError(
      `Deployment package "${packageId}" not found.`,
      404,
      'PACKAGE_NOT_FOUND'
    );
  }
  return enrichPackageWithOrgNames(pkg);
}

function computeVersionDelta(currVersion, prevVersion) {
  if (!prevVersion) {
    return {
      isInitial: true,
      addedCount: currVersion.components?.length || 0,
      removedCount: 0,
      addedComponents: currVersion.components || [],
      removedComponents: [],
      apiVersionChanged: false,
    };
  }

  const keyOf = (c) => `${c.metadataType}::${String(c.fullName).toLowerCase()}`;
  const prevMap = new Map((prevVersion.components || []).map((c) => [keyOf(c), c]));
  const currMap = new Map((currVersion.components || []).map((c) => [keyOf(c), c]));

  const addedComponents = [];
  for (const [k, comp] of currMap.entries()) {
    if (!prevMap.has(k)) addedComponents.push(comp);
  }

  const removedComponents = [];
  for (const [k, comp] of prevMap.entries()) {
    if (!currMap.has(k)) removedComponents.push(comp);
  }

  return {
    isInitial: false,
    addedCount: addedComponents.length,
    removedCount: removedComponents.length,
    addedComponents,
    removedComponents,
    apiVersionChanged: String(currVersion.apiVersion) !== String(prevVersion.apiVersion),
  };
}

function buildAutoChangeNote(existingPkg, validated, delta) {
  const parts = [];
  if (delta.addedCount > 0) parts.push(`+${delta.addedCount} added`);
  if (delta.removedCount > 0) parts.push(`-${delta.removedCount} removed`);
  if (String(existingPkg.apiVersion) !== String(validated.apiVersion)) {
    parts.push(`API v${existingPkg.apiVersion} → v${validated.apiVersion}`);
  }
  if (
    existingPkg.name !== validated.name ||
    (existingPkg.description || '') !== (validated.description || '') ||
    (existingPkg.sourceOrgId || null) !== (validated.sourceOrgId || null) ||
    (existingPkg.targetOrgId || null) !== (validated.targetOrgId || null)
  ) {
    parts.push('metadata/org settings updated');
  }
  return parts.length > 0 ? parts.join(', ') : `Updated to v${existingPkg.currentVersion + 1}`;
}

export async function editSavedPackage(packageId, body) {
  const validated = validateSavePackageRequest(body);
  await verifyOrgAssociations(validated.sourceOrgId, validated.targetOrgId);

  const existingPkg = await getDeploymentPackageById(packageId);
  if (!existingPkg) {
    throw new AppError(
      `Deployment package "${packageId}" not found.`,
      404,
      'PACKAGE_NOT_FOUND'
    );
  }

  const delta = computeVersionDelta(
    { components: validated.components, apiVersion: validated.apiVersion },
    { components: existingPkg.components, apiVersion: existingPkg.apiVersion }
  );

  const metadataChanged =
    existingPkg.name !== validated.name ||
    (existingPkg.description || '') !== (validated.description || '') ||
    (existingPkg.sourceOrgId || null) !== (validated.sourceOrgId || null) ||
    (existingPkg.targetOrgId || null) !== (validated.targetOrgId || null) ||
    delta.apiVersionChanged ||
    delta.addedCount > 0 ||
    delta.removedCount > 0;

  if (!metadataChanged && !validated.changeNote) {
    const enriched = await enrichPackageWithOrgNames(existingPkg);
    return { ...enriched, unchanged: true };
  }

  const { packageXml, typesSummary } = generatePackageXml({
    components: validated.components,
    apiVersion: validated.apiVersion,
  });

  const resolvedChangeNote =
    validated.changeNote || buildAutoChangeNote(existingPkg, validated, delta);

  const updated = await updateDeploymentPackage(packageId, {
    ...validated,
    changeNote: resolvedChangeNote,
    packageXml,
    typesSummary,
    validationStatus: 'Valid',
  });

  return enrichPackageWithOrgNames(updated);
}

export async function removeSavedPackage(packageId) {
  const deleted = await deleteDeploymentPackage(packageId);
  if (!deleted) {
    throw new AppError(
      `Deployment package "${packageId}" not found.`,
      404,
      'PACKAGE_NOT_FOUND'
    );
  }
  return { deleted: true, packageId };
}

export async function getSavedPackageVersions(packageId) {
  const pkg = await getDeploymentPackageById(packageId);
  if (!pkg) {
    throw new AppError(
      `Deployment package "${packageId}" not found.`,
      404,
      'PACKAGE_NOT_FOUND'
    );
  }
  const versions = await listPackageVersions(packageId);
  // Versions are ordered newest-first (DESC)
  return versions.map((ver, idx) => {
    const prev = versions[idx + 1] || null;
    return {
      ...ver,
      diff: computeVersionDelta(ver, prev),
    };
  });
}

export async function restoreSavedPackageVersion(packageId, versionNumber) {
  const targetVer = Number(versionNumber);
  if (!Number.isInteger(targetVer) || targetVer < 1) {
    throw new AppError('Invalid package version number.', 400, 'INVALID_VERSION');
  }

  const pkg = await getDeploymentPackageById(packageId);
  if (!pkg) {
    throw new AppError(
      `Deployment package "${packageId}" not found.`,
      404,
      'PACKAGE_NOT_FOUND'
    );
  }

  const versions = await listPackageVersions(packageId);
  const targetSnapshot = versions.find((v) => v.versionNumber === targetVer);
  if (!targetSnapshot) {
    throw new AppError(
      `Version v${targetVer} not found for package "${pkg.name}".`,
      404,
      'VERSION_NOT_FOUND'
    );
  }

  const updated = await updateDeploymentPackage(packageId, {
    name: pkg.name,
    description: pkg.description,
    sourceOrgId: pkg.sourceOrgId,
    targetOrgId: pkg.targetOrgId,
    apiVersion: targetSnapshot.apiVersion,
    components: targetSnapshot.components,
    packageXml: targetSnapshot.packageXml,
    typesSummary: targetSnapshot.typesSummary,
    changeNote: `Restored from v${targetVer}`,
    validationStatus: 'Valid',
  });

  return enrichPackageWithOrgNames(updated);
}

export async function importPackageFromXml(body) {
  const {
    xml,
    save = false,
    name,
    description = '',
    sourceOrgId = null,
    targetOrgId = null,
  } = body || {};

  const cleanTitle = validatePackageTitle(name, 'Package title');
  const parsed = parsePackageXml(xml);
  const { packageXml, typesSummary } = generatePackageXml({
    components: parsed.components,
    apiVersion: parsed.apiVersion,
  });

  if (save) {
    const saved = await saveNewPackage({
      name: cleanTitle,
      description,
      sourceOrgId,
      targetOrgId,
      apiVersion: parsed.apiVersion,
      components: parsed.components,
      changeNote: 'Imported from package.xml',
    });
    return {
      saved: true,
      duplicatesRemoved: parsed.duplicatesRemoved,
      package: saved,
    };
  }

  return {
    saved: false,
    name: cleanTitle,
    apiVersion: parsed.apiVersion,
    totalComponents: parsed.components.length,
    duplicatesRemoved: parsed.duplicatesRemoved,
    typesSummary,
    components: parsed.components,
    packageXml,
    validation: {
      valid: true,
      issues: [],
    },
  };
}

export async function validatePackageStructure(body) {
  const {
    apiVersion,
    components,
    sourceOrgId = null,
    targetOrgId = null,
  } = body || {};

  const issues = [];
  const warnings = [];

  if (sourceOrgId && targetOrgId && sourceOrgId === targetOrgId) {
    issues.push('Source and target organizations cannot be the same.');
  }

  await verifyOrgAssociations(sourceOrgId, targetOrgId);

  const { apiVersion: validVersion, components: validComponents, duplicatesRemoved } =
    validateManifestRequest({ apiVersion, components });

  if (duplicatesRemoved > 0) {
    warnings.push(`${duplicatesRemoved} duplicate component(s) removed during validation.`);
  }
  warnings.push(...buildProfilePermissionWarnings(validComponents));

  const { packageXml, typesSummary } = generatePackageXml({
    components: validComponents,
    apiVersion: validVersion,
  });

  return {
    valid: issues.length === 0,
    issues,
    warnings,
    apiVersion: validVersion,
    totalComponents: validComponents.length,
    typesSummary,
    packageXml,
  };
}

export async function exportSavedPackage(
  packageId,
  { format = 'xml', version = null } = {}
) {
  const normalizedFormat = String(format || 'xml').toLowerCase();
  if (normalizedFormat !== 'xml' && normalizedFormat !== 'json') {
    throw new AppError(
      'Export format must be "xml" or "json".',
      400,
      'INVALID_EXPORT_FORMAT'
    );
  }

  const versionNum = version ? Number(version) : null;
  const pkg = await getSavedPackage(packageId, versionNum);
  const safeSlug = pkg.name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'package';

  if (normalizedFormat === 'xml') {
    return {
      format: 'xml',
      contentType: 'application/xml; charset=utf-8',
      fileName: `${safeSlug}-v${pkg.activeVersion}-package.xml`,
      content: pkg.packageXml,
    };
  }

  return {
    format: 'json',
    contentType: 'application/json; charset=utf-8',
    fileName: `${safeSlug}-v${pkg.activeVersion}.json`,
    content: JSON.stringify(pkg, null, 2),
  };
}
