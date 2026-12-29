import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';

import env from '../src/config/env.js';
import { apiFetch } from './testAuth.js';
import { closeDatabase } from '../src/config/database.js';
import app from '../src/app.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import {
  cancelOperation,
  isOperationCancelledError,
  listActiveOperations,
  registerOperation,
} from '../src/utils/operationRegistry.js';
import { listObjectCustomFields } from '../src/modules/metadata/metadata.service.js';
import { runOrgComparison } from '../src/modules/comparison/comparison.service.js';
import { getCachedInventory } from '../src/modules/metadata/metadataStore.js';

async function withMockedTestEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-ops-cf-'));
  const origPath = env.dataFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.encryptionKey =
    env.encryptionKey ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    await fn({ baseUrl, tempDir });
  } finally {
    server.close();
    closeDatabase();
    env.dataFilePath = origPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('operationRegistry registers, lists, cancels operations, and POST /api/operations/:operationId/cancel triggers AbortSignal', async () => {
  const op = registerOperation('op-unit-123', { label: 'Unit Operation' });
  assert.equal(op.signal.aborted, false);
  assert.ok(listActiveOperations().some((item) => item.operationId === 'op-unit-123'));

  let hookCalled = false;
  op.onCancel(() => {
    hookCalled = true;
  });

  const cancelled = cancelOperation('op-unit-123', 'Terminated from test');
  assert.equal(cancelled, true);
  assert.equal(op.signal.aborted, true);
  assert.equal(hookCalled, true);
  assert.equal(isOperationCancelledError(op.signal.reason), true);

  op.release();
  assert.equal(
    listActiveOperations().some((item) => item.operationId === 'op-unit-123'),
    false
  );

  // HTTP endpoint test for /operations/:operationId/cancel
  await withMockedTestEnv(async ({ baseUrl }) => {
    const active = registerOperation('op-http-abort-1', { label: 'HTTP Op' });
    const cancelResp = await apiFetch(`${baseUrl}/operations/op-http-abort-1/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'User clicked Terminate Process' }),
    });
    const cancelBody = await cancelResp.json();
    assert.equal(cancelResp.status, 200, JSON.stringify(cancelBody));
    assert.equal(cancelBody.success, true);
    assert.equal(cancelBody.data.cancelled, true);
    assert.equal(active.signal.aborted, true);
    active.release();
  });
});

test('Two-step CustomField REST API and service fetch fields by object without erasing other objects caches', async (t) => {
  await withMockedTestEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D000000000999',
      instanceUrl: 'https://acme.my.salesforce.com',
      loginBaseUrl: 'https://login.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      encryptedAccessToken: encryptSecret('valid-token'),
      encryptedRefreshToken: encryptSecret('refresh-token'),
    });

    t.mock.method(axios, 'get', async (url) => {
      if (url.includes('/sobjects/Account/describe')) {
        return {
          data: {
            name: 'Account',
            label: 'Account',
            custom: false,
            fields: [
              { name: 'Name', label: 'Account Name', type: 'string', custom: false },
              { name: 'Tier__c', label: 'Account Tier', type: 'picklist', custom: true },
            ],
          },
        };
      }
      if (url.includes('/sobjects/Contact/describe')) {
        return {
          data: {
            name: 'Contact',
            label: 'Contact',
            custom: false,
            fields: [
              { name: 'Email', label: 'Email', type: 'email', custom: false },
              { name: 'External_Id__c', label: 'External Id', type: 'string', custom: true },
            ],
          },
        };
      }
      if (url.includes('/tooling/query/')) {
        // Simulate Tooling CustomField query failure so we verify graceful degradation
        throw new Error('Tooling CustomField unavailable');
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    // Step 2 endpoint: /objects/:objectName/fields
    const acctHttp = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/objects/Account/fields`
    );
    const acctBody = await acctHttp.json();
    assert.equal(acctHttp.status, 200, JSON.stringify(acctBody));
    assert.equal(acctBody.data.objectName, 'Account');
    assert.equal(acctBody.data.count, 2);
    assert.deepEqual(
      acctBody.data.components.map((c) => c.fullName),
      ['Account.Name', 'Account.Tier__c']
    );
    assert.equal(acctBody.data.components[0].metadataType, 'CustomField');

    // Second object should store its own cache without marking Account fields Deleted
    const contactHttp = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=CustomField&objectName=Contact`
    );
    const contactBody = await contactHttp.json();
    assert.equal(contactHttp.status, 200, JSON.stringify(contactBody));
    assert.equal(contactBody.data.objectName, 'Contact');
    assert.deepEqual(
      contactBody.data.components.map((c) => c.fullName),
      ['Contact.Email', 'Contact.External_Id__c']
    );

    // Account cache remains intact and Active
    const acctCached = await getCachedInventory(org.id, 'CustomField', {
      objectName: 'Account',
    });
    assert.equal(acctCached.count, 2);
    assert.equal(acctCached.deletedCount, 0);

    // Subsequent call uses cache cleanly without hitting axios.get
    const cachedServiceRes = await listObjectCustomFields(org.id, 'Account', {
      refresh: false,
    });
    assert.equal(cachedServiceRes.cached, true);
    assert.equal(cachedServiceRes.count, 2);

    // Validation check for invalid objectName
    const badHttp = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/objects/Invalid*Obj/fields`
    );
    const badBody = await badHttp.json();
    assert.equal(badHttp.status, 400);
    assert.equal(badBody.code, 'INVALID_OBJECT_NAME');
  });
});

test('runOrgComparison forwards objectName for object-scoped CustomField comparisons', async () => {
  await withMockedTestEnv(async () => {
    const srcOrg = await createOrganizationRecord({
      name: 'Source Org',
      alias: 'src',
      environmentType: 'Development',
      username: 'src@acme.com',
      organizationId: '00D000000000101',
      instanceUrl: 'https://src.my.salesforce.com',
      loginBaseUrl: 'https://login.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      encryptedAccessToken: encryptSecret('tok-src'),
    });
    const tgtOrg = await createOrganizationRecord({
      name: 'Target Org',
      alias: 'tgt',
      environmentType: 'Sandbox',
      username: 'tgt@acme.com',
      organizationId: '00D000000000102',
      instanceUrl: 'https://tgt.my.salesforce.com',
      loginBaseUrl: 'https://test.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      encryptedAccessToken: encryptSecret('tok-tgt'),
    });

    const recordedCalls = [];
    const result = await runOrgComparison(
      {
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        metadataTypes: ['CustomField'],
        objectName: 'Account',
      },
      {
        discoverTypesFn: async (orgId) => ({
          organizationId: orgId,
          types: [{ name: 'CustomField', label: 'Custom Fields', supported: true }],
        }),
        listComponentsFn: async (orgId, typeName, opts) => {
          recordedCalls.push({ orgId, typeName, objectName: opts.objectName });
          if (orgId === srcOrg.id) {
            return {
              components: [
                { fullName: 'Account.NewField__c', metadataType: 'CustomField', status: 'Custom Field' },
                { fullName: 'Account.Shared__c', metadataType: 'CustomField', status: 'Custom Field' },
              ],
              warnings: [],
            };
          }
          return {
            components: [
              { fullName: 'Account.Shared__c', metadataType: 'CustomField', status: 'Custom Field' },
            ],
            warnings: [],
          };
        },
      }
    );

    assert.equal(recordedCalls.length, 2);
    assert.equal(recordedCalls[0].objectName, 'Account');
    assert.equal(recordedCalls[1].objectName, 'Account');
    assert.equal(result.summary.added, 1);
    assert.equal(result.summary.unchanged, 1);
    assert.equal(result.items[0].fullName, 'Account.NewField__c');
  });
});
