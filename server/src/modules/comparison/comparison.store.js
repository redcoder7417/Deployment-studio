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

function mapComparisonRow(row) {
  return {
    comparisonId: row.comparison_id,
    sourceOrg: {
      id: row.source_org_id,
      name: row.source_org_name,
      alias: row.source_org_alias,
    },
    targetOrg: {
      id: row.target_org_id,
      name: row.target_org_name,
      alias: row.target_org_alias,
    },
    metadataTypes: parseJsonSafe(row.metadata_types_json, []),
    comparisonMode: row.comparison_mode,
    status: row.status,
    summary: {
      totalCompared: row.total_compared,
      added: row.added_count,
      modified: row.modified_count,
      deleted: row.deleted_count,
      unchanged: row.unchanged_count,
      totalDifferences: row.added_count + row.modified_count + row.deleted_count,
    },
    unsupportedTypes: parseJsonSafe(row.unsupported_types_json, []),
    warnings: parseJsonSafe(row.warnings_json, []),
    errorMessage: row.error_message || null,
    startedAt: row.started_at,
    completedAt: row.completed_at || null,
  };
}

function mapComparisonItemRow(row) {
  return {
    id: row.id,
    metadataType: row.metadata_type,
    fullName: row.full_name,
    logicalName: row.logical_name,
    changeType: row.change_type,
    comparisonBasis: row.comparison_basis,
    sourceExists: Boolean(row.source_exists),
    targetExists: Boolean(row.target_exists),
    source: parseJsonSafe(row.source_json, null),
    target: parseJsonSafe(row.target_json, null),
    diffReasons: parseJsonSafe(row.diff_reasons_json, []),
    changeSummary: row.change_summary || '',
  };
}

export async function saveComparisonRun({
  sourceOrg,
  targetOrg,
  metadataTypes,
  comparisonMode,
  status,
  summary,
  unsupportedTypes = [],
  warnings = [],
  errorMessage = null,
  startedAt,
  completedAt,
  items = [],
}) {
  const db = getDatabase();
  const comparisonId = `cmp-${crypto.randomUUID()}`;

  const insertRunStmt = db.prepare(`
    INSERT INTO org_comparisons (
      comparison_id, source_org_id, source_org_name, source_org_alias,
      target_org_id, target_org_name, target_org_alias,
      metadata_types_json, comparison_mode, status,
      total_compared, added_count, modified_count, deleted_count, unchanged_count,
      unsupported_types_json, warnings_json, error_message, started_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO org_comparison_items (
      id, comparison_id, metadata_type, full_name, logical_name,
      change_type, comparison_basis, source_exists, target_exists,
      source_json, target_json, diff_reasons_json, change_summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    insertRunStmt.run(
      comparisonId,
      sourceOrg.id,
      sourceOrg.name,
      sourceOrg.alias,
      targetOrg.id,
      targetOrg.name,
      targetOrg.alias,
      JSON.stringify(metadataTypes),
      comparisonMode,
      status,
      summary.totalCompared,
      summary.added,
      summary.modified,
      summary.deleted,
      summary.unchanged,
      JSON.stringify(unsupportedTypes),
      JSON.stringify(warnings),
      errorMessage,
      startedAt,
      completedAt
    );

    for (const item of items) {
      const itemId = `${comparisonId}::${item.metadataType}::${item.logicalName}::${item.fullName}`;
      insertItemStmt.run(
        itemId,
        comparisonId,
        item.metadataType,
        item.fullName,
        item.logicalName,
        item.changeType,
        item.comparisonBasis,
        item.sourceExists ? 1 : 0,
        item.targetExists ? 1 : 0,
        JSON.stringify(item.source ?? null),
        JSON.stringify(item.target ?? null),
        JSON.stringify(item.diffReasons || []),
        item.changeSummary || ''
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getComparisonById(comparisonId);
}

export async function listComparisonRuns({ limit = 20 } = {}) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const rows = db
    .prepare(
      'SELECT * FROM org_comparisons ORDER BY started_at DESC LIMIT ?'
    )
    .all(safeLimit);

  return rows.map(mapComparisonRow);
}

export async function getComparisonById(
  comparisonId,
  { changeType = null, metadataType = null, search = null } = {}
) {
  const db = getDatabase();
  const runRow = db
    .prepare('SELECT * FROM org_comparisons WHERE comparison_id = ?')
    .get(comparisonId);

  if (!runRow) return null;

  const conditions = ['comparison_id = ?'];
  const params = [comparisonId];

  if (changeType) {
    conditions.push('change_type = ?');
    params.push(changeType);
  }
  if (metadataType) {
    conditions.push('metadata_type = ?');
    params.push(metadataType);
  }
  if (search && search.trim()) {
    conditions.push('(LOWER(full_name) LIKE ? OR LOWER(change_summary) LIKE ?)');
    const pattern = `%${search.trim().toLowerCase()}%`;
    params.push(pattern, pattern);
  }

  const itemRows = db
    .prepare(
      `SELECT * FROM org_comparison_items
       WHERE ${conditions.join(' AND ')}
       ORDER BY metadata_type ASC, full_name ASC`
    )
    .all(...params);

  return {
    ...mapComparisonRow(runRow),
    items: itemRows.map(mapComparisonItemRow),
  };
}

export async function deleteComparisonRun(comparisonId) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT comparison_id FROM org_comparisons WHERE comparison_id = ?')
    .get(comparisonId);

  if (!existing) return false;

  db.prepare('DELETE FROM org_comparisons WHERE comparison_id = ?').run(
    comparisonId
  );
  return true;
}
