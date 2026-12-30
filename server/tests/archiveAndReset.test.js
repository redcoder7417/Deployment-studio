import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';

import env from '../src/config/env.js';
import { closeDatabase, getDatabase } from '../src/config/database.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import app from '../src/app.js';
import { apiFetch } from './testAuth.js';
import {
  getDeploymentJob,
  startValidationOrDeployment,
} from '../src/modules/deployments/deployment.service.js';
import {
  createDeploymentJob,
  saveDeploymentBackup,
  updateDeploymentJob,
} from '../src/modules/deployments/deployment.store.js';
import { saveNewPackage } from '../src/modules/packages/package.service.js';
import {
  getDeploymentSecurityStatus,
  setupInitialDeploymentPassword,
} from '../src/modules/security/security.service.js';
import { updateWorkspaceSettings } from '../src/modules/settings/settings.store.js';
import {
  inspectArchiveForRestore,
  resetDeploymentHistory,
  restoreBackupFromArchive,
} from '../src/modules/archive/archive.service.js';

async function withTempArchiveEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-arch-test-'));
  const origOrgs = env.dataFilePath;
  const origDb = env.dbFilePath;
  const origKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.encryptionKey =
    env.encryptionKey ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  closeDatabase();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    await fn({ baseUrl, tempDir });
  } finally {
    server.close();
    closeDatabase();
    env.dataFilePath = origOrgs;
    env.dbFilePath = origDb;
    env.encryptionKey = origKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function createSampleClassZip(name = 'ExistingHelper', code = 'public class ExistingHelper {}') {
  const zip = new JSZip();
  zip.file(
    'package.xml',
    `<?xml version="1.0" encoding="UTF-8"?><Package xmlns="http://soap.sforce.com/2006/04/metadata"><types><members>${name}</members><name>ApexClass</name></types><version>65.0</version></Package>`
  );
  zip.file(`classes/${name}.cls`, code);
  return zip.generateAsync({ type: 'base64' });
}

test('Phase 2 (Archive, Reset & Restore 10-16): Blocks active jobs, rejects install-dir archive paths, verifies checksums before atomic wipe, preserves orgs/packages/settings/audit, and restores matching org backup', async () => {
  await withTempArchiveEnv(async ({ baseUrl, tempDir }) => {
    const src = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D000100',
      instanceUrl: 'https://dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-dev'),
    });
    const tgt = await createOrganizationRecord({
      name: 'UAT Sandbox',
      alias: 'uat',
      environmentType: 'Sandbox',
      username: 'uat@acme.com',
      organizationId: '00D000200',
      instanceUrl: 'https://uat.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-uat'),
    });
    const otherOrg = await createOrganizationRecord({
      name: 'QA Sandbox',
      alias: 'qa',
      environmentType: 'Sandbox',
      username: 'qa@acme.com',
      organizationId: '00D000300',
      instanceUrl: 'https://qa.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-qa'),
    });

    const pkg = await saveNewPackage({
      name: 'Core Billing Pkg',
      sourceOrgId: src.id,
      targetOrgId: tgt.id,
      apiVersion: '65.0',
      components: [{ metadataType: 'ApexClass', fullName: 'ExistingHelper' }],
    });

    // Reject archiveDirectory inside the install folder
    const insideInstall = path.join(env.installDir, 'bad-archives');
    const badSettingsRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archiveDirectory: insideInstall }),
    });
    assert.equal(badSettingsRes.status, 400);
    assert.equal((await badSettingsRes.json()).code, 'INVALID_ARCHIVE_DIR');

    // Configure safe archive folder outside install dir
    const customArchiveDir = path.join(tempDir, 'safe-archives');
    const okSettingsRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archiveDirectory: customArchiveDir }),
    });
    assert.equal(okSettingsRes.status, 200);
    const savedSettings = (await okSettingsRes.json()).data;
    assert.equal(savedSettings.effectiveArchiveDirectory, path.resolve(customArchiveDir));

    // Seed job + backup
    const backupZipB64 = await createSampleClassZip(
      'ExistingHelper',
      'public class ExistingHelper { // target original }'
    );
    const completedJob = await createDeploymentJob({
      packageId: pkg.packageId,
      packageName: pkg.name,
      deploymentName: 'Release: Core Billing v1',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'deployment',
      checkOnly: false,
      apiVersion: '65.0',
      testLevel: 'NoTestRun',
      components: [
        { metadataType: 'ApexClass', fullName: 'ExistingHelper' },
        { metadataType: 'ApexClass', fullName: 'BrandNewCls' },
      ],
    });
    await updateDeploymentJob(completedJob.jobId, {
      status: 'Succeeded',
      validationStatus: 'Not Run',
      deploymentStatus: 'Succeeded',
      sfAsyncId: '0AfARCH1',
      componentsDeployed: 2,
      completedAt: '2026-12-30T10:00:00.000Z',
    });
    await saveDeploymentBackup({
      jobId: completedJob.jobId,
      targetOrgId: tgt.id,
      apiVersion: '65.0',
      backupZipBase64: backupZipB64,
      existingComponents: [{ metadataType: 'ApexClass', fullName: 'ExistingHelper' }],
      missingOnTarget: [{ metadataType: 'ApexClass', fullName: 'BrandNewCls' }],
    });

    // 1. Reset fails if NO password exists yet
    await assert.rejects(
      () =>
        resetDeploymentHistory({
          password: 'Anything123!',
          confirmText: 'RESET HISTORY',
        }),
      (err) => err.code === 'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );

    // Configure password
    const pwd = 'ResetVerifyPassword!99';
    setupInitialDeploymentPassword({ password: pwd, confirmPassword: pwd });

    // 1b. Pre-reset prepare-backup stores a verified backup ZIP without deleting history
    const preBackupRes = await apiFetch(`${baseUrl}/archives/prepare-backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archiveDir: customArchiveDir }),
    });
    assert.equal(preBackupRes.status, 201);
    const preBackupArchive = (await preBackupRes.json()).data.archive;
    assert.ok(preBackupArchive.fileName.startsWith('DeployStudio_Backup_'));
    assert.ok((await fs.stat(preBackupArchive.archivePath)).isFile());
    assert.equal(
      getDatabase().prepare('SELECT COUNT(*) AS c FROM deployment_jobs').get().c,
      1
    );

    // 2. Wrong confirm text or wrong password blocked on server
    const badTextRes = await apiFetch(`${baseUrl}/archives/reset-history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pwd, confirmText: 'reset history' }),
    });
    assert.equal(badTextRes.status, 400);
    assert.equal((await badTextRes.json()).code, 'RESET_CONFIRMATION_REQUIRED');

    // 3. Blocked while any job is Running / Cancelling / Unknown
    const activeJob = await createDeploymentJob({
      deploymentName: 'Unknown Status Job',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'validation',
      checkOnly: true,
      components: [{ metadataType: 'ApexClass', fullName: 'ExistingHelper' }],
    });
    await updateDeploymentJob(activeJob.jobId, { status: 'Unknown' });

    const blockedResetRes = await apiFetch(`${baseUrl}/archives/reset-history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pwd, confirmText: 'RESET HISTORY' }),
    });
    assert.equal(blockedResetRes.status, 409);
    assert.equal((await blockedResetRes.json()).code, 'ACTIVE_JOBS_BLOCK_RESET');

    // Settle unknown job cleanly before verifying failed-verification abort
    await updateDeploymentJob(activeJob.jobId, { status: 'Failed' });

    // 4. If archive verification fails, abort and delete NOTHING
    await assert.rejects(
      () =>
        resetDeploymentHistory(
          { password: pwd, confirmText: 'RESET HISTORY' },
          {
            verifyArchiveFn: async () => {
              throw new Error('Simulated reopened ZIP corruption');
            },
          }
        ),
      /Simulated reopened ZIP corruption/
    );
    const db = getDatabase();
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM deployment_jobs').get().cnt, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM security_credentials').get().cnt, 1);
    const filesBeforeReset = await fs.readdir(customArchiveDir);
    assert.equal(filesBeforeReset.length, 1);
    assert.ok(filesBeforeReset[0].startsWith('DeployStudio_Backup_'));

    // 5. Real reset succeeds: builds verified archive, wipes history/events/backups/password/codes in 1 tx
    const resetRes = await apiFetch(`${baseUrl}/archives/reset-history`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pwd, confirmText: 'RESET HISTORY' }),
    });
    assert.equal(resetRes.status, 200);
    const resetData = (await resetRes.json()).data;
    assert.match(
      resetData.archive.fileName,
      /^DeployStudio_Archive_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.zip$/
    );
    assert.equal(resetData.passwordCleared, true);

    // Verify wiped tables vs preserved tables
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM deployment_jobs').get().cnt, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM deployment_events').get().cnt, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM deployment_backups').get().cnt, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM security_credentials').get().cnt, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS cnt FROM security_recovery_codes').get().cnt, 0);

    // Orgs, packages, settings, archives, and audit log MUST survive
    assert.equal(getDeploymentSecurityStatus().hasPassword, false);
    const pkgsLeft = db.prepare('SELECT COUNT(*) AS cnt FROM deployment_packages').get().cnt;
    assert.equal(pkgsLeft, 1);
    const settingsLeft = await updateWorkspaceSettings({});
    assert.equal(settingsLeft.effectiveArchiveDirectory, path.resolve(customArchiveDir));
    assert.ok(
      db.prepare("SELECT COUNT(*) AS cnt FROM security_audit_log WHERE event_type = 'HISTORY_RESET'").get().cnt >= 1
    );

    // 6. Download endpoint returns actual verified ZIP without exposing secrets
    const dlRes = await apiFetch(`${baseUrl}/archives/${resetData.archive.archiveId}/download`);
    assert.equal(dlRes.status, 200);
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    const openedZip = await JSZip.loadAsync(dlBuf);
    assert.ok(openedZip.file('report.xlsx'));
    assert.ok(openedZip.file('manifest.json'));

    const manifest = JSON.parse(await openedZip.file('manifest.json').async('string'));
    assert.equal(manifest.backupCount, 1);
    const bkFolder = manifest.backups[0].folder;
    assert.match(bkFolder, new RegExp(`^2026-\\d{2}-\\d{2}_Release_Core_Billing_v1_UAT_Sandbox_${completedJob.jobId}$`));
    assert.ok(openedZip.file(`${bkFolder}/backup.zip`));
    assert.ok(openedZip.file(`${bkFolder}/package.xml`));
    assert.ok(openedZip.file(`${bkFolder}/details.json`));
    const detailsText = await openedZip.file(`${bkFolder}/details.json`).async('string');
    assert.equal(detailsText.includes(pwd), false);
    assert.equal(detailsText.includes('tok-uat'), false);

    // Verify post-reset check-only validation succeeds without password, then deployment asks for a new password
    const validZipForNext = await createSampleClassZip('NextCls', 'public class NextCls {}');
    await startValidationOrDeployment(
      {
        deploymentName: 'Next Post-Reset Validation',
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'validation',
        checkOnly: true,
        zipFileBase64: validZipForNext,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://uat.my.salesforce.com', accessToken: 'tok-uat' }),
        startDeployFn: async () => ({ asyncProcessId: '0AfPOSTVAL1', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfPOSTVAL1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          deploymentName: 'Next Post-Reset Deploy',
          sourceOrgId: src.id,
          targetOrgId: tgt.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          deploymentPassword: pwd,
          zipFileBase64: validZipForNext,
        }),
      (err) => err.code === 'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );

    // 7. Inspect & Restore from archive: verify checksums, detect target org mismatch, restore matching org
    const inspectedRes = await apiFetch(
      `${baseUrl}/archives/${resetData.archive.archiveId}/inspect`
    );
    assert.equal(inspectedRes.status, 200);
    const inspected = (await inspectedRes.json()).data;
    assert.equal(inspected.verified, true);
    assert.equal(inspected.backups.length, 1);
    assert.equal(inspected.backups[0].targetOrgMatched, true);

    // Reject restoring to wrong target org
    await assert.rejects(
      () =>
        restoreBackupFromArchive({
          archiveId: resetData.archive.archiveId,
          jobId: completedJob.jobId,
          targetOrgId: otherOrg.id,
          confirmDeploy: true,
        }),
      (err) => err.code === 'ARCHIVE_TARGET_ORG_MISMATCH'
    );

    // Normal rollback confirmation required
    await assert.rejects(
      () =>
        restoreBackupFromArchive({
          archiveId: resetData.archive.archiveId,
          jobId: completedJob.jobId,
          targetOrgId: tgt.id,
          confirmDeploy: false,
        }),
      (err) => err.code === 'DEPLOY_CONFIRMATION_REQUIRED'
    );

    // Restore executes rollback deployment to matching target org
    let deployedZipFromArchive = null;
    const restored = await restoreBackupFromArchive(
      {
        archiveId: resetData.archive.archiveId,
        jobId: completedJob.jobId,
        targetOrgId: tgt.id,
        confirmDeploy: true,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://uat.my.salesforce.com', accessToken: 'tok-uat' }),
        startDeployFn: async ({ zipFileBase64 }) => {
          deployedZipFromArchive = zipFileBase64;
          return { asyncProcessId: '0AfRESTORE1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfRESTORE1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(restored.rollbackJob.status, 'Succeeded');
    assert.equal(deployedZipFromArchive, backupZipB64);

    // Tampered archive ZIP must fail SHA-256 verification before restoring
    const origBuf = await fs.readFile(resetData.archive.archivePath);
    const tamperZip = await JSZip.loadAsync(origBuf);
    tamperZip.file(`${bkFolder}/details.json`, '{"tampered":true}');
    const tamperedB64 = await tamperZip.generateAsync({ type: 'base64' });
    await assert.rejects(
      () => inspectArchiveForRestore({ archiveBase64: tamperedB64 }),
      (err) => err.code === 'ARCHIVE_CHECKSUM_MISMATCH'
    );
  });
});
