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
  startDestructiveDeployment,
  startQuickDeploy,
  startValidationOrDeployment,
} from '../src/modules/deployments/deployment.service.js';
import {
  createDeploymentJob,
  updateDeploymentJob,
} from '../src/modules/deployments/deployment.store.js';

async function withTempSecurityEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-sec-test-'));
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

async function createSampleZipBase64() {
  const zip = new JSZip();
  zip.file(
    'package.xml',
    '<?xml version="1.0" encoding="UTF-8"?><Package xmlns="http://soap.sforce.com/2006/04/metadata"><types><members>SampleSvc</members><name>ApexClass</name></types><version>65.0</version></Package>'
  );
  zip.file('classes/SampleSvc.cls', 'public class SampleSvc {}');
  return zip.generateAsync({ type: 'base64' });
}

test('Phase 2 (Security 6-9 & 16): Enforces deployment password setup (min 10 chars twice), scrypt hashes, 5-attempt persistent lock, offline recovery codes without deleting history, and audit log', async () => {
  await withTempSecurityEnv(async ({ baseUrl }) => {
    const src = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D0001',
      instanceUrl: 'https://dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-dev'),
    });
    const tgt = await createOrganizationRecord({
      name: 'UAT Sandbox',
      alias: 'uat',
      environmentType: 'Sandbox',
      username: 'uat@acme.com',
      organizationId: '00D0002',
      instanceUrl: 'https://uat.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-uat'),
    });
    const zipB64 = await createSampleZipBase64();

    // 1. Initial status: no password exists
    const status0Res = await apiFetch(`${baseUrl}/security/status`);
    assert.equal(status0Res.status, 200);
    const status0 = (await status0Res.json()).data;
    assert.equal(status0.hasPassword, false);

    // 2. Validations NEVER ask for or require a password
    const valJob = await startValidationOrDeployment(
      {
        deploymentName: 'No-Password Validation',
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'validation',
        checkOnly: true,
        testLevel: 'RunLocalTests',
        zipFileBase64: zipB64,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://uat.my.salesforce.com', accessToken: 'tok-uat' }),
        startDeployFn: async () => ({ asyncProcessId: '0AfVALNOPASS', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfVALNOPASS',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 2,
          numberTestsCompleted: 2,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(valJob.status, 'Succeeded');

    // 3. Real deployments (standard, quick, destructive) are rejected when no password exists
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          deploymentName: 'No-Password Standard Deploy',
          sourceOrgId: src.id,
          targetOrgId: tgt.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          zipFileBase64: zipB64,
        }),
      (err) => err.code === 'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
    await assert.rejects(
      () =>
        startQuickDeploy(valJob.jobId, {
          deploymentName: 'No-Password Quick Deploy',
          confirmDeploy: true,
        }),
      (err) => err.code === 'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
    await assert.rejects(
      () =>
        startDestructiveDeployment({
          deploymentName: 'No-Password Destructive Deploy',
          targetOrgId: tgt.id,
          confirmDeploy: true,
          confirmDestructiveText: `DELETE ${tgt.name}`,
          components: [{ metadataType: 'ApexClass', fullName: 'SampleSvc' }],
        }),
      (err) => err.code === 'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );

    // 4. Reject < 10 chars or mismatched confirm password
    const shortRes = await apiFetch(`${baseUrl}/security/password/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'short', confirmPassword: 'short' }),
    });
    assert.equal(shortRes.status, 400);

    const mismatchRes = await apiFetch(`${baseUrl}/security/password/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'ValidPassword123', confirmPassword: 'DifferentPassword' }),
    });
    assert.equal(mismatchRes.status, 400);

    // 5. Setup valid 10+ char password -> issues 8 recovery codes once, stored only as scrypt hashes
    const firstPassword = 'StrongDeployPassword!1';
    const setupRes = await apiFetch(`${baseUrl}/security/password/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: firstPassword,
        confirmPassword: firstPassword,
      }),
    });
    assert.equal(setupRes.status, 201);
    const setupData = (await setupRes.json()).data;
    assert.equal(setupData.configured, true);
    assert.equal(setupData.recoveryCodes.length, 8);

    // Verify DB stores salted scrypt hash (no plaintext password or recovery codes)
    const db = getDatabase();
    const credRow = db.prepare('SELECT * FROM security_credentials').get();
    assert.ok(credRow.password_salt.length >= 32);
    assert.ok(credRow.password_hash.length === 128);
    assert.notEqual(credRow.password_hash, firstPassword);
    const rcRows = db.prepare('SELECT * FROM security_recovery_codes').all();
    assert.equal(rcRows.length, 8);
    for (const rc of rcRows) {
      assert.equal(setupData.recoveryCodes.includes(rc.code_hash), false);
    }

    // Status never exposes recovery codes
    const statusAfterRes = await apiFetch(`${baseUrl}/security/status`);
    const statusAfter = (await statusAfterRes.json()).data;
    assert.equal(statusAfter.hasPassword, true);
    assert.equal(statusAfter.remainingRecoveryCodes, 8);
    assert.equal(statusAfter.recoveryCodes, undefined);

    // 6. Real deployment succeeds with correct password (and fails with wrong password)
    const wrongDeployRes = await apiFetch(`${baseUrl}/deployments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deploymentName: 'Wrong Password Deploy',
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        deploymentPassword: 'WrongPassword123',
        zipFileBase64: zipB64,
      }),
    });
    assert.equal(wrongDeployRes.status, 401);

    const realDeploy = await startValidationOrDeployment(
      {
        deploymentName: 'Valid Password Deploy',
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        deploymentPassword: firstPassword,
        zipFileBase64: zipB64,
        skipBackup: true,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://uat.my.salesforce.com', accessToken: 'tok-uat' }),
        startDeployFn: async () => ({ asyncProcessId: '0AfREALPWD1', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfREALPWD1',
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
    assert.equal(realDeploy.status, 'Succeeded');

    // 7. 5 consecutive failed attempts lock for 15 minutes AND lock survives database close/reopen
    for (let i = 1; i <= 4; i += 1) {
      const failRes = await apiFetch(`${baseUrl}/security/password/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'WrongPassword!' }),
      });
      assert.equal(failRes.status, 401);
    }
    const fifthFail = await apiFetch(`${baseUrl}/security/password/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'WrongPassword!' }),
    });
    assert.equal(fifthFail.status, 423);
    assert.equal((await fifthFail.json()).code, 'AUTH_LOCKED');

    // Simulate app/DB restart -> lock must still reject even the valid password!
    closeDatabase();
    const afterRestartVerify = await apiFetch(`${baseUrl}/security/password/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: firstPassword }),
    });
    assert.equal(afterRestartVerify.status, 423);
    assert.equal((await afterRestartVerify.json()).code, 'AUTH_LOCKED');

    // Also blocks recovery code while locked!
    const lockedRecoverRes = await apiFetch(`${baseUrl}/security/password/recover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryCode: setupData.recoveryCodes[0],
        newPassword: 'UpdatedPassword!2',
        confirmPassword: 'UpdatedPassword!2',
      }),
    });
    assert.equal(lockedRecoverRes.status, 423);

    // Expire lock window to test offline recovery code rotation
    getDatabase()
      .prepare('UPDATE security_credentials SET locked_until = ?')
      .run(new Date(Date.now() - 1000).toISOString());

    const secondPassword = 'RecoveredDeployPassword!2';
    const recoverRes = await apiFetch(`${baseUrl}/security/password/recover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryCode: setupData.recoveryCodes[0],
        newPassword: secondPassword,
        confirmPassword: secondPassword,
      }),
    });
    assert.equal(recoverRes.status, 200);
    const recoverData = (await recoverRes.json()).data;
    assert.equal(recoverData.recovered, true);
    assert.equal(recoverData.recoveryCodes.length, 8);

    // Recovery NEVER deletes deployment history!
    const jobsRemaining = getDatabase()
      .prepare('SELECT COUNT(*) AS cnt FROM deployment_jobs')
      .get().cnt;
    assert.ok(jobsRemaining >= 2);

    // All old recovery codes must now be permanently invalidated
    const reuseOldCode = await apiFetch(`${baseUrl}/security/password/recover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recoveryCode: setupData.recoveryCodes[1],
        newPassword: 'ThirdPassword!3',
        confirmPassword: 'ThirdPassword!3',
      }),
    });
    assert.equal(reuseOldCode.status, 401);

    // Old password no longer works; new password works
    const oldPwdRes = await apiFetch(`${baseUrl}/security/password/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: firstPassword }),
    });
    assert.equal(oldPwdRes.status, 401);

    const newPwdRes = await apiFetch(`${baseUrl}/security/password/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: secondPassword }),
    });
    assert.equal(newPwdRes.status, 200);

    // Audit log captured setup, failures, lock, and recovery without exposing any plaintext secrets
    const auditRes = await apiFetch(`${baseUrl}/security/audit-log`);
    assert.equal(auditRes.status, 200);
    const auditLogs = (await auditRes.json()).data;
    const eventTypes = new Set(auditLogs.map((l) => l.eventType));
    assert.ok(eventTypes.has('PASSWORD_SETUP'));
    assert.ok(eventTypes.has('PASSWORD_FAILURE'));
    assert.ok(eventTypes.has('ACCOUNT_LOCKED'));
    assert.ok(eventTypes.has('PASSWORD_RECOVERY'));
    const rawAuditText = JSON.stringify(auditLogs);
    assert.equal(rawAuditText.includes(firstPassword), false);
    assert.equal(rawAuditText.includes(secondPassword), false);
    assert.equal(rawAuditText.includes(setupData.recoveryCodes[0]), false);
    assert.equal(rawAuditText.includes(recoverData.recoveryCodes[0]), false);
  });
});
