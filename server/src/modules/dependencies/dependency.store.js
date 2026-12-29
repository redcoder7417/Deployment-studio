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

function mapAnalysisRow(row) {
  return {
    analysisId: row.analysis_id,
    packageId: row.package_id || null,
    packageName: row.package_name || null,
    sourceOrg: {
      id: row.source_org_id,
      name: row.source_org_name,
    },
    targetOrg: row.target_org_id
      ? {
          id: row.target_org_id,
          name: row.target_org_name,
        }
      : null,
    status: row.status,
    summary: {
      rootCount: row.root_count,
      totalEdges: row.total_edges,
      verifiedCount: row.verified_count,
      inferredCount: row.inferred_count,
      unknownCount: row.unknown_count,
      missingFromPackageCount: row.missing_from_package_count,
      missingFromTargetCount: row.missing_from_target_count,
    },
    rootComponents: parseJsonSafe(row.root_components_json, []),
    warnings: parseJsonSafe(row.warnings_json, []),
    createdAt: row.created_at,
  };
}

function mapEdgeRow(row) {
  return {
    id: row.id,
    sourceType: row.source_type,
    sourceName: row.source_name,
    targetType: row.target_type,
    targetName: row.target_name,
    confidence: row.confidence,
    detectionMethod: row.detection_method,
    evidence: row.evidence || '',
    inPackage: Boolean(row.in_package),
    existsInSourceOrg:
      row.exists_in_source_org === null || row.exists_in_source_org === undefined
        ? null
        : Boolean(row.exists_in_source_org),
    existsInTargetOrg:
      row.exists_in_target_org === null || row.exists_in_target_org === undefined
        ? null
        : Boolean(row.exists_in_target_org),
    missingStatus: row.missing_status,
  };
}

export async function saveDependencyAnalysis({
  packageId = null,
  packageName = null,
  sourceOrg,
  targetOrg = null,
  status,
  rootComponents = [],
  summary,
  warnings = [],
  edges = [],
  createdAt = new Date().toISOString(),
}) {
  const db = getDatabase();
  const analysisId = `dep-${crypto.randomUUID()}`;

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO dependency_analyses (
        analysis_id, package_id, package_name, source_org_id, source_org_name,
        target_org_id, target_org_name, status, root_count, total_edges,
        verified_count, inferred_count, unknown_count,
        missing_from_package_count, missing_from_target_count,
        root_components_json, warnings_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      analysisId,
      packageId,
      packageName,
      sourceOrg.id,
      sourceOrg.name,
      targetOrg?.id || null,
      targetOrg?.name || null,
      status,
      summary.rootCount,
      summary.totalEdges,
      summary.verifiedCount,
      summary.inferredCount,
      summary.unknownCount,
      summary.missingFromPackageCount,
      summary.missingFromTargetCount,
      JSON.stringify(rootComponents),
      JSON.stringify(warnings),
      createdAt
    );

    const insertEdgeStmt = db.prepare(
      `INSERT INTO dependency_edges (
        id, analysis_id, source_type, source_name, target_type, target_name,
        confidence, detection_method, evidence, in_package,
        exists_in_source_org, exists_in_target_org, missing_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const edge of edges) {
      const edgeId = `${analysisId}::${edge.sourceType}::${edge.sourceName}::${edge.targetType}::${edge.targetName}`;
      insertEdgeStmt.run(
        edgeId,
        analysisId,
        edge.sourceType,
        edge.sourceName,
        edge.targetType,
        edge.targetName,
        edge.confidence,
        edge.detectionMethod,
        edge.evidence || '',
        edge.inPackage ? 1 : 0,
        edge.existsInSourceOrg === null || edge.existsInSourceOrg === undefined
          ? null
          : edge.existsInSourceOrg
            ? 1
            : 0,
        edge.existsInTargetOrg === null || edge.existsInTargetOrg === undefined
          ? null
          : edge.existsInTargetOrg
            ? 1
            : 0,
        edge.missingStatus
      );
    }

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getDependencyAnalysisById(analysisId);
}

export async function getDependencyAnalysisById(analysisId) {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM dependency_analyses WHERE analysis_id = ?')
    .get(analysisId);

  if (!row) return null;

  const edgeRows = db
    .prepare(
      'SELECT * FROM dependency_edges WHERE analysis_id = ? ORDER BY missing_status ASC, confidence DESC, source_name ASC, target_name ASC'
    )
    .all(analysisId);

  const analysis = mapAnalysisRow(row);
  const edges = edgeRows.map(mapEdgeRow);

  const missingDependencies = edges.filter(
    (e) => e.confidence !== 'Unknown' && !e.inPackage
  );

  return {
    ...analysis,
    edges,
    missingDependencies,
  };
}

export async function listDependencyAnalyses({ packageId = null, limit = 25 } = {}) {
  const db = getDatabase();
  const safeLimit = Math.min(Math.max(Number(limit) || 25, 1), 100);
  const rows = packageId
    ? db
        .prepare(
          'SELECT * FROM dependency_analyses WHERE package_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(packageId, safeLimit)
    : db
        .prepare(
          'SELECT * FROM dependency_analyses ORDER BY created_at DESC LIMIT ?'
        )
        .all(safeLimit);

  return rows.map(mapAnalysisRow);
}

export async function deleteDependencyAnalysis(analysisId) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT analysis_id FROM dependency_analyses WHERE analysis_id = ?')
    .get(analysisId);

  if (!existing) return false;

  db.prepare('DELETE FROM dependency_analyses WHERE analysis_id = ?').run(
    analysisId
  );
  return true;
}
