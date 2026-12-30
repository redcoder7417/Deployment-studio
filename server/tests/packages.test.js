import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import env from '../src/config/env.js';
import { apiFetch } from './testAuth.js';
import { closeDatabase } from '../src/config/database.js';
import app from '../src/app.js';
import { saveComparisonRun } from '../src/modules/comparison/comparison.store.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { generatePackageXml } from '../src/modules/packages/packageXml.generator.js';
import { parsePackageXml } from '../src/modules/packages/packageXml.parser.js';
import { validateManifestRequest } from '../src/modules/packages/package.validator.js';

async function withTempPkgEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-pkg-test-'));
  const origOrgsPath = env.dataFilePath;
  const origDbPath = env.dbFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.encryptionKey = env.encryptionKey || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  closeDatabase();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    await fn({ baseUrl });
  } finally {
    server.close();
    closeDatabase();
    env.dataFilePath = origOrgsPath;
    env.dbFilePath = origDbPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('packageXml.generator builds sorted, escaped package.xml and validator deduplicates components', () => {
  const validated = validateManifestRequest({
    apiVersion: '62.0',
    components: [
      { metadataType: 'Flow', fullName: 'Lead_Routing-2' },
      { metadataType: 'ApexClass', fullName: 'ZebraService' },
      { metadataType: 'ApexClass', fullName: 'AccountController' },
      { metadataType: 'ApexClass', fullName: 'accountcontroller' }, // duplicate
    ],
  });

  assert.equal(validated.duplicatesRemoved, 1);
  assert.equal(validated.components.length, 3);

  const { packageXml, typesSummary } = generatePackageXml({
    components: validated.components,
    apiVersion: validated.apiVersion,
  });

  assert.deepEqual(typesSummary, [
    { metadataType: 'ApexClass', count: 2 },
    { metadataType: 'Flow', count: 1 },
  ]);
  assert.match(packageXml, /<Package xmlns="http:\/\/soap\.sforce\.com\/2006\/04\/metadata">/);
  assert.match(packageXml, /<members>AccountController<\/members>\n\s+<members>ZebraService<\/members>/);
  assert.match(packageXml, /<version>62\.0<\/version>/);

  assert.throws(() => validateManifestRequest({ apiVersion: 'bad', components: [{ metadataType: 'ApexClass', fullName: 'A' }] }));
  assert.throws(() => validateManifestRequest({ apiVersion: '62.0', components: [] }));
});

test('DS-007 package REST endpoints return config, generate manifest, and import from comparison', async () => {
  await withTempPkgEnv(async ({ baseUrl }) => {
    const configRes = await apiFetch(`${baseUrl}/packages/config`);
    assert.equal(configRes.status, 200);
    const configBody = await configRes.json();
    assert.ok(configBody.data.defaultApiVersion);
    assert.ok(configBody.data.metadataTypes.length >= 70);

    const manifestRes = await apiFetch(`${baseUrl}/packages/manifest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiVersion: '61.0',
        components: [
          { metadataType: 'ApexClass', fullName: 'BillingSync' },
          { metadataType: 'ApexClass', fullName: 'BillingSync' },
          { metadataType: 'CustomObject', fullName: 'Invoice__c' },
        ],
      }),
    });
    assert.equal(manifestRes.status, 200);
    const manifestBody = await manifestRes.json();
    assert.equal(manifestBody.data.totalComponents, 2);
    assert.equal(manifestBody.data.duplicatesRemoved, 1);
    assert.match(manifestBody.data.packageXml, /<version>61\.0<\/version>/);

    // Save a comparison run and build a package from it
    const savedCmp = await saveComparisonRun({
      sourceOrg: { id: 'org-src', name: 'Dev Org', alias: 'dev' },
      targetOrg: { id: 'org-tgt', name: 'UAT Org', alias: 'uat' },
      metadataTypes: ['ApexClass', 'CustomObject'],
      comparisonMode: 'inventory',
      status: 'Completed',
      summary: { totalCompared: 4, added: 1, modified: 1, deleted: 1, unchanged: 1 },
      startedAt: '2026-12-16T09:00:00.000Z',
      completedAt: '2026-12-16T09:00:05.000Z',
      items: [
        {
          metadataType: 'ApexClass',
          fullName: 'NewFeature',
          logicalName: 'NewFeature',
          changeType: 'Added',
          comparisonBasis: 'presence',
          sourceExists: true,
          targetExists: false,
        },
        {
          metadataType: 'CustomObject',
          fullName: 'Invoice__c',
          logicalName: 'Invoice__c',
          changeType: 'Modified',
          comparisonBasis: 'normalized_metadata',
          sourceExists: true,
          targetExists: true,
        },
        {
          metadataType: 'ApexClass',
          fullName: 'OldClass',
          logicalName: 'OldClass',
          changeType: 'Deleted',
          comparisonBasis: 'presence',
          sourceExists: false,
          targetExists: true,
        },
        {
          metadataType: 'ApexClass',
          fullName: 'SameClass',
          logicalName: 'SameClass',
          changeType: 'Unchanged',
          comparisonBasis: 'normalized_metadata',
          sourceExists: true,
          targetExists: true,
        },
      ],
    });

    const fromCmpRes = await apiFetch(`${baseUrl}/packages/from-comparison`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        comparisonId: savedCmp.comparisonId,
        changeTypes: ['Added', 'Modified'],
        apiVersion: '62.0',
      }),
    });
    assert.equal(fromCmpRes.status, 200);
    const fromCmpBody = await fromCmpRes.json();
    assert.equal(fromCmpBody.data.totalComponents, 2);
    assert.match(fromCmpBody.data.packageXml, /<members>NewFeature<\/members>/);
    assert.match(fromCmpBody.data.packageXml, /<members>Invoice__c<\/members>/);
    assert.doesNotMatch(fromCmpBody.data.packageXml, /OldClass/);
    assert.doesNotMatch(fromCmpBody.data.packageXml, /SameClass/);

    const missingCmpRes = await apiFetch(`${baseUrl}/packages/from-comparison`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comparisonId: 'cmp-missing' }),
    });
    assert.equal(missingCmpRes.status, 404);
  });
});

test('DS-008 parsePackageXml parses valid manifests and rejects malformed or wildcard XML', () => {
  const parsed = parsePackageXml(`<?xml version="1.0" encoding="UTF-8"?>
    <Package xmlns="http://soap.sforce.com/2006/04/metadata">
      <types>
        <members>AccountController</members>
        <members>AccountController</members>
        <name>ApexClass</name>
      </types>
      <version>62.0</version>
    </Package>`);

  assert.equal(parsed.apiVersion, '62.0');
  assert.equal(parsed.duplicatesRemoved, 1);
  assert.equal(parsed.components.length, 1);

  assert.throws(
    () => parsePackageXml('<Package><types><members>*</members><name>ApexClass</name></types><version>62.0</version></Package>'),
    (e) => e.code === 'WILDCARD_NOT_SUPPORTED'
  );
  assert.throws(() => parsePackageXml('<NotAPackage/>'), (e) => e.statusCode === 400);
});

test('DS-008 package management CRUD, versioning, restore, import, export, and validation', async () => {
  await withTempPkgEnv(async ({ baseUrl }) => {
    const srcOrg = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D111',
      instanceUrl: 'https://acme-dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-1'),
    });
    const tgtOrg = await createOrganizationRecord({
      name: 'UAT Org',
      alias: 'uat',
      environmentType: 'Sandbox',
      username: 'uat@acme.com',
      organizationId: '00D222',
      instanceUrl: 'https://acme--uat.sandbox.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-2'),
    });

    // 1. Create package v1
    const createRes = await apiFetch(`${baseUrl}/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sprint 25 Release',
        description: 'Billing apex & object updates',
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        apiVersion: '62.0',
        components: [
          { metadataType: 'ApexClass', fullName: 'BillingService' },
        ],
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()).data;
    assert.equal(created.currentVersion, 1);
    assert.equal(created.sourceOrg.alias, 'dev');
    assert.equal(created.targetOrg.alias, 'uat');

    // 2. Edit package -> creates v2
    const updateRes = await apiFetch(`${baseUrl}/packages/${created.packageId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sprint 25 Release',
        description: 'Added trigger handler',
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        apiVersion: '62.0',
        components: [
          { metadataType: 'ApexClass', fullName: 'BillingService' },
          { metadataType: 'ApexTrigger', fullName: 'InvoiceTrigger' },
        ],
        changeNote: 'Added InvoiceTrigger',
      }),
    });
    assert.equal(updateRes.status, 200);
    const updated = (await updateRes.json()).data;
    assert.equal(updated.currentVersion, 2);
    assert.equal(updated.componentCount, 2);

    // 3. List versions (with delta diff), check no-op guard, & restore v1 -> creates v3
    const versRes = await apiFetch(`${baseUrl}/packages/${created.packageId}/versions`);
    assert.equal(versRes.status, 200);
    const versBody = await versRes.json();
    assert.equal(versBody.data.length, 2);
    assert.equal(versBody.data[0].versionNumber, 2);
    assert.equal(versBody.data[0].diff.addedCount, 1);
    assert.equal(versBody.data[0].diff.removedCount, 0);
    assert.equal(versBody.data[0].diff.addedComponents[0].fullName, 'InvoiceTrigger');

    // No-op edit without changeNote does not create duplicate empty version
    const noopRes = await apiFetch(`${baseUrl}/packages/${created.packageId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Sprint 25 Release',
        description: 'Added trigger handler',
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        apiVersion: '62.0',
        components: [
          { metadataType: 'ApexClass', fullName: 'BillingService' },
          { metadataType: 'ApexTrigger', fullName: 'InvoiceTrigger' },
        ],
      }),
    });
    assert.equal(noopRes.status, 200);
    const noopBody = (await noopRes.json()).data;
    assert.equal(noopBody.currentVersion, 2);
    assert.equal(noopBody.unchanged, true);

    const restoreRes = await apiFetch(
      `${baseUrl}/packages/${created.packageId}/versions/1/restore`,
      { method: 'POST' }
    );
    assert.equal(restoreRes.status, 200);
    const restored = (await restoreRes.json()).data;
    assert.equal(restored.currentVersion, 3);
    assert.equal(restored.componentCount, 1);

    // 4. Export v2 as XML and v3 as JSON
    const expXmlRes = await apiFetch(
      `${baseUrl}/packages/${created.packageId}/export?format=xml&version=2`
    );
    assert.equal(expXmlRes.status, 200);
    const expXmlText = await expXmlRes.text();
    assert.match(expXmlText, /<members>InvoiceTrigger<\/members>/);

    const expJsonRes = await apiFetch(
      `${baseUrl}/packages/${created.packageId}/export?format=json`
    );
    assert.equal(expJsonRes.status, 200);
    const expJson = JSON.parse(await expJsonRes.text());
    assert.equal(expJson.activeVersion, 3);

    // 5. Importing package.xml without user-typed title must fail (no Imported Package default)
    const missingTitleImport = await apiFetch(`${baseUrl}/packages/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        save: false,
        xml: expXmlText,
      }),
    });
    assert.equal(missingTitleImport.status, 400);
    assert.equal((await missingTitleImport.json()).code, 'INVALID_PACKAGE_NAME');

    // Import package.xml with user-typed title and save directly
    const importRes = await apiFetch(`${baseUrl}/packages/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        save: true,
        name: 'Imported Manifest',
        xml: expXmlText,
      }),
    });
    assert.equal(importRes.status, 201);
    const importBody = await importRes.json();
    assert.equal(importBody.data.package.componentCount, 2);

    // 6. Validate package structure
    const valRes = await apiFetch(`${baseUrl}/packages/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiVersion: '62.0',
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        components: [{ metadataType: 'ApexClass', fullName: 'BillingService' }],
      }),
    });
    assert.equal(valRes.status, 200);
    assert.equal((await valRes.json()).data.valid, true);

    // 7. List & delete package
    const listRes = await apiFetch(`${baseUrl}/packages`);
    assert.equal((await listRes.json()).data.length, 2);

    const delRes = await apiFetch(`${baseUrl}/packages/${created.packageId}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const missingRes = await apiFetch(`${baseUrl}/packages/${created.packageId}`);
    assert.equal(missingRes.status, 404);
  });
});
