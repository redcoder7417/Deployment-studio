import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import env from '../src/config/env.js';
import { closeDatabase } from '../src/config/database.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import { createDeploymentPackage } from '../src/modules/packages/package.store.js';
import { detectPackageTestClasses } from '../src/modules/deployments/testDetection.service.js';
import app from '../src/app.js';
import { apiFetch } from './testAuth.js';

async function withTempDetectEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-test-detect-'));
  const origOrgs = env.dataFilePath;
  const origDb = env.dbFilePath;
  const origKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.encryptionKey =
    env.encryptionKey ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  closeDatabase();

  try {
    await fn({ tempDir });
  } finally {
    closeDatabase();
    env.dataFilePath = origOrgs;
    env.dbFilePath = origDb;
    env.encryptionKey = origKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('detectPackageTestClasses finds @isTest classes, formats comma-separated lists, flags missing source tests, and isolates fallbacks', async () => {
  await withTempDetectEnv(async () => {
    const src = await createOrganizationRecord({
      name: 'Src Sandbox',
      alias: 'src',
      environmentType: 'Sandbox',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://src.my.salesforce.com',
      organizationId: '00D000000000701',
      username: 'src@example.com',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('tok-src'),
    });
    const tgt = await createOrganizationRecord({
      name: 'Target UAT',
      alias: 'uat',
      environmentType: 'Sandbox',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://uat.my.salesforce.com',
      organizationId: '00D000000000702',
      username: 'uat@example.com',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('tok-uat'),
    });

    const pkg = await createDeploymentPackage({
      name: 'Billing Release',
      sourceOrgId: src.id,
      targetOrgId: tgt.id,
      apiVersion: '65.0',
      components: [
        { metadataType: 'ApexClass', fullName: 'OrderController' },
        { metadataType: 'ApexClass', fullName: 'OrderControllerTest' },
        { metadataType: 'ApexClass', fullName: 'TestDataFactory' },
      ],
      packageXml: '<Package/>',
      typesSummary: [{ metadataType: 'ApexClass', count: 3 }],
    });

    const targetRecords = [
      // Referenced unit suite without "Test" suffix, detected by @isTest body + reference
      {
        Name: 'BillingUnitSuite',
        NamespacePrefix: null,
        Status: 'Active',
        Body: '@isTest private class BillingUnitSuite { @isTest static void check() { OrderController.run(); } }',
      },
      // Unrelated local @isTest class in target org
      {
        Name: 'UnrelatedAccountTest',
        NamespacePrefix: null,
        Status: 'Active',
        Body: '@isTest private class UnrelatedAccountTest {}',
      },
      // Helper factory WITHOUT @isTest: must NOT be treated as a runnable test class
      {
        Name: 'TestDataFactory',
        NamespacePrefix: null,
        Status: 'Active',
        Body: 'public class TestDataFactory { public static void make() {} }',
      },
      // Managed package test class: skipped
      {
        Name: 'VendorHelperTest',
        NamespacePrefix: 'vendorns',
        Status: 'Active',
        Body: '@isTest global class VendorHelperTest {}',
      },
    ];

    const sourceRecords = [
      {
        Name: 'OrderController',
        NamespacePrefix: null,
        Status: 'Active',
        Body: 'public class OrderController { public static void run() {} }',
      },
      {
        Name: 'OrderControllerTest',
        NamespacePrefix: null,
        Status: 'Active',
        Body: '@isTest private class OrderControllerTest { @isTest static void ok() { OrderController.run(); } }',
      },
      // Exists only in source org, references OrderController, missing from package & target
      {
        Name: 'OrderEdgeCaseTest',
        NamespacePrefix: null,
        Status: 'Active',
        Body: '@isTest private class OrderEdgeCaseTest { @isTest static void edge() { OrderController.run(); } }',
      },
      {
        Name: 'TestDataFactory',
        NamespacePrefix: null,
        Status: 'Active',
        Body: 'public class TestDataFactory {}',
      },
    ];

    const result = await detectPackageTestClasses(
      {
        packageId: pkg.packageId,
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
      },
      {
        authRunner: async (orgId, fn) =>
          fn({
            instanceUrl:
              orgId === tgt.id
                ? 'https://uat.my.salesforce.com'
                : 'https://src.my.salesforce.com',
            accessToken: orgId === tgt.id ? 'tok-uat' : 'tok-src',
            apiVersion: '65.0',
          }),
        queryToolingFn: async ({ instanceUrl }) => ({
          records: instanceUrl.includes('uat.my.salesforce.com')
            ? targetRecords
            : sourceRecords,
        }),
      }
    );

    assert.equal(result.hasApexInPackage, true);
    assert.equal(result.suggestedTestLevel, 'RunSpecifiedTests');
    assert.equal(result.allPresentCount, 3);
    assert.equal(result.matchedCount, 2);
    // Matched in-package/referenced tests ordered before unrelated org test
    assert.equal(
      result.allPresentCommaSeparated,
      'OrderControllerTest, BillingUnitSuite, UnrelatedAccountTest'
    );
    assert.equal(
      result.matchedCommaSeparated,
      'OrderControllerTest, BillingUnitSuite'
    );
    assert.equal(result.missingSourceTests.length, 1);
    assert.equal(result.missingSourceTests[0].name, 'OrderEdgeCaseTest');

    // Fallback test when Tooling API Body field fails
    const fallbackResult = await detectPackageTestClasses(
      {
        targetOrgId: tgt.id,
        components: [{ metadataType: 'ApexClass', fullName: 'OrderController' }],
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://uat.my.salesforce.com', accessToken: 'tok-uat', apiVersion: '65.0' }),
        queryToolingFn: async ({ soql }) => {
          if (soql.includes('Body')) {
            throw new Error('No such column Body on Entity');
          }
          return {
            records: [
              { Name: 'OrderControllerTest', NamespacePrefix: null, Status: 'Active' },
              { Name: 'HelperUtility', NamespacePrefix: null, Status: 'Active' },
            ],
          };
        },
      }
    );
    assert.equal(fallbackResult.allPresentCommaSeparated, 'OrderControllerTest');
    assert.ok(fallbackResult.warnings.some((w) => w.includes('naming conventions')));

    // REST API validation check for POST /api/deployments/detect-tests
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const badRes = await apiFetch(`http://127.0.0.1:${port}/api/deployments/detect-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ components: [] }),
      });
      assert.equal(badRes.status, 400);

      const okRes = await apiFetch(`http://127.0.0.1:${port}/api/deployments/detect-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetOrgId: tgt.id,
          components: [{ metadataType: 'ApexClass', fullName: 'OrderControllerTest' }],
        }),
      });
      assert.equal(okRes.status, 200);
      const bodyJson = await okRes.json();
      assert.equal(bodyJson.data.hasApexInPackage, true);
      assert.ok(bodyJson.data.allPresentCommaSeparated.includes('OrderControllerTest'));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
