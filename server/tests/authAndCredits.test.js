import test from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import env from '../src/config/env.js';
import { closeDatabase } from '../src/config/database.js';
import app from '../src/app.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import { startValidationOrDeployment } from '../src/modules/deployments/deployment.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const adminAuthRoot = path.resolve(__dirname, '../../admin-auth-server/src');
const hasLocalAdminAuthServer = fsSync.existsSync(path.join(adminAuthRoot, 'app.js'));

let adminEnv = null;
let closeAdminDatabase = null;
let createAdminAuthHttpServer = null;

if (hasLocalAdminAuthServer) {
  adminEnv = (await import('../../admin-auth-server/src/config/env.js')).default;
  ({ closeAdminDatabase } = await import('../../admin-auth-server/src/config/database.js'));
  ({ createAdminAuthHttpServer } = await import('../../admin-auth-server/src/app.js'));
}

async function withIntegratedAuthEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-auth-credits-'));

  const origOrgsPath = env.dataFilePath;
  const origDbPath = env.dbFilePath;
  const origAdminAuthUrl = env.adminAuthUrl;
  const origServerInternalSecret = env.internalServiceSecret;
  const origAuthRequired = env.authRequired;

  const origAdminDbPath = adminEnv.dbFilePath;
  const origAdminUser = adminEnv.defaultAdminUsername;
  const origAdminPass = adminEnv.defaultAdminPassword;
  const origAdminInternalSecret = adminEnv.internalServiceSecret;

  adminEnv.dbFilePath = path.join(tempDir, 'admin-auth.db');
  adminEnv.defaultAdminUsername = 'admin';
  adminEnv.defaultAdminPassword = 'AdminSecretPassword1';
  adminEnv.internalServiceSecret = 'shared-internal-secret-999';
  closeAdminDatabase();

  const adminServer = createAdminAuthHttpServer();
  await new Promise((resolve) => adminServer.listen(0, '127.0.0.1', resolve));
  const adminUrl = `http://127.0.0.1:${adminServer.address().port}`;

  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.adminAuthUrl = adminUrl;
  env.internalServiceSecret = 'shared-internal-secret-999';
  env.authRequired = true;
  closeDatabase();

  const appServer = http.createServer(app);
  await new Promise((resolve) => appServer.listen(0, '127.0.0.1', resolve));
  const apiUrl = `http://127.0.0.1:${appServer.address().port}/api`;

  try {
    await fn({ adminUrl, apiUrl });
  } finally {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => adminServer.close(resolve));
    closeDatabase();
    closeAdminDatabase();

    env.dataFilePath = origOrgsPath;
    env.dbFilePath = origDbPath;
    env.adminAuthUrl = origAdminAuthUrl;
    env.internalServiceSecret = origServerInternalSecret;
    env.authRequired = origAuthRequired;

    adminEnv.dbFilePath = origAdminDbPath;
    adminEnv.defaultAdminUsername = origAdminUser;
    adminEnv.defaultAdminPassword = origAdminPass;
    adminEnv.internalServiceSecret = origAdminInternalSecret;

    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

async function fetchJson(url, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

test(
  'Deploy Studio enforces Admin Auth login, hides credit balances, deducts 1 credit only on successful deployment, and syncs user data',
  { skip: !hasLocalAdminAuthServer && 'admin-auth-server is excluded in public standalone checkout' },
  async () => {
  await withIntegratedAuthEnv(async ({ adminUrl, apiUrl }) => {
    // 1. Unauthenticated request to Deploy Studio backend must be rejected (401)
    const unauthPkgs = await fetchJson(`${apiUrl}/packages`);
    assert.equal(unauthPkgs.status, 401);
    assert.equal(unauthPkgs.json.code, 'UNAUTHORIZED');

    // 2. Admin logs into Admin Auth Server and creates a user with 1 deployment credit
    const adminLogin = await fetchJson(`${adminUrl}/api/admin/login`, {
      method: 'POST',
      body: { username: 'admin', password: 'AdminSecretPassword1' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.data.token;

    const createdUser = await fetchJson(`${adminUrl}/api/admin/users`, {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'deployer1',
        fullName: 'Deployer One',
        email: 'deployer1@example.com',
        password: 'DeployPassword123',
        initialCredits: 1,
        salePriceNote: '1 Credit Pack',
      },
    });
    assert.equal(createdUser.status, 201);
    const userId = createdUser.json.data.userId;

    // 3. Normal user logs into Deploy Studio backend via /api/auth/login (no credit balance returned)
    const appLogin = await fetchJson(`${apiUrl}/auth/login`, {
      method: 'POST',
      body: { username: 'deployer1', password: 'DeployPassword123' },
    });
    assert.equal(appLogin.status, 200);
    const userToken = appLogin.json.data.token;
    const appUser = appLogin.json.data.user;
    assert.equal(appUser.username, 'deployer1');
    assert.equal('creditBalance' in appUser, false);

    // Seed two organizations for package/deployment test
    const sourceOrg = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev-org',
      environmentType: 'Development',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://dev-org.my.salesforce.com',
      loginBaseUrl: 'https://login.salesforce.com',
      encryptedAccessToken: encryptSecret('mock-source-token'),
      status: 'Connected',
    });
    const targetOrg = await createOrganizationRecord({
      name: 'Prod Org',
      alias: 'prod-org',
      environmentType: 'Production',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://prod-org.my.salesforce.com',
      loginBaseUrl: 'https://login.salesforce.com',
      encryptedAccessToken: encryptSecret('mock-target-token'),
      status: 'Connected',
    });

    // 4. Authenticated user creates a package -> stored & synced to Admin Server
    const pkgRes = await fetchJson(`${apiUrl}/packages`, {
      method: 'POST',
      token: userToken,
      body: {
        name: 'Credit Governed Release',
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        apiVersion: '62.0',
        components: [{ metadataType: 'ApexClass', fullName: 'BillingController' }],
      },
    });
    assert.equal(pkgRes.status, 201);
    const pkgId = pkgRes.json.data.packageId;

    // Give fire-and-forget user-data sync a brief moment
    await new Promise((r) => setTimeout(r, 80));

    // 5. Validation run (checkOnly: true) -> must deduct 0 credits
    const valJob = await startValidationOrDeployment(
      {
        packageId: pkgId,
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        operationType: 'validation',
        checkOnly: true,
        waitForCompletion: true,
      },
      {
        user: appUser,
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://example.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'package.xml' }],
          totalBytes: 100,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0AfVal001', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfVal001',
          done: true,
          status: 'Succeeded',
          success: true,
          checkOnly: true,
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
    assert.equal(valJob.status, 'Succeeded');

    let adminDetail = await fetchJson(`${adminUrl}/api/admin/users/${userId}`, {
      token: adminToken,
    });
    assert.equal(adminDetail.json.data.creditBalance, 1);

    // 6. Failed real deployment -> must deduct 0 credits
    const failedJob = await startValidationOrDeployment(
      {
        packageId: pkgId,
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        waitForCompletion: true,
      },
      {
        user: appUser,
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://example.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'package.xml' }],
          totalBytes: 100,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0AfFail001', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfFail001',
          done: true,
          status: 'Failed',
          success: false,
          checkOnly: false,
          numberComponentsDeployed: 0,
          numberComponentErrors: 1,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [{ componentType: 'ApexClass', fullName: 'BillingController', problem: 'Compile error' }],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(failedJob.status, 'Failed');

    adminDetail = await fetchJson(`${adminUrl}/api/admin/users/${userId}`, {
      token: adminToken,
    });
    assert.equal(adminDetail.json.data.creditBalance, 1);

    // 7. Successful real deployment -> deducts 1 credit and records event + syncs to Admin Server
    const successJob = await startValidationOrDeployment(
      {
        packageId: pkgId,
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        waitForCompletion: true,
      },
      {
        user: appUser,
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://example.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'package.xml' }],
          totalBytes: 100,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0AfOk001', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfOk001',
          done: true,
          status: 'Succeeded',
          success: true,
          checkOnly: false,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [{ componentType: 'ApexClass', fullName: 'BillingController', success: true }],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(successJob.status, 'Succeeded');
    assert.ok(successJob.events.some((ev) => ev.stage === 'Credit Deducted'));

    await new Promise((r) => setTimeout(r, 80));

    adminDetail = await fetchJson(`${adminUrl}/api/admin/users/${userId}`, {
      token: adminToken,
    });
    assert.equal(adminDetail.json.data.creditBalance, 0);
    assert.equal(adminDetail.json.data.totalCreditsUsed, 1);
    assert.ok(adminDetail.json.data.dataRecords.some((r) => r.entityType === 'package' && r.entityId === pkgId));
    assert.ok(adminDetail.json.data.dataRecords.some((r) => r.entityType === 'deployment' && r.entityId === successJob.jobId));

    // 8. Subsequent real deployment HTTP request with 0 credits is blocked with 402 INSUFFICIENT_CREDITS
    const blockedDeploy = await fetchJson(`${apiUrl}/deployments`, {
      method: 'POST',
      token: userToken,
      body: {
        packageId: pkgId,
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
      },
    });
    assert.equal(blockedDeploy.status, 402);
    assert.equal(blockedDeploy.json.code, 'INSUFFICIENT_CREDITS');
  });
});
