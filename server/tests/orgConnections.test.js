import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import env from '../src/config/env.js';
import { apiFetch } from './testAuth.js';
import { decryptSecret, encryptSecret } from '../src/services/cryptoService.js';
import {
  resolveLoginBaseUrl,
  validateSalesforceUrl,
} from '../src/utils/sfEndpoints.js';
import {
  parseSfdxAuthUrl,
  withOrgAuthRetry,
} from '../src/services/salesforceAuthService.js';
import {
  createOrganizationRecord,
  deleteOrganizationRecord,
  findOrganizationByIdRaw,
  listOrganizations,
  sanitizeOrganization,
} from '../src/services/organizationStore.js';
import axios from 'axios';
import app from '../src/app.js';

test('cryptoService encrypts and decrypts secrets using AES-256-GCM', () => {
  const origKey = env.encryptionKey;
  env.encryptionKey = env.encryptionKey || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  try {
    const secret = '00Dxx0000001gER!AQ0AQSampleTokenValue';
    const encrypted = encryptSecret(secret);

    assert.ok(encrypted);
    assert.notEqual(encrypted, secret);
    assert.equal(encrypted.split(':').length, 3);
    assert.equal(decryptSecret(encrypted), secret);
    assert.equal(encryptSecret(null), null);
    assert.equal(decryptSecret(null), null);
  } finally {
    env.encryptionKey = origKey;
  }
});

test('sfEndpoints validates Salesforce HTTPS domains and blocks SSRF targets', () => {
  assert.equal(
    validateSalesforceUrl('https://acme.my.salesforce.com/services/data'),
    'https://acme.my.salesforce.com'
  );
  assert.equal(
    validateSalesforceUrl('https://acme--uat.sandbox.lightning.force.com'),
    'https://acme--uat.sandbox.lightning.force.com'
  );

  assert.throws(() => validateSalesforceUrl('http://acme.my.salesforce.com'));
  assert.throws(() => validateSalesforceUrl('https://localhost:5000'));
  assert.throws(() => validateSalesforceUrl('https://169.254.169.254'));
  assert.throws(() => validateSalesforceUrl('https://evil.example.com'));

  assert.equal(resolveLoginBaseUrl('Production'), 'https://login.salesforce.com');
  assert.equal(resolveLoginBaseUrl('Development'), 'https://login.salesforce.com');
  assert.equal(resolveLoginBaseUrl('Sandbox'), 'https://test.salesforce.com');
  assert.equal(
    resolveLoginBaseUrl('Sandbox', 'https://acme--uat.sandbox.my.salesforce.com'),
    'https://acme--uat.sandbox.my.salesforce.com'
  );
});

test('parseSfdxAuthUrl parses valid force:// URLs and rejects malformed input', () => {
  const parsed = parseSfdxAuthUrl(
    'force://PlatformCLI::5Aep861TSESvWeug_testRefresh@acme--dev.sandbox.my.salesforce.com'
  );
  assert.equal(parsed.clientId, 'PlatformCLI');
  assert.equal(parsed.clientSecret, null);
  assert.equal(parsed.refreshToken, '5Aep861TSESvWeug_testRefresh');
  assert.equal(parsed.instanceUrl, 'https://acme--dev.sandbox.my.salesforce.com');

  const withSecret = parseSfdxAuthUrl(
    'force://MyConnectedApp:mySecret123:refresh_abc@acme.my.salesforce.com'
  );
  assert.equal(withSecret.clientId, 'MyConnectedApp');
  assert.equal(withSecret.clientSecret, 'mySecret123');
  assert.equal(withSecret.refreshToken, 'refresh_abc');

  assert.throws(() => parseSfdxAuthUrl('https://acme.my.salesforce.com'));
  assert.throws(() => parseSfdxAuthUrl('force://PlatformCLI@acme.my.salesforce.com'));
});

test('organizationStore persists and sanitizes organizations without leaking tokens', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'deploy-studio-test-'));
  const origPath = env.dataFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'orgs.json');
  env.encryptionKey = env.encryptionKey || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  try {
    const created = await createOrganizationRecord({
      name: 'Test Sandbox',
      alias: 'test-sbx',
      environmentType: 'Sandbox',
      username: 'tester@acme.com.test',
      organizationId: '00D000000000001',
      instanceUrl: 'https://acme--test.sandbox.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('secret-access-token'),
      encryptedRefreshToken: encryptSecret('secret-refresh-token'),
    });

    assert.equal(created.alias, 'test-sbx');
    assert.equal(created.hasRefreshToken, true);
    assert.equal('encryptedAccessToken' in created, false);
    assert.equal('encryptedRefreshToken' in created, false);

    const list = await listOrganizations();
    assert.equal(list.length, 1);
    assert.equal(sanitizeOrganization(list[0]).name, 'Test Sandbox');

    const removed = await deleteOrganizationRecord(created.id);
    assert.equal(removed.id, created.id);
    const afterDelete = await listOrganizations();
    assert.equal(afterDelete.length, 0);
  } finally {
    env.dataFilePath = origPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Express API endpoints handle health, listing, validation, and 404s', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'deploy-studio-api-'));
  const origPath = env.dataFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'orgs.json');
  env.encryptionKey = env.encryptionKey || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    const healthRes = await apiFetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');

    const listRes = await apiFetch(`${baseUrl}/organizations`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.deepEqual(listBody.organizations, []);

    // Reject non-Salesforce URL on connect-token
    const badTokenRes = await apiFetch(`${baseUrl}/organizations/connect-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Bad Org',
        alias: 'bad-org',
        environmentType: 'Sandbox',
        instanceUrl: 'http://127.0.0.1:9000',
        accessToken: 'fake',
      }),
    });
    assert.equal(badTokenRes.status, 400);

    // 404 on unknown org ID
    const notFoundRes = await apiFetch(`${baseUrl}/organizations/org-does-not-exist`);
    assert.equal(notFoundRes.status, 404);
  } finally {
    server.close();
    env.dataFilePath = origPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Phase 2.3: withOrgAuthRetry keeps org Connected if retried operation fails after token refresh', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-auth-retry-'));
  const origPath = env.dataFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'orgs.json');
  env.encryptionKey =
    env.encryptionKey ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  try {
    const org = await createOrganizationRecord({
      name: 'Retry Org',
      alias: 'retry-org',
      environmentType: 'Sandbox',
      username: 'retry@acme.com',
      organizationId: '00D000000000555',
      instanceUrl: 'https://acme--sbx.sandbox.my.salesforce.com',
      loginBaseUrl: 'https://test.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('expired-tok'),
      encryptedRefreshToken: encryptSecret('valid-refresh-tok'),
    });

    t.mock.method(axios, 'post', async (url) => {
      if (String(url).includes('/services/oauth2/token')) {
        return {
          data: {
            access_token: 'fresh-tok-123',
            instance_url: 'https://acme--sbx.sandbox.my.salesforce.com',
          },
        };
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    let calls = 0;
    await assert.rejects(
      () =>
        withOrgAuthRetry(org.id, async () => {
          calls += 1;
          if (calls === 1) {
            const expiredErr = new Error('Session expired');
            expiredErr.statusCode = 401;
            expiredErr.code = 'INVALID_SF_TOKEN';
            throw expiredErr;
          }
          const deployErr = new Error('Apex compilation error during deploy');
          deployErr.statusCode = 502;
          deployErr.code = 'SF_SOAP_FAULT';
          throw deployErr;
        }),
      (err) => err.code === 'SF_SOAP_FAULT' && /compilation error/i.test(err.message)
    );

    const orgAfter = await findOrganizationByIdRaw(org.id);
    assert.equal(orgAfter.connectionStatus, 'Connected');
    assert.equal(orgAfter.lastError, null);
  } finally {
    env.dataFilePath = origPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
