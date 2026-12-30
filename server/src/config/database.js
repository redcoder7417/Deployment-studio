import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import env from './env.js';

let cachedDb = null;
let cachedDbPath = null;

function resolveDbPath() {
  // If tests override env.dataFilePath, co-locate the SQLite DB in that temp folder unless env.dbFilePath was explicitly overridden separately
  const defaultOrgsPath = path.resolve(path.dirname(env.dbFilePath), 'organizations.json');
  if (path.resolve(env.dataFilePath) !== defaultOrgsPath && env.dbFilePath === path.join(path.dirname(defaultOrgsPath), 'deploy-studio.db')) {
    return path.join(path.dirname(env.dataFilePath), 'deploy-studio.db');
  }
  return env.dbFilePath;
}

function initializeSchema(db) {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS metadata_type_discovery (
      organization_id TEXT PRIMARY KEY,
      retrieved_at TEXT NOT NULL,
      types_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS metadata_inventory (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      metadata_type TEXT NOT NULL,
      full_name TEXT NOT NULL,
      logical_name TEXT NOT NULL,
      name TEXT NOT NULL,
      source TEXT NOT NULL,
      tooling_id TEXT,
      salesforce_id TEXT,
      namespace_prefix TEXT,
      api_version REAL,
      last_modified_date TEXT,
      last_modified_by TEXT,
      created_date TEXT,
      created_by TEXT,
      manageable_state TEXT,
      table_enum_or_id TEXT,
      file_name TEXT,
      status TEXT,
      inventory_state TEXT NOT NULL DEFAULT 'Active',
      has_xml INTEGER NOT NULL DEFAULT 0,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_inv_org_type_state
      ON metadata_inventory (organization_id, metadata_type, inventory_state);

    CREATE INDEX IF NOT EXISTS idx_inv_org_type_logical
      ON metadata_inventory (organization_id, metadata_type, logical_name);

    CREATE INDEX IF NOT EXISTS idx_inv_org_fullname
      ON metadata_inventory (organization_id, full_name);

    CREATE TABLE IF NOT EXISTS metadata_xml_cache (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      metadata_type TEXT NOT NULL,
      full_name TEXT NOT NULL,
      primary_file_name TEXT,
      xml_content TEXT,
      meta_xml_content TEXT,
      xml_sha256 TEXT,
      files_json TEXT,
      retrieved_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_xml_org_type
      ON metadata_xml_cache (organization_id, metadata_type);

    CREATE TABLE IF NOT EXISTS metadata_sync_history (
      sync_id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      metadata_type TEXT NOT NULL,
      sync_mode TEXT NOT NULL,
      source TEXT,
      status TEXT NOT NULL,
      total_active INTEGER NOT NULL DEFAULT 0,
      added_count INTEGER NOT NULL DEFAULT 0,
      updated_count INTEGER NOT NULL DEFAULT 0,
      deleted_count INTEGER NOT NULL DEFAULT 0,
      unchanged_count INTEGER NOT NULL DEFAULT 0,
      warnings_json TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_sync_org_started
      ON metadata_sync_history (organization_id, started_at DESC);

    CREATE TABLE IF NOT EXISTS org_comparisons (
      comparison_id TEXT PRIMARY KEY,
      source_org_id TEXT NOT NULL,
      source_org_name TEXT NOT NULL,
      source_org_alias TEXT NOT NULL,
      target_org_id TEXT NOT NULL,
      target_org_name TEXT NOT NULL,
      target_org_alias TEXT NOT NULL,
      metadata_types_json TEXT NOT NULL,
      comparison_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      total_compared INTEGER NOT NULL DEFAULT 0,
      added_count INTEGER NOT NULL DEFAULT 0,
      modified_count INTEGER NOT NULL DEFAULT 0,
      deleted_count INTEGER NOT NULL DEFAULT 0,
      unchanged_count INTEGER NOT NULL DEFAULT 0,
      unsupported_types_json TEXT,
      warnings_json TEXT,
      error_message TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_cmp_started
      ON org_comparisons (started_at DESC);

    CREATE TABLE IF NOT EXISTS org_comparison_items (
      id TEXT PRIMARY KEY,
      comparison_id TEXT NOT NULL,
      metadata_type TEXT NOT NULL,
      full_name TEXT NOT NULL,
      logical_name TEXT NOT NULL,
      change_type TEXT NOT NULL,
      comparison_basis TEXT NOT NULL,
      source_exists INTEGER NOT NULL DEFAULT 0,
      target_exists INTEGER NOT NULL DEFAULT 0,
      source_json TEXT,
      target_json TEXT,
      diff_reasons_json TEXT,
      change_summary TEXT,
      FOREIGN KEY (comparison_id) REFERENCES org_comparisons(comparison_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_cmp_items_lookup
      ON org_comparison_items (comparison_id, change_type, metadata_type);

    CREATE TABLE IF NOT EXISTS deployment_packages (
      package_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      source_org_id TEXT,
      target_org_id TEXT,
      current_version INTEGER NOT NULL DEFAULT 1,
      api_version TEXT NOT NULL,
      component_count INTEGER NOT NULL DEFAULT 0,
      validation_status TEXT NOT NULL DEFAULT 'Valid',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pkg_updated
      ON deployment_packages (updated_at DESC);

    CREATE TABLE IF NOT EXISTS deployment_package_versions (
      id TEXT PRIMARY KEY,
      package_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      api_version TEXT NOT NULL,
      components_json TEXT NOT NULL,
      package_xml TEXT NOT NULL,
      types_summary_json TEXT NOT NULL,
      change_note TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (package_id) REFERENCES deployment_packages(package_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pkg_versions_lookup
      ON deployment_package_versions (package_id, version_number DESC);

    CREATE TABLE IF NOT EXISTS dependency_analyses (
      analysis_id TEXT PRIMARY KEY,
      package_id TEXT,
      package_name TEXT,
      source_org_id TEXT NOT NULL,
      source_org_name TEXT NOT NULL,
      target_org_id TEXT,
      target_org_name TEXT,
      status TEXT NOT NULL,
      root_count INTEGER NOT NULL DEFAULT 0,
      total_edges INTEGER NOT NULL DEFAULT 0,
      verified_count INTEGER NOT NULL DEFAULT 0,
      inferred_count INTEGER NOT NULL DEFAULT 0,
      unknown_count INTEGER NOT NULL DEFAULT 0,
      missing_from_package_count INTEGER NOT NULL DEFAULT 0,
      missing_from_target_count INTEGER NOT NULL DEFAULT 0,
      root_components_json TEXT NOT NULL,
      warnings_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_dep_analyses_created
      ON dependency_analyses (created_at DESC);

    CREATE TABLE IF NOT EXISTS dependency_edges (
      id TEXT PRIMARY KEY,
      analysis_id TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_name TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_name TEXT NOT NULL,
      confidence TEXT NOT NULL,
      detection_method TEXT NOT NULL,
      evidence TEXT,
      in_package INTEGER NOT NULL DEFAULT 0,
      exists_in_source_org INTEGER,
      exists_in_target_org INTEGER,
      missing_status TEXT NOT NULL,
      FOREIGN KEY (analysis_id) REFERENCES dependency_analyses(analysis_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_dep_edges_analysis
      ON dependency_edges (analysis_id, confidence, missing_status);

    CREATE TABLE IF NOT EXISTS risk_assessments (
      assessment_id TEXT PRIMARY KEY,
      package_id TEXT,
      package_name TEXT,
      source_org_id TEXT,
      source_org_name TEXT,
      target_org_id TEXT,
      target_org_name TEXT,
      target_env_type TEXT,
      risk_score INTEGER NOT NULL DEFAULT 0,
      risk_level TEXT NOT NULL,
      total_components INTEGER NOT NULL DEFAULT 0,
      finding_count INTEGER NOT NULL DEFAULT 0,
      blocking_count INTEGER NOT NULL DEFAULT 0,
      findings_json TEXT NOT NULL,
      recommendations_json TEXT,
      requires_tests INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_risk_created
      ON risk_assessments (created_at DESC);

    CREATE TABLE IF NOT EXISTS deployment_jobs (
      job_id TEXT PRIMARY KEY,
      sf_async_id TEXT,
      package_id TEXT,
      package_name TEXT,
      deployment_name TEXT NOT NULL,
      source_org_id TEXT NOT NULL,
      source_org_name TEXT NOT NULL,
      target_org_id TEXT NOT NULL,
      target_org_name TEXT NOT NULL,
      target_env_type TEXT,
      operation_type TEXT NOT NULL,
      check_only INTEGER NOT NULL DEFAULT 1,
      test_level TEXT NOT NULL DEFAULT 'NoTestRun',
      run_tests_json TEXT,
      rollback_on_error INTEGER NOT NULL DEFAULT 1,
      ignore_warnings INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      validation_status TEXT NOT NULL,
      deployment_status TEXT NOT NULL,
      current_stage TEXT,
      component_count INTEGER NOT NULL DEFAULT 0,
      components_deployed INTEGER NOT NULL DEFAULT 0,
      components_errors INTEGER NOT NULL DEFAULT 0,
      tests_total INTEGER NOT NULL DEFAULT 0,
      tests_completed INTEGER NOT NULL DEFAULT 0,
      tests_failed INTEGER NOT NULL DEFAULT 0,
      error_message TEXT,
      details_json TEXT,
      components_json TEXT,
      initiated_by TEXT,
      started_at TEXT NOT NULL,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_deploy_jobs_created
      ON deployment_jobs (created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_deploy_jobs_status
      ON deployment_jobs (status, operation_type, target_org_id);

    CREATE TABLE IF NOT EXISTS deployment_events (
      id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT 'info',
      message TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES deployment_jobs(job_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_deploy_events_job
      ON deployment_events (job_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS workspace_settings (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_usage_logs (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      model TEXT NOT NULL,
      feature TEXT NOT NULL,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      success INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ai_usage_created
      ON ai_usage_logs (created_at DESC);

    CREATE TABLE IF NOT EXISTS deployment_backups (
      job_id TEXT PRIMARY KEY,
      target_org_id TEXT NOT NULL,
      api_version TEXT NOT NULL,
      backup_zip_base64 TEXT NOT NULL,
      existing_components_json TEXT NOT NULL,
      missing_on_target_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (job_id) REFERENCES deployment_jobs(job_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS security_credentials (
      id TEXT PRIMARY KEY,
      password_salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_failed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_recovery_codes (
      id TEXT PRIMARY KEY,
      code_salt TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_audit_log (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      outcome TEXT NOT NULL,
      actor TEXT NOT NULL,
      details_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sec_audit_created
      ON security_audit_log (created_at DESC);

    CREATE TABLE IF NOT EXISTS deployment_archives (
      archive_id TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      archive_path TEXT NOT NULL,
      archive_dir TEXT NOT NULL,
      manifest_sha256 TEXT NOT NULL,
      job_count INTEGER NOT NULL DEFAULT 0,
      backup_count INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_archives_created
      ON deployment_archives (created_at DESC);
  `);

  // Ensure new created_date / created_by columns exist on pre-existing databases
  const invCols = db.prepare('PRAGMA table_info(metadata_inventory)').all();
  const invColNames = new Set(invCols.map((c) => c.name));
  if (!invColNames.has('created_date')) {
    db.exec('ALTER TABLE metadata_inventory ADD COLUMN created_date TEXT');
  }
  if (!invColNames.has('created_by')) {
    db.exec('ALTER TABLE metadata_inventory ADD COLUMN created_by TEXT');
  }

  // Ensure api_version, package_hash, quick-deploy, and rollback columns exist on pre-existing deployment_jobs databases
  const jobCols = db.prepare('PRAGMA table_info(deployment_jobs)').all();
  const jobColNames = new Set(jobCols.map((c) => c.name));
  if (!jobColNames.has('api_version')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN api_version TEXT');
  }
  if (!jobColNames.has('package_hash')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN package_hash TEXT');
  }
  if (!jobColNames.has('source_validation_job_id')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN source_validation_job_id TEXT');
  }
  if (!jobColNames.has('quick_deploy_used_at')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN quick_deploy_used_at TEXT');
  }
  if (!jobColNames.has('rollback_of_job_id')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN rollback_of_job_id TEXT');
  }
  if (!jobColNames.has('risk_assessment_id')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN risk_assessment_id TEXT');
  }
  if (!jobColNames.has('risk_level')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN risk_level TEXT');
  }
  if (!jobColNames.has('risk_override_reason')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN risk_override_reason TEXT');
  }
  if (!jobColNames.has('confirmed_org_name')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN confirmed_org_name TEXT');
  }
  if (!jobColNames.has('content_hash')) {
    db.exec('ALTER TABLE deployment_jobs ADD COLUMN content_hash TEXT');
  }
}

export function getDatabase() {
  const targetPath = resolveDbPath();

  if (cachedDb && cachedDbPath === targetPath) {
    return cachedDb;
  }

  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // Ignore close error
    }
    cachedDb = null;
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  initializeSchema(db);

  cachedDb = db;
  cachedDbPath = targetPath;
  return db;
}

export function closeDatabase() {
  if (cachedDb) {
    try {
      cachedDb.close();
    } catch {
      // Ignore close error
    }
    cachedDb = null;
    cachedDbPath = null;
  }
}
