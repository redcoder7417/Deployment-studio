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

export function computePackageContentHash({
  components = [],
  apiVersion = '',
  zipFileBase64 = null,
} = {}) {
  const normalized = Array.isArray(components)
    ? components
        .filter((c) => c?.metadataType && c?.fullName)
        .map((c) => ({
          metadataType: String(c.metadataType).trim(),
          fullName: String(c.fullName).trim(),
        }))
        .sort((a, b) =>
          a.metadataType === b.metadataType
            ? a.fullName.localeCompare(b.fullName)
            : a.metadataType.localeCompare(b.metadataType)
        )
    : [];

  if (normalized.length > 0) {
    const payload = JSON.stringify({
      apiVersion: String(apiVersion || '').trim(),
      components: normalized,
    });
    return crypto.createHash('sha256').update(payload).digest('hex');
  }

  if (zipFileBase64) {
    return `zip:${crypto
      .createHash('sha256')
      .update(String(zipFileBase64))
      .digest('hex')}`;
  }

  return null;
}

function mapEventRow(row) {
  return {
    id: row.id,
    jobId: row.job_id,
    stage: row.stage,
    level: row.level,
    message: row.message,
    createdAt: row.created_at,
  };
}

function mapJobRow(row, events = undefined) {
  const details = parseJsonSafe(row.details_json, {});
  const components = parseJsonSafe(row.components_json, []);
  const runTests = parseJsonSafe(row.run_tests_json, []);

  return {
    jobId: row.job_id,
    sfAsyncId: row.sf_async_id || null,
    packageId: row.package_id || null,
    packageName: row.package_name || null,
    deploymentName: row.deployment_name,
    sourceOrg: {
      id: row.source_org_id,
      name: row.source_org_name,
    },
    targetOrg: {
      id: row.target_org_id,
      name: row.target_org_name,
      environmentType: row.target_env_type || null,
    },
    operationType: row.operation_type,
    checkOnly: Boolean(row.check_only),
    apiVersion: row.api_version || null,
    packageHash: row.package_hash || null,
    testLevel: row.test_level,
    runTests,
    rollbackOnError: Boolean(row.rollback_on_error),
    ignoreWarnings: Boolean(row.ignore_warnings),
    status: row.status,
    validationStatus: row.validation_status,
    deploymentStatus: row.deployment_status,
    currentStage: row.current_stage || null,
    componentCount: row.component_count,
    componentsDeployed: row.components_deployed,
    componentsErrors: row.components_errors,
    testsTotal: row.tests_total,
    testsCompleted: row.tests_completed,
    testsFailed: row.tests_failed,
    errorMessage: row.error_message || null,
    details,
    components,
    initiatedBy: row.initiated_by || 'Deploy Studio User',
    startedAt: row.started_at,
    completedAt: row.completed_at || null,
    createdAt: row.created_at,
    ...(events !== undefined ? { events } : {}),
  };
}

export async function createDeploymentJob({
  packageId = null,
  packageName = null,
  deploymentName,
  sourceOrg,
  targetOrg,
  operationType,
  checkOnly,
  apiVersion = null,
  packageHash = null,
  testLevel = 'NoTestRun',
  runTests = [],
  rollbackOnError = true,
  ignoreWarnings = false,
  components = [],
  initiatedBy = 'Deploy Studio User',
}) {
  const db = getDatabase();
  const jobId = `job-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  const effectiveHash =
    packageHash ||
    computePackageContentHash({ components, apiVersion });

  const initialValidationStatus = checkOnly ? 'Pending' : 'Not Run';
  const initialDeploymentStatus = checkOnly ? 'Validation Only' : 'Pending';

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO deployment_jobs (
        job_id, sf_async_id, package_id, package_name, deployment_name,
        source_org_id, source_org_name, target_org_id, target_org_name, target_env_type,
        operation_type, check_only, api_version, package_hash, test_level, run_tests_json, rollback_on_error, ignore_warnings,
        status, validation_status, deployment_status, current_stage,
        component_count, components_deployed, components_errors,
        tests_total, tests_completed, tests_failed,
        error_message, details_json, components_json, initiated_by,
        started_at, completed_at, created_at
      ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Queued', ?, ?, 'Queued', ?, 0, 0, 0, 0, 0, NULL, ?, ?, ?, ?, NULL, ?)`
    ).run(
      jobId,
      packageId,
      packageName,
      deploymentName,
      sourceOrg.id,
      sourceOrg.name,
      targetOrg.id,
      targetOrg.name,
      targetOrg.environmentType || null,
      operationType,
      checkOnly ? 1 : 0,
      apiVersion,
      effectiveHash,
      testLevel,
      JSON.stringify(runTests),
      rollbackOnError ? 1 : 0,
      ignoreWarnings ? 1 : 0,
      initialValidationStatus,
      initialDeploymentStatus,
      components.length,
      JSON.stringify({ componentSuccesses: [], componentFailures: [], testFailures: [], codeCoverageWarnings: [] }),
      JSON.stringify(components),
      initiatedBy,
      now,
      now
    );

    db.prepare(
      `INSERT INTO deployment_events (id, job_id, stage, level, message, created_at)
       VALUES (?, ?, 'Queued', 'info', ?, ?)`
    ).run(
      `evt-${crypto.randomUUID()}`,
      jobId,
      `${checkOnly ? 'Check-only validation' : 'Deployment'} queued for ${targetOrg.name} (${components.length} components).`,
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return getDeploymentJobById(jobId);
}

export async function appendDeploymentEvent(jobId, stage, message, level = 'info') {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO deployment_events (id, job_id, stage, level, message, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`evt-${crypto.randomUUID()}`, jobId, stage, level, message, now);
}

export async function updateDeploymentJob(jobId, patch = {}) {
  const db = getDatabase();
  const existing = db
    .prepare('SELECT * FROM deployment_jobs WHERE job_id = ?')
    .get(jobId);
  if (!existing) return null;

  const sfAsyncId = patch.sfAsyncId !== undefined ? patch.sfAsyncId : existing.sf_async_id;
  const status = patch.status !== undefined ? patch.status : existing.status;
  const validationStatus =
    patch.validationStatus !== undefined ? patch.validationStatus : existing.validation_status;
  const deploymentStatus =
    patch.deploymentStatus !== undefined ? patch.deploymentStatus : existing.deployment_status;
  const currentStage =
    patch.currentStage !== undefined ? patch.currentStage : existing.current_stage;
  const componentsDeployed =
    patch.componentsDeployed !== undefined
      ? patch.componentsDeployed
      : existing.components_deployed;
  const componentsErrors =
    patch.componentsErrors !== undefined ? patch.componentsErrors : existing.components_errors;
  const testsTotal = patch.testsTotal !== undefined ? patch.testsTotal : existing.tests_total;
  const testsCompleted =
    patch.testsCompleted !== undefined ? patch.testsCompleted : existing.tests_completed;
  const testsFailed = patch.testsFailed !== undefined ? patch.testsFailed : existing.tests_failed;
  const errorMessage =
    patch.errorMessage !== undefined ? patch.errorMessage : existing.error_message;
  const detailsJson =
    patch.details !== undefined ? JSON.stringify(patch.details) : existing.details_json;
  const completedAt =
    patch.completedAt !== undefined ? patch.completedAt : existing.completed_at;

  db.prepare(
    `UPDATE deployment_jobs
     SET sf_async_id = ?, status = ?, validation_status = ?, deployment_status = ?,
         current_stage = ?, components_deployed = ?, components_errors = ?,
         tests_total = ?, tests_completed = ?, tests_failed = ?,
         error_message = ?, details_json = ?, completed_at = ?
     WHERE job_id = ?`
  ).run(
    sfAsyncId,
    status,
    validationStatus,
    deploymentStatus,
    currentStage,
    componentsDeployed,
    componentsErrors,
    testsTotal,
    testsCompleted,
    testsFailed,
    errorMessage,
    detailsJson,
    completedAt,
    jobId
  );

  return getDeploymentJobById(jobId);
}

export async function getDeploymentJobById(jobId) {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM deployment_jobs WHERE job_id = ?')
    .get(jobId);
  if (!row) return null;

  const events = db
    .prepare(
      'SELECT * FROM deployment_events WHERE job_id = ? ORDER BY created_at ASC'
    )
    .all(jobId)
    .map(mapEventRow);

  return mapJobRow(row, events);
}

export async function listDeploymentJobs({
  operationType = null,
  status = null,
  targetOrgId = null,
  search = null,
  limit = 50,
} = {}) {
  const db = getDatabase();
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);

  const clauses = [];
  const params = [];

  if (operationType) {
    clauses.push('operation_type = ?');
    params.push(operationType);
  }
  if (status) {
    clauses.push('status = ?');
    params.push(status);
  }
  if (targetOrgId) {
    clauses.push('target_org_id = ?');
    params.push(targetOrgId);
  }
  if (search) {
    const pattern = `%${String(search).trim()}%`;
    clauses.push(
      '(deployment_name LIKE ? OR sf_async_id LIKE ? OR job_id LIKE ? OR source_org_name LIKE ? OR target_org_name LIKE ?)'
    );
    params.push(pattern, pattern, pattern, pattern, pattern);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT * FROM deployment_jobs ${where} ORDER BY created_at DESC LIMIT ?`
    )
    .all(...params, cap);

  return rows.map((r) => mapJobRow(r));
}

export async function listIncompleteDeploymentJobs() {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM deployment_jobs
       WHERE status IN ('Queued', 'Running', 'Cancelling')
       ORDER BY created_at ASC`
    )
    .all();
  return rows.map((r) => mapJobRow(r));
}

export async function findSucceededValidationForPackage({
  targetOrgId,
  packageHash,
}) {
  if (!targetOrgId || !packageHash) return null;
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT * FROM deployment_jobs
       WHERE target_org_id = ?
         AND check_only = 1
         AND status = 'Succeeded'
       ORDER BY created_at DESC
       LIMIT 100`
    )
    .all(targetOrgId);

  for (const row of rows) {
    const rowHash =
      row.package_hash ||
      computePackageContentHash({
        components: parseJsonSafe(row.components_json, []),
        apiVersion: row.api_version || '',
      });
    if (rowHash && rowHash === packageHash) {
      return mapJobRow(row);
    }
  }
  return null;
}

export async function computeDeploymentAnalytics() {
  const db = getDatabase();
  const rows = db
    .prepare('SELECT * FROM deployment_jobs ORDER BY created_at DESC LIMIT 250')
    .all();

  let totalJobs = rows.length;
  let validationsTotal = 0;
  let validationsPassed = 0;
  let deploymentsTotal = 0;
  let deploymentsSucceeded = 0;
  let failedCount = 0;
  let activeCount = 0;

  const failingComponentsMap = new Map();
  const trendByDate = new Map();
  const orgBreakdownMap = new Map();

  for (const row of rows) {
    const dateKey = String(row.created_at || '').slice(0, 10) || 'Unknown';
    if (!trendByDate.has(dateKey)) {
      trendByDate.set(dateKey, { date: dateKey, succeeded: 0, failed: 0, total: 0 });
    }
    const dayBucket = trendByDate.get(dateKey);
    dayBucket.total += 1;

    if (row.check_only) {
      validationsTotal += 1;
      if (row.status === 'Succeeded') validationsPassed += 1;
    } else {
      deploymentsTotal += 1;
      if (row.status === 'Succeeded') deploymentsSucceeded += 1;
    }

    if (row.status === 'Succeeded') dayBucket.succeeded += 1;
    if (row.status === 'Failed') {
      failedCount += 1;
      dayBucket.failed += 1;
    }
    if (row.status === 'Queued' || row.status === 'Running' || row.status === 'Cancelling') {
      activeCount += 1;
    }

    const orgKey = row.target_org_name || 'Unknown Org';
    if (!orgBreakdownMap.has(orgKey)) {
      orgBreakdownMap.set(orgKey, { targetOrgName: orgKey, total: 0, succeeded: 0, failed: 0 });
    }
    const orgStat = orgBreakdownMap.get(orgKey);
    orgStat.total += 1;
    if (row.status === 'Succeeded') orgStat.succeeded += 1;
    if (row.status === 'Failed') orgStat.failed += 1;

    const details = parseJsonSafe(row.details_json, {});
    for (const fail of details.componentFailures || []) {
      const compName = fail.fullName || fail.fileName || 'Unknown';
      const compType = fail.componentType || 'Metadata';
      const key = `${compType}::${compName}`;
      const existing = failingComponentsMap.get(key) || {
        metadataType: compType,
        fullName: compName,
        failureCount: 0,
        lastError: fail.problem || '',
      };
      existing.failureCount += 1;
      if (fail.problem) existing.lastError = fail.problem;
      failingComponentsMap.set(key, existing);
    }
  }

  return {
    summary: {
      totalJobs,
      validationsTotal,
      validationsPassed,
      deploymentsTotal,
      deploymentsSucceeded,
      failedCount,
      activeCount,
      successRate:
        totalJobs > 0
          ? Math.round(((validationsPassed + deploymentsSucceeded) / totalJobs) * 100)
          : 0,
    },
    trends: Array.from(trendByDate.values()).sort((a, b) => a.date.localeCompare(b.date)),
    frequentlyFailingComponents: Array.from(failingComponentsMap.values())
      .sort((a, b) => b.failureCount - a.failureCount)
      .slice(0, 15),
    targetOrgBreakdown: Array.from(orgBreakdownMap.values()).sort((a, b) => b.total - a.total),
  };
}
