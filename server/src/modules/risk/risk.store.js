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

function mapAssessmentRow(row) {
  return {
    assessmentId: row.assessment_id,
    packageId: row.package_id || null,
    packageName: row.package_name || null,
    sourceOrg: row.source_org_id
      ? { id: row.source_org_id, name: row.source_org_name }
      : null,
    targetOrg: row.target_org_id
      ? {
          id: row.target_org_id,
          name: row.target_org_name,
          environmentType: row.target_env_type || null,
        }
      : null,
    riskScore: row.risk_score,
    riskLevel: row.risk_level,
    totalComponents: row.total_components,
    findingCount: row.finding_count,
    blockingCount: row.blocking_count,
    findings: parseJsonSafe(row.findings_json, []),
    recommendations: parseJsonSafe(row.recommendations_json, []),
    requiresTests: Boolean(row.requires_tests),
    createdAt: row.created_at,
  };
}

export async function saveRiskAssessment({
  packageId = null,
  packageName = null,
  sourceOrg = null,
  targetOrg = null,
  riskScore,
  riskLevel,
  totalComponents,
  findings = [],
  recommendations = [],
  requiresTests = false,
  createdAt = new Date().toISOString(),
}) {
  const db = getDatabase();
  const assessmentId = `risk-${crypto.randomUUID()}`;
  const blockingCount = findings.filter((f) => f.severity === 'High' || f.severity === 'Critical').length;

  db.prepare(
    `INSERT INTO risk_assessments (
      assessment_id, package_id, package_name,
      source_org_id, source_org_name, target_org_id, target_org_name, target_env_type,
      risk_score, risk_level, total_components, finding_count, blocking_count,
      findings_json, recommendations_json, requires_tests, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    assessmentId,
    packageId,
    packageName,
    sourceOrg?.id || null,
    sourceOrg?.name || null,
    targetOrg?.id || null,
    targetOrg?.name || null,
    targetOrg?.environmentType || null,
    riskScore,
    riskLevel,
    totalComponents,
    findings.length,
    blockingCount,
    JSON.stringify(findings),
    JSON.stringify(recommendations),
    requiresTests ? 1 : 0,
    createdAt
  );

  return getRiskAssessmentById(assessmentId);
}

export async function getRiskAssessmentById(assessmentId) {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM risk_assessments WHERE assessment_id = ?')
    .get(assessmentId);
  return row ? mapAssessmentRow(row) : null;
}

export async function listRiskAssessments({ packageId = null, limit = 20 } = {}) {
  const db = getDatabase();
  const cap = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const rows = packageId
    ? db
        .prepare(
          'SELECT * FROM risk_assessments WHERE package_id = ? ORDER BY created_at DESC LIMIT ?'
        )
        .all(packageId, cap)
    : db
        .prepare('SELECT * FROM risk_assessments ORDER BY created_at DESC LIMIT ?')
        .all(cap);

  return rows.map(mapAssessmentRow);
}
