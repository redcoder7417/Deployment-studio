import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import axios from 'axios';
import JSZip from 'jszip';

import env from '../src/config/env.js';
import { apiFetch } from './testAuth.js';
import { closeDatabase } from '../src/config/database.js';
import app from '../src/app.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import {
  compareTypeInventories,
  computeLineDiff,
} from '../src/modules/comparison/comparison.engine.js';

async function withTempComparisonEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-cmp-test-'));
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

test('comparison.engine classifies Added, Modified, Deleted, Unchanged and computes line diffs', () => {
  const results = compareTypeInventories({
    metadataType: 'ApexClass',
    sourceComponents: [
      {
        fullName: 'NewClass',
        metadataType: 'ApexClass',
        apiVersion: 62,
        status: 'Active',
        inventoryState: 'Active',
      },
      {
        fullName: 'SameXmlClass',
        metadataType: 'ApexClass',
        apiVersion: 62,
        status: 'Active',
        xmlChecksum: 'abc123',
        inventoryState: 'Active',
      },
      {
        fullName: 'ChangedXmlClass',
        metadataType: 'ApexClass',
        apiVersion: 62,
        status: 'Active',
        xmlChecksum: 'srcHash',
        inventoryState: 'Active',
      },
    ],
    targetComponents: [
      {
        fullName: 'SameXmlClass',
        metadataType: 'ApexClass',
        apiVersion: 62,
        status: 'Active',
        xmlChecksum: 'abc123',
        inventoryState: 'Active',
      },
      {
        fullName: 'ChangedXmlClass',
        metadataType: 'ApexClass',
        apiVersion: 61,
        status: 'Active',
        xmlChecksum: 'tgtHash',
        inventoryState: 'Active',
      },
      {
        fullName: 'LegacyClass',
        metadataType: 'ApexClass',
        apiVersion: 58,
        status: 'Active',
        inventoryState: 'Active',
      },
    ],
  });

  const byName = new Map(results.map((r) => [r.fullName, r]));
  assert.equal(byName.get('NewClass').changeType, 'Added');
  assert.equal(byName.get('SameXmlClass').changeType, 'Unchanged');
  assert.equal(byName.get('SameXmlClass').comparisonBasis, 'xml_checksum');
  assert.equal(byName.get('ChangedXmlClass').changeType, 'Modified');
  assert.equal(byName.get('LegacyClass').changeType, 'Deleted');

  const diff = computeLineDiff('line1\nline2-new\nline3', 'line1\nline2-old\nline3');
  assert.equal(diff.identical, false);
  assert.equal(diff.stats.addedLines, 1);
  assert.equal(diff.stats.removedLines, 1);
  assert.equal(diff.stats.unchangedLines, 2);
});

test('DS-005 REST API runs org comparison, handles unsupported types, persists runs, and performs component-level XML diff', async (t) => {
  await withTempComparisonEnv(async ({ baseUrl }) => {
    const sourceOrg = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D111',
      instanceUrl: 'https://acme-dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-src'),
    });

    const targetOrg = await createOrganizationRecord({
      name: 'UAT Org',
      alias: 'uat',
      environmentType: 'Sandbox',
      username: 'uat@acme.com',
      organizationId: '00D222',
      instanceUrl: 'https://acme--uat.sandbox.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-tgt'),
    });

    const srcZip = new JSZip();
    srcZip.file('classes/AccountService.cls', 'public class AccountService {\n  Integer v = 2;\n}');
    const srcZipB64 = await srcZip.generateAsync({ type: 'base64' });

    const tgtZip = new JSZip();
    tgtZip.file('classes/AccountService.cls', 'public class AccountService {\n  Integer v = 1;\n}');
    const tgtZipB64 = await tgtZip.generateAsync({ type: 'base64' });

    t.mock.method(axios, 'post', async (url, body) => {
      const isSource = url.includes('acme-dev');

      if (body.includes('<met:describeMetadata>')) {
        // Flow unsupported in target org to verify graceful handling
        return {
          data: isSource
            ? `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
                <metadataObjects><xmlName>ApexClass</xmlName></metadataObjects>
                <metadataObjects><xmlName>Flow</xmlName></metadataObjects>
              </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`
            : `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
                <metadataObjects><xmlName>ApexClass</xmlName></metadataObjects>
              </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (body.includes('<met:listMetadata>')) {
        return {
          data: isSource
            ? `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                <result><id>01pS1</id><fullName>AccountService</fullName><lastModifiedDate>2026-12-16T08:00:00.000Z</lastModifiedDate></result>
                <result><id>01pS2</id><fullName>NewDevHelper</fullName><lastModifiedDate>2026-12-16T08:00:00.000Z</lastModifiedDate></result>
              </listMetadataResponse></soapenv:Body></soapenv:Envelope>`
            : `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                <result><id>01pT1</id><fullName>AccountService</fullName><lastModifiedDate>2026-12-10T08:00:00.000Z</lastModifiedDate></result>
                <result><id>01pT2</id><fullName>DeprecatedUtil</fullName><lastModifiedDate>2026-11-01T08:00:00.000Z</lastModifiedDate></result>
              </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (body.includes('<met:retrieve>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><retrieveResponse><result><id>${
            isSource ? '09SS1' : '09ST1'
          }</id><done>false</done></result></retrieveResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (body.includes('<met:checkRetrieveStatus>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><checkRetrieveStatusResponse><result><id>${
            isSource ? '09SS1' : '09ST1'
          }</id><done>true</done><success>true</success><status>Succeeded</status><zipFile>${
            isSource ? srcZipB64 : tgtZipB64
          }</zipFile></result></checkRetrieveStatusResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      throw new Error(`Unexpected POST: ${url}`);
    });

    t.mock.method(axios, 'get', async () => {
      throw new Error('Tooling skipped');
    });

    // 1. Run comparison for ApexClass + Flow (Flow unsupported in target)
    const runRes = await apiFetch(`${baseUrl}/comparisons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        metadataTypes: ['ApexClass', 'Flow'],
      }),
    });
    assert.equal(runRes.status, 201);
    const runBody = await runRes.json();
    const cmp = runBody.data;
    assert.equal(cmp.status, 'Completed with Warnings');
    assert.equal(cmp.unsupportedTypes.length, 1);
    assert.equal(cmp.unsupportedTypes[0].metadataType, 'Flow');
    assert.equal(cmp.summary.added, 1);
    assert.equal(cmp.summary.modified, 1);
    assert.equal(cmp.summary.deleted, 1);
    assert.equal(cmp.summary.totalCompared, 3);

    // 2. List saved comparisons
    const listRes = await apiFetch(`${baseUrl}/comparisons`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.length, 1);

    // 3. Get filtered comparison details
    const detailRes = await apiFetch(
      `${baseUrl}/comparisons/${cmp.comparisonId}?changeType=Added`
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.data.items.length, 1);
    assert.equal(detailBody.data.items[0].fullName, 'NewDevHelper');

    // 4. Component-level XML diff
    const compDiffRes = await apiFetch(`${baseUrl}/comparisons/component`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        metadataType: 'ApexClass',
        fullName: 'AccountService',
      }),
    });
    assert.equal(compDiffRes.status, 200);
    const compDiffBody = await compDiffRes.json();
    assert.equal(compDiffBody.data.changeType, 'Modified');
    assert.equal(compDiffBody.data.comparisonBasis, 'xml_content');
    assert.equal(compDiffBody.data.xmlComparison, 'DIFFERENT_XML');
    assert.equal(compDiffBody.data.diff.stats.addedLines, 1);
    assert.equal(compDiffBody.data.diff.stats.removedLines, 1);

    // 4b. Export comparison results (CSV and JSON)
    const csvRes = await apiFetch(
      `${baseUrl}/comparisons/${cmp.comparisonId}/export?format=csv`
    );
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type') || '', /text\/csv/);
    const csvText = await csvRes.text();
    assert.match(csvText, /Metadata Type,Component API Name,Change Type/);
    assert.match(csvText, /AccountService/);

    const jsonRes = await apiFetch(
      `${baseUrl}/comparisons/${cmp.comparisonId}/export?format=json&changeType=Added`
    );
    assert.equal(jsonRes.status, 200);
    const jsonExported = JSON.parse(await jsonRes.text());
    assert.equal(jsonExported.items.length, 1);

    const badFormatRes = await apiFetch(
      `${baseUrl}/comparisons/${cmp.comparisonId}/export?format=xml`
    );
    assert.equal(badFormatRes.status, 400);

    // 5. Validation & delete
    const sameOrgRes = await apiFetch(`${baseUrl}/comparisons`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: sourceOrg.id,
      }),
    });
    assert.equal(sameOrgRes.status, 400);

    const delRes = await apiFetch(`${baseUrl}/comparisons/${cmp.comparisonId}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const missingRes = await apiFetch(`${baseUrl}/comparisons/${cmp.comparisonId}`);
    assert.equal(missingRes.status, 404);
  });
});
