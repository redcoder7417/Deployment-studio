import crypto from 'node:crypto';
import { getDatabase } from '../../config/database.js';

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapPackageRow(row) {
  return {
    packageId: row.package_id,
    name: row.name,
    description: row.description || '',
    sourceOrgId: row.source_org_id || null,
    targetOrgId: row.target_org_id || null,
    currentVersion: row.current_version,
    apiVersion: row.api_version,
    componentCount: row.component_count,
    validationStatus: row.validation_status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapVersionRow(row) {
  return {
    versionNumber: row.version_number,
    apiVersion: row.api_version,
    components: parseJsonSafe(row.components_json, []),
    packageXml: row.package_xml,
    typesSummary: parseJsonSafe(row.types_summary_json, []),
    changeNote: row.change_note || '',
    createdAt: row.created_at,
  };
}

export async function createDeploymentPackage({
  name,
  description = '',
  sourceOrgId = null,
  targetOrgId = null,
  apiVersion,
  components,
  packageXml,
  typesSummary,
  changeNote = 'Initial package version',
  validationStatus = 'Valid',
}) {
  const db = getDatabase();
  const packageId = `pkg-${crypto.randomUUID()}`;
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO deployment_packages (
        package_id, name, description, source_org_id, target_org_id,
        current_version, api_version, component_count, validation_status,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
    ).run(
      packageId,
      name,
      description,
      sourceOrgId,
      targetOrgId,
      apiVersion,
      components.length,
      validationStatus,
      now,
      now
    );

    db.prepare(
      `INSERT INTO deployment_package_versions (
        id, package_id, version_number, api_version,
        components_json, package_xml, types_summary_json, change_note, created_at
      ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)`
    ).run(
      `${packageId}::v1`,
      packageId,
      apiVersion,
      JSON.stringify(components),
      packageXml,
      JSON.stringify(typesSummary),
      changeNote,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getDeploymentPackageById(packageId);
}

export async function updateDeploymentPackage(
  packageId,
  {
    name,
    description,
    sourceOrgId,
    targetOrgId,
    apiVersion,
    components,
    packageXml,
    typesSummary,
    changeNote = '',
    validationStatus = 'Valid',
  }
) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT * FROM deployment_packages WHERE package_id = ?')
    .get(packageId);

  if (!existing) return null;

  const nextVersion = existing.current_version + 1;
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE deployment_packages
       SET name = ?, description = ?, source_org_id = ?, target_org_id = ?,
           current_version = ?, api_version = ?, component_count = ?,
           validation_status = ?, updated_at = ?
       WHERE package_id = ?`
    ).run(
      name,
      description,
      sourceOrgId,
      targetOrgId,
      nextVersion,
      apiVersion,
      components.length,
      validationStatus,
      now,
      packageId
    );

    db.prepare(
      `INSERT INTO deployment_package_versions (
        id, package_id, version_number, api_version,
        components_json, package_xml, types_summary_json, change_note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `${packageId}::v${nextVersion}`,
      packageId,
      nextVersion,
      apiVersion,
      JSON.stringify(components),
      packageXml,
      JSON.stringify(typesSummary),
      changeNote || `Updated to v${nextVersion}`,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getDeploymentPackageById(packageId);
}

export async function listDeploymentPackages({ limit = 50 } = {}) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const rows = db
    .prepare(
      'SELECT * FROM deployment_packages ORDER BY updated_at DESC LIMIT ?'
    )
    .all(safeLimit);

  return rows.map(mapPackageRow);
}

export async function getDeploymentPackageById(packageId, versionNumber = null) {
  const db = getDatabase();
  const pkgRow = db
    .prepare('SELECT * FROM deployment_packages WHERE package_id = ?')
    .get(packageId);

  if (!pkgRow) return null;

  const targetVersion = versionNumber || pkgRow.current_version;
  const versionRow = db
    .prepare(
      'SELECT * FROM deployment_package_versions WHERE package_id = ? AND version_number = ?'
    )
    .get(packageId, targetVersion);

  const versionRows = db
    .prepare(
      `SELECT version_number, api_version, change_note, created_at,
              json_array_length(components_json) AS component_count
       FROM deployment_package_versions
       WHERE package_id = ?
       ORDER BY version_number DESC`
    )
    .all(packageId);

  const activeVersion = versionRow ? mapVersionRow(versionRow) : null;

  return {
    ...mapPackageRow(pkgRow),
    activeVersion: activeVersion?.versionNumber || pkgRow.current_version,
    components: activeVersion?.components || [],
    packageXml: activeVersion?.packageXml || '',
    typesSummary: activeVersion?.typesSummary || [],
    versions: versionRows.map((v) => ({
      versionNumber: v.version_number,
      apiVersion: v.api_version,
      componentCount: v.component_count,
      changeNote: v.change_note || '',
      createdAt: v.created_at,
    })),
  };
}

export async function listPackageVersions(packageId) {
  const db = getDatabase();
  const rows = db
    .prepare(
      'SELECT * FROM deployment_package_versions WHERE package_id = ? ORDER BY version_number DESC'
    )
    .all(packageId);

  return rows.map(mapVersionRow);
}

export async function deleteDeploymentPackage(packageId) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT package_id FROM deployment_packages WHERE package_id = ?')
    .get(packageId);

  if (!existing) return false;

  db.prepare('DELETE FROM deployment_packages WHERE package_id = ?').run(
    packageId
  );
  return true;
}
