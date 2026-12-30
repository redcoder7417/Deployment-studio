import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { getDatabase } from '../../config/database.js';
import { extractSafeZipArchive } from '../../integrations/salesforce/salesforceXml.service.js';
import { findOrganizationByIdRaw, listOrganizations } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import {
  executeArchiveRestoreDeployment,
} from '../deployments/deployment.service.js';
import { generatePackageXml } from '../packages/packageXml.generator.js';
import { appendSecurityAuditLog } from '../security/security.store.js';
import {
  getDeploymentSecurityStatus,
  verifyDeploymentPassword,
} from '../security/security.service.js';
import {
  getWorkspaceSettingsRaw,
  resolveEffectiveArchiveDirectory,
} from '../settings/settings.store.js';
import { generateDeploymentWorkbookBuffer } from '../tracker/xlsxWorkbook.generator.js';

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function formatArchiveTimestamp(date = new Date()) {
  return [
    date.getFullYear(),
    pad2(date.getMonth() + 1),
    pad2(date.getDate()),
  ].join('-') +
    '_' +
    [pad2(date.getHours()), pad2(date.getMinutes()), pad2(date.getSeconds())].join('-');
}

export function sanitizeFsSegment(raw, maxLen = 40, fallback = 'item') {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/\.\.+/g, '_')
    .replace(/[\s_]+/g, '_')
    .replace(/^[_.\s]+|[_.\s]+$/g, '');
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen).replace(/[_.\s]+$/g, '') || fallback;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function mapArchiveRow(row) {
  return {
    archiveId: row.archive_id,
    fileName: row.file_name,
    archivePath: row.archive_path,
    archiveDir: row.archive_dir,
    manifestSha256: row.manifest_sha256,
    jobCount: Number(row.job_count || 0),
    backupCount: Number(row.backup_count || 0),
    sizeBytes: Number(row.size_bytes || 0),
    existsOnDisk: fs.existsSync(row.archive_path),
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
  };
}

function mapJobForArchive(row, events = []) {
  const details = parseJsonSafe(row.details_json, {});
  const components = parseJsonSafe(row.components_json, []);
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
    testLevel: row.test_level,
    rollbackOnError: Boolean(row.rollback_on_error),
    ignoreWarnings: Boolean(row.ignore_warnings),
    status: row.status,
    validationStatus: row.validation_status,
    deploymentStatus: row.deployment_status,
    currentStage: row.current_stage || null,
    componentCount: Number(row.component_count || 0),
    componentsDeployed: Number(row.components_deployed || 0),
    componentsErrors: Number(row.components_errors || 0),
    testsTotal: Number(row.tests_total || 0),
    testsCompleted: Number(row.tests_completed || 0),
    testsFailed: Number(row.tests_failed || 0),
    errorMessage: row.error_message || null,
    details,
    components,
    events: events.map((e) => ({
      stage: e.stage,
      level: e.level,
      message: e.message,
      createdAt: e.created_at,
    })),
    initiatedBy: row.initiated_by || 'Deploy Studio User',
    startedAt: row.started_at,
    completedAt: row.completed_at || null,
    createdAt: row.created_at,
  };
}

function reserveNonOverwritingArchivePath(archiveDir, baseStem) {
  fs.mkdirSync(archiveDir, { recursive: true });
  let candidateName = `${baseStem}.zip`;
  let candidatePath = path.join(archiveDir, candidateName);
  let suffix = 1;
  while (fs.existsSync(candidatePath)) {
    candidateName = `${baseStem}_${pad2(suffix)}.zip`;
    candidatePath = path.join(archiveDir, candidateName);
    suffix += 1;
  }
  return { fileName: candidateName, fullPath: candidatePath };
}

/**
 * Reopens an archive ZIP from Buffer/disk and cryptographically verifies every
 * entry listed in manifest.json, report.xlsx, and backup.zip archives.
 */
export async function verifyArchiveZipBuffer(archiveBuffer) {
  if (!Buffer.isBuffer(archiveBuffer) || archiveBuffer.byteLength === 0) {
    throw new AppError('Archive file is empty or invalid.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(archiveBuffer);
  } catch {
    throw new AppError('Archive is not a valid ZIP file.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new AppError('Archive is missing manifest.json.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  let manifest;
  let manifestBuf;
  try {
    manifestBuf = await manifestEntry.async('nodebuffer');
    manifest = JSON.parse(manifestBuf.toString('utf8'));
  } catch {
    throw new AppError('Archive manifest.json is corrupted or malformed.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  if (!manifest || !manifest.entries || typeof manifest.entries !== 'object') {
    throw new AppError('Archive manifest.json does not contain file checksums.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  const reportEntry = zip.file('report.xlsx');
  if (!reportEntry) {
    throw new AppError('Archive is missing report.xlsx.', 400, 'ARCHIVE_VERIFICATION_FAILED');
  }

  // Verify every declared file SHA-256 & byte size
  for (const [entryPath, meta] of Object.entries(manifest.entries)) {
    const fileObj = zip.file(entryPath);
    if (!fileObj) {
      throw new AppError(
        `Archive integrity check failed: missing entry "${entryPath}".`,
        400,
        'ARCHIVE_CHECKSUM_MISMATCH'
      );
    }
    const contentBuf = await fileObj.async('nodebuffer');
    const actualSha = sha256Buffer(contentBuf);
    if (
      actualSha !== meta?.sha256 ||
      Number(contentBuf.byteLength) !== Number(meta?.sizeBytes)
    ) {
      throw new AppError(
        `Archive checksum mismatch detected for "${entryPath}". Archive may be corrupted or tampered with.`,
        400,
        'ARCHIVE_CHECKSUM_MISMATCH'
      );
    }

    if (entryPath === 'report.xlsx') {
      try {
        const xlZip = await JSZip.loadAsync(contentBuf);
        if (!xlZip.file('xl/workbook.xml')) {
          throw new Error('Missing xl/workbook.xml');
        }
      } catch {
        throw new AppError(
          'Archive report.xlsx failed OpenXML structural verification.',
          400,
          'ARCHIVE_VERIFICATION_FAILED'
        );
      }
    }

    if (entryPath.endsWith('/backup.zip')) {
      try {
        await extractSafeZipArchive(contentBuf.toString('base64'));
      } catch (err) {
        throw new AppError(
          `Archive nested backup.zip ("${entryPath}") failed integrity verification: ${err.message}`,
          400,
          'ARCHIVE_VERIFICATION_FAILED'
        );
      }
    }
  }

  return {
    zip,
    manifest,
    manifestSha256: sha256Buffer(manifestBuf),
  };
}

export async function listDeploymentArchives() {
  const db = getDatabase();
  const rawSettings = await getWorkspaceSettingsRaw();
  const effectiveArchiveDirectory = resolveEffectiveArchiveDirectory(
    rawSettings.archiveDirectory
  );
  const rows = db
    .prepare('SELECT * FROM deployment_archives ORDER BY created_at DESC')
    .all();
  return {
    archiveDirectory: effectiveArchiveDirectory,
    configuredArchiveDirectory: rawSettings.archiveDirectory || '',
    archives: rows.map(mapArchiveRow),
  };
}

export async function getArchiveDownloadInfo(archiveId) {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM deployment_archives WHERE archive_id = ?')
    .get(archiveId);
  if (!row) {
    throw new AppError(`Archive "${archiveId}" not found.`, 404, 'ARCHIVE_NOT_FOUND');
  }
  if (!fs.existsSync(row.archive_path)) {
    throw new AppError(
      `Archive file no longer exists on disk at "${row.archive_path}".`,
      404,
      'ARCHIVE_FILE_MISSING'
    );
  }
  return mapArchiveRow(row);
}

/**
 * Resets deployment history cleanly after creating and cryptographically verifying
 * a complete archive ZIP outside the install directory.
 */
async function buildAndVerifyArchiveArtifact({
  basePrefix = 'DeployStudio_Archive',
  configuredDirOverride = null,
  verifyArchiveFn = verifyArchiveZipBuffer,
} = {}) {
  const db = getDatabase();
  const rawSettings = await getWorkspaceSettingsRaw();
  const candidateDir =
    configuredDirOverride && String(configuredDirOverride).trim()
      ? String(configuredDirOverride).trim()
      : rawSettings.archiveDirectory;
  const archiveDir = resolveEffectiveArchiveDirectory(candidateDir);
  const stamp = formatArchiveTimestamp(new Date());
  const { fileName, fullPath } = reserveNonOverwritingArchivePath(
    archiveDir,
    `${basePrefix}_${stamp}`
  );
  const tempPath = `${fullPath}.tmp-${crypto.randomUUID()}`;

  const orgs = await listOrganizations();
  const orgById = new Map(orgs.map((o) => [o.id, o]));

  const jobRows = db
    .prepare('SELECT * FROM deployment_jobs ORDER BY created_at ASC')
    .all();
  const eventRows = db
    .prepare('SELECT * FROM deployment_events ORDER BY created_at ASC')
    .all();
  const eventsByJob = new Map();
  for (const ev of eventRows) {
    if (!eventsByJob.has(ev.job_id)) eventsByJob.set(ev.job_id, []);
    eventsByJob.get(ev.job_id).push(ev);
  }
  const jobs = jobRows.map((r) => mapJobForArchive(r, eventsByJob.get(r.job_id) || []));
  const jobById = new Map(jobs.map((j) => [j.jobId, j]));

  const backupRows = db
    .prepare('SELECT * FROM deployment_backups ORDER BY created_at ASC')
    .all();

  const archiveId = `arch-${crypto.randomUUID()}`;
  const createdAt = new Date().toISOString();

  try {
    const zip = new JSZip();
    const manifestEntries = {};
    const manifestBackups = [];

    const addFileWithChecksum = (entryPath, bufOrStr) => {
      const buf = Buffer.isBuffer(bufOrStr)
        ? bufOrStr
        : Buffer.from(String(bufOrStr), 'utf8');
      zip.file(entryPath, buf);
      manifestEntries[entryPath] = {
        sha256: sha256Buffer(buf),
        sizeBytes: buf.byteLength,
      };
    };

    const reportBuffer = await generateDeploymentWorkbookBuffer(jobs);
    addFileWithChecksum('report.xlsx', reportBuffer);

    const usedFolders = new Set();
    for (const bk of backupRows) {
      const job = jobById.get(bk.job_id) || null;
      const datePart = sanitizeFsSegment(
        (job?.startedAt || bk.created_at || createdAt).slice(0, 10),
        10,
        createdAt.slice(0, 10)
      );
      const titlePart = sanitizeFsSegment(
        job?.deploymentName || 'Deployment',
        42,
        'Deployment'
      );
      const orgRecord = orgById.get(bk.target_org_id) || null;
      const targetOrgName = job?.targetOrg?.name || orgRecord?.name || bk.target_org_id;
      const orgPart = sanitizeFsSegment(targetOrgName, 32, 'Org');
      const jobPart = sanitizeFsSegment(bk.job_id, 48, 'job');

      let folderName = `${datePart}_${titlePart}_${orgPart}_${jobPart}`;
      let uniqCounter = 2;
      while (usedFolders.has(folderName.toLowerCase())) {
        folderName = `${datePart}_${titlePart}_${orgPart}_${jobPart}_${uniqCounter}`;
        uniqCounter += 1;
      }
      usedFolders.add(folderName.toLowerCase());

      const existingComponents = parseJsonSafe(bk.existing_components_json, []);
      const missingOnTarget = parseJsonSafe(bk.missing_on_target_json, []);

      let backupZipBuffer;
      if (bk.backup_zip_base64) {
        backupZipBuffer = Buffer.from(bk.backup_zip_base64, 'base64');
      } else {
        const emptyZip = new JSZip();
        const emptyPkgXml = generatePackageXml({
          components: [{ metadataType: 'ApexClass', fullName: '_NoExistingComponents' }],
          apiVersion: bk.api_version,
        }).packageXml.replace(/<types>[\s\S]*?<\/types>\s*/, '');
        emptyZip.file('package.xml', emptyPkgXml);
        backupZipBuffer = await emptyZip.generateAsync({ type: 'nodebuffer' });
      }
      addFileWithChecksum(`${folderName}/backup.zip`, backupZipBuffer);

      const manifestComponents =
        existingComponents.length > 0
          ? existingComponents
          : job?.components?.length > 0
            ? job.components
            : [];
      const packageXmlText =
        manifestComponents.length > 0
          ? generatePackageXml({
              components: manifestComponents,
              apiVersion: bk.api_version,
            }).packageXml
          : `<?xml version="1.0" encoding="UTF-8"?>\n<Package xmlns="http://soap.sforce.com/2006/04/metadata">\n    <version>${bk.api_version}</version>\n</Package>\n`;
      addFileWithChecksum(`${folderName}/package.xml`, packageXmlText);

      const createdFromSuccesses = (job?.details?.componentSuccesses || [])
        .filter((c) => c?.created && c?.componentType && c?.fullName)
        .map((c) => ({ metadataType: c.componentType, fullName: c.fullName }));
      const existingKeySet = new Set(
        existingComponents.map((c) => `${c.metadataType}::${c.fullName}`)
      );
      const createdMap = new Map();
      for (const c of createdFromSuccesses) {
        createdMap.set(`${c.metadataType}::${c.fullName}`, c);
      }
      for (const c of missingOnTarget) {
        const key = `${c.metadataType}::${c.fullName}`;
        if (!existingKeySet.has(key) && !createdMap.has(key)) {
          createdMap.set(key, c);
        }
      }

      const detailsObj = {
        jobId: bk.job_id,
        title: job?.deploymentName || bk.job_id,
        packageId: job?.packageId || null,
        packageName: job?.packageName || null,
        operationType: job?.operationType || 'deployment',
        sfAsyncId: job?.sfAsyncId || null,
        apiVersion: bk.api_version,
        sourceOrg: job?.sourceOrg || null,
        targetOrg: {
          id: bk.target_org_id,
          name: targetOrgName,
          environmentType: job?.targetOrg?.environmentType || orgRecord?.environmentType || null,
          salesforceOrgId: orgRecord?.organizationId || null,
        },
        existingComponents,
        missingOnTarget,
        createdComponentsNeedingDestructiveChange: Array.from(createdMap.values()),
        hasRestorableBackup: existingComponents.length > 0 && Boolean(bk.backup_zip_base64),
        startedAt: job?.startedAt || bk.created_at,
        completedAt: job?.completedAt || null,
      };
      addFileWithChecksum(
        `${folderName}/details.json`,
        JSON.stringify(detailsObj, null, 2)
      );

      manifestBackups.push({
        folder: folderName,
        jobId: bk.job_id,
        title: detailsObj.title,
        packageId: detailsObj.packageId,
        packageName: detailsObj.packageName,
        date: datePart,
        targetOrg: detailsObj.targetOrg,
        apiVersion: bk.api_version,
        existingComponentCount: existingComponents.length,
        missingOnTargetCount: missingOnTarget.length,
        hasRestorableBackup: detailsObj.hasRestorableBackup,
      });
    }

    const manifestObj = {
      schemaVersion: 1,
      archiveId,
      fileName,
      createdAt,
      jobCount: jobs.length,
      backupCount: backupRows.length,
      backups: manifestBackups,
      entries: manifestEntries,
    };
    zip.file('manifest.json', JSON.stringify(manifestObj, null, 2));

    const zipBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
    });

    fs.writeFileSync(tempPath, zipBuffer, { flag: 'wx' });
    fs.renameSync(tempPath, fullPath);

    const reopenedBuffer = fs.readFileSync(fullPath);
    const verified = await verifyArchiveFn(reopenedBuffer);
    const verifiedAt = new Date().toISOString();

    return {
      archiveId,
      fileName,
      fullPath,
      archiveDir,
      verified,
      verifiedAt,
      createdAt,
      sizeBytes: reopenedBuffer.byteLength,
      jobsCount: jobs.length,
      backupsCount: backupRows.length,
    };
  } catch (err) {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
    } catch {
      // Ignore cleanup error
    }
    try {
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

export async function prepareBackupArchiveBeforeReset(
  body = {},
  { verifyArchiveFn = verifyArchiveZipBuffer } = {}
) {
  const actor = body.actor || 'Deploy Studio User';
  const db = getDatabase();
  const artifact = await buildAndVerifyArchiveArtifact({
    basePrefix: 'DeployStudio_Backup',
    configuredDirOverride: body.archiveDir || null,
    verifyArchiveFn,
  });

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO deployment_archives (
        archive_id, file_name, archive_path, archive_dir, manifest_sha256,
        job_count, backup_count, size_bytes, verified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      artifact.archiveId,
      artifact.fileName,
      artifact.fullPath,
      artifact.archiveDir,
      artifact.verified.manifestSha256,
      artifact.jobsCount,
      artifact.backupsCount,
      artifact.sizeBytes,
      artifact.verifiedAt,
      artifact.createdAt
    );

    db.prepare(
      `INSERT INTO security_audit_log (id, event_type, outcome, actor, details_json, created_at)
       VALUES (?, 'BACKUP_EXPORTED', 'Success', ?, ?, ?)`
    ).run(
      `aud-${crypto.randomUUID()}`,
      actor,
      JSON.stringify({
        archiveId: artifact.archiveId,
        fileName: artifact.fileName,
        jobCount: artifact.jobsCount,
        backupCount: artifact.backupsCount,
      }),
      artifact.verifiedAt
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return {
    archive: mapArchiveRow(
      db
        .prepare('SELECT * FROM deployment_archives WHERE archive_id = ?')
        .get(artifact.archiveId)
    ),
  };
}

/**
 * Reset History (Items 10-14):
 * 1. Verify password & typed "RESET HISTORY" (require setup first if none exists).
 * 2. Block while any job is Running, Cancelling, or Unknown.
 * 3. Create verified DeployStudio_Archive_<stamp>.zip outside install folder.
 * 4. Reopen and verify ZIP & SHA-256 checksums before deleting anything.
 * 5. Atomically delete history, events, backup records, password, and recovery codes.
 */
export async function resetDeploymentHistory(
  body = {},
  { verifyArchiveFn = verifyArchiveZipBuffer } = {}
) {
  const secStatus = getDeploymentSecurityStatus();
  if (!secStatus.hasPassword) {
    throw new AppError(
      'Set a deployment password before resetting deployment history.',
      400,
      'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
  }

  const actor = body.actor || 'Deploy Studio User';
  verifyDeploymentPassword(body.password, { actor });

  if (String(body.confirmText || '').trim() !== 'RESET HISTORY') {
    throw new AppError(
      'Typed confirmation failed. Enter "RESET HISTORY" exactly to proceed.',
      400,
      'RESET_CONFIRMATION_REQUIRED'
    );
  }

  const db = getDatabase();
  const blockingRow = db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM deployment_jobs WHERE status IN ('Running', 'Cancelling', 'Unknown')"
    )
    .get();
  if (Number(blockingRow?.cnt || 0) > 0) {
    throw new AppError(
      'Cannot reset deployment history while jobs are Running, Cancelling, or Unknown.',
      409,
      'ACTIVE_JOBS_BLOCK_RESET'
    );
  }

  try {
    const artifact = await buildAndVerifyArchiveArtifact({
      basePrefix: 'DeployStudio_Archive',
      configuredDirOverride: body.archiveDir || null,
      verifyArchiveFn,
    });

    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO deployment_archives (
          archive_id, file_name, archive_path, archive_dir, manifest_sha256,
          job_count, backup_count, size_bytes, verified_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        artifact.archiveId,
        artifact.fileName,
        artifact.fullPath,
        artifact.archiveDir,
        artifact.verified.manifestSha256,
        artifact.jobsCount,
        artifact.backupsCount,
        artifact.sizeBytes,
        artifact.verifiedAt,
        artifact.createdAt
      );

      db.prepare('DELETE FROM deployment_events').run();
      db.prepare('DELETE FROM deployment_backups').run();
      db.prepare('DELETE FROM deployment_jobs').run();
      db.prepare('DELETE FROM security_recovery_codes').run();
      db.prepare('DELETE FROM security_credentials').run();

      db.prepare(
        `INSERT INTO security_audit_log (id, event_type, outcome, actor, details_json, created_at)
         VALUES (?, 'HISTORY_RESET', 'Success', ?, ?, ?)`
      ).run(
        `aud-${crypto.randomUUID()}`,
        actor,
        JSON.stringify({
          archiveId: artifact.archiveId,
          fileName: artifact.fileName,
          deletedJobs: artifact.jobsCount,
          deletedBackups: artifact.backupsCount,
        }),
        artifact.verifiedAt
      );

      db.exec('COMMIT');
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }

    return {
      archive: mapArchiveRow(
        db
          .prepare('SELECT * FROM deployment_archives WHERE archive_id = ?')
          .get(artifact.archiveId)
      ),
      deletedJobs: artifact.jobsCount,
      deletedBackups: artifact.backupsCount,
      passwordCleared: true,
    };
  } catch (err) {
    appendSecurityAuditLog({
      eventType: 'HISTORY_RESET',
      outcome: 'Failure',
      actor,
      details: {
        error: err.message || 'Archive verification failed',
      },
    });
    throw err;
  }
}

async function loadAndVerifyArchiveBuffer({ archiveId = null, archiveBase64 = null } = {}) {
  if (archiveBase64) {
    let buf;
    try {
      buf = Buffer.from(archiveBase64, 'base64');
    } catch {
      throw new AppError('Invalid base64 archive payload.', 400, 'ARCHIVE_VERIFICATION_FAILED');
    }
    const verified = await verifyArchiveZipBuffer(buf);
    return { archiveMeta: null, ...verified };
  }

  if (!archiveId) {
    throw new AppError('archiveId or archiveBase64 is required.', 400, 'VALIDATION_ERROR');
  }
  const meta = await getArchiveDownloadInfo(archiveId);
  const buf = fs.readFileSync(meta.archivePath);
  const verified = await verifyArchiveZipBuffer(buf);
  return { archiveMeta: meta, ...verified };
}

function checkTargetOrgMatch(detailsTargetOrg, currentOrg) {
  if (!currentOrg) {
    return {
      matched: false,
      reason: `Original target organization "${detailsTargetOrg?.name || detailsTargetOrg?.id}" is no longer connected.`,
    };
  }
  if (detailsTargetOrg?.id && currentOrg.id !== detailsTargetOrg.id) {
    if (
      !detailsTargetOrg.salesforceOrgId ||
      !currentOrg.organizationId ||
      currentOrg.organizationId !== detailsTargetOrg.salesforceOrgId
    ) {
      return {
        matched: false,
        reason: `Target organization mismatch: backup belongs to "${detailsTargetOrg.name}" (${detailsTargetOrg.id}), not "${currentOrg.name}" (${currentOrg.id}).`,
      };
    }
  }
  if (
    detailsTargetOrg?.salesforceOrgId &&
    currentOrg.organizationId &&
    currentOrg.organizationId !== detailsTargetOrg.salesforceOrgId
  ) {
    return {
      matched: false,
      reason: `Salesforce Organization ID mismatch (${currentOrg.organizationId} !== ${detailsTargetOrg.salesforceOrgId}).`,
    };
  }
  return { matched: true, reason: null };
}

export async function inspectArchiveForRestore({ archiveId = null, archiveBase64 = null } = {}) {
  const { archiveMeta, zip, manifest, manifestSha256 } =
    await loadAndVerifyArchiveBuffer({ archiveId, archiveBase64 });

  const orgs = await listOrganizations();
  const orgById = new Map(orgs.map((o) => [o.id, o]));
  const orgBySfId = new Map(
    orgs.filter((o) => o.organizationId).map((o) => [o.organizationId, o])
  );

  const backups = [];
  for (const summary of manifest.backups || []) {
    const detailsEntry = zip.file(`${summary.folder}/details.json`);
    if (!detailsEntry) {
      throw new AppError(
        `Archive backup folder "${summary.folder}" is missing details.json.`,
        400,
        'ARCHIVE_VERIFICATION_FAILED'
      );
    }
    const details = JSON.parse(await detailsEntry.async('string'));
    const matchedOrg =
      orgById.get(details.targetOrg?.id) ||
      (details.targetOrg?.salesforceOrgId
        ? orgBySfId.get(details.targetOrg.salesforceOrgId)
        : null) ||
      null;
    const matchCheck = checkTargetOrgMatch(details.targetOrg, matchedOrg);

    backups.push({
      folder: summary.folder,
      jobId: details.jobId,
      title: details.title,
      packageName: details.packageName || null,
      date: summary.date,
      apiVersion: details.apiVersion,
      targetOrg: details.targetOrg,
      matchedConnectedOrg: matchedOrg
        ? {
            id: matchedOrg.id,
            name: matchedOrg.name,
            alias: matchedOrg.alias,
            environmentType: matchedOrg.environmentType,
          }
        : null,
      targetOrgMatched: matchCheck.matched,
      targetOrgMismatchReason: matchCheck.reason,
      restorableComponents: details.existingComponents || [],
      createdComponentsNeedingDestructiveChange:
        details.createdComponentsNeedingDestructiveChange || [],
      hasRestorableBackup: Boolean(details.hasRestorableBackup),
      startedAt: details.startedAt,
      completedAt: details.completedAt,
    });
  }

  return {
    verified: true,
    archive: archiveMeta,
    manifestSha256,
    fileName: manifest.fileName,
    createdAt: manifest.createdAt,
    jobCount: manifest.jobCount,
    backupCount: manifest.backupCount,
    backups,
  };
}

export async function restoreBackupFromArchive(body = {}, deps = {}) {
  const actor = body.actor || body.initiatedBy || 'Deploy Studio User';
  const { archiveMeta, zip, manifest } = await loadAndVerifyArchiveBuffer({
    archiveId: body.archiveId || null,
    archiveBase64: body.archiveBase64 || null,
  });

  const targetJobId = body.jobId;
  if (!targetJobId) {
    throw new AppError('jobId of the backup to restore is required.', 400, 'VALIDATION_ERROR');
  }

  const backupSummary = (manifest.backups || []).find((b) => b.jobId === targetJobId);
  if (!backupSummary) {
    throw new AppError(
      `Backup for job "${targetJobId}" was not found in this archive.`,
      404,
      'BACKUP_NOT_FOUND'
    );
  }

  const detailsEntry = zip.file(`${backupSummary.folder}/details.json`);
  const zipEntry = zip.file(`${backupSummary.folder}/backup.zip`);
  if (!detailsEntry || !zipEntry) {
    throw new AppError(
      `Backup folder "${backupSummary.folder}" is incomplete.`,
      400,
      'ARCHIVE_VERIFICATION_FAILED'
    );
  }

  const details = JSON.parse(await detailsEntry.async('string'));
  const targetOrgId = body.targetOrgId || details.targetOrg?.id;
  if (!targetOrgId) {
    throw new AppError('Target organization ID is required.', 400, 'VALIDATION_ERROR');
  }

  const targetOrg = await findOrganizationByIdRaw(targetOrgId);
  const matchCheck = checkTargetOrgMatch(details.targetOrg, targetOrg);
  if (!matchCheck.matched) {
    appendSecurityAuditLog({
      eventType: 'ARCHIVE_RESTORE',
      outcome: 'Blocked',
      actor,
      details: {
        archiveId: archiveMeta?.archiveId || null,
        jobId: targetJobId,
        targetOrgId,
        reason: matchCheck.reason,
      },
    });
    throw new AppError(matchCheck.reason, 400, 'ARCHIVE_TARGET_ORG_MISMATCH');
  }

  const restorableComponents = details.existingComponents || [];
  const createdNeedingDestructive =
    details.createdComponentsNeedingDestructiveChange || [];

  if (restorableComponents.length === 0 || !details.hasRestorableBackup) {
    appendSecurityAuditLog({
      eventType: 'ARCHIVE_RESTORE',
      outcome: 'Success',
      actor,
      details: {
        archiveId: archiveMeta?.archiveId || null,
        jobId: targetJobId,
        title: details.title,
        targetOrgName: targetOrg.name,
        restoredCount: 0,
      },
    });
    return {
      rollbackJob: null,
      restoredComponents: [],
      createdComponentsNeedingDestructiveChange: createdNeedingDestructive,
      message:
        'No pre-existing components were backed up for this job; newly created components require a destructive change to delete.',
    };
  }

  const backupZipBase64 = (await zipEntry.async('nodebuffer')).toString('base64');

  const result = await executeArchiveRestoreDeployment({
    origJobId: details.jobId,
    origTitle: details.title,
    packageId: details.packageId || null,
    packageName: details.packageName || null,
    targetOrg,
    apiVersion: details.apiVersion,
    backupZipBase64,
    restorableComponents,
    createdComponentsNeedingDestructiveChange: createdNeedingDestructive,
    body,
    deps,
  });

  appendSecurityAuditLog({
    eventType: 'ARCHIVE_RESTORE',
    outcome: 'Success',
    actor,
    details: {
      archiveId: archiveMeta?.archiveId || null,
      jobId: targetJobId,
      title: details.title,
      targetOrgName: targetOrg.name,
      rollbackJobId: result.rollbackJob?.jobId || null,
      restoredCount: restorableComponents.length,
    },
  });

  return result;
}
