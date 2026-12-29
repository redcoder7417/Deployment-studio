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
  computeXmlChecksum,
  deriveLogicalName,
} from '../src/modules/metadata/metadata.normalizer.js';
import { saveComponentXmlEntries } from '../src/modules/metadata/metadataStore.js';

async function withTempDbEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-inv-avail-'));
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
    await fn({ baseUrl, tempDir });
  } finally {
    server.close();
    closeDatabase();
    env.dataFilePath = origOrgsPath;
    env.dbFilePath = origDbPath;
    env.encryptionKey = origEncryptionKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('DS-004 deriveLogicalName and computeXmlChecksum behave deterministically', () => {
  assert.equal(deriveLogicalName('Flow', 'Lead_Routing-12'), 'Lead_Routing');
  assert.equal(deriveLogicalName('ApexClass', 'Class-1'), 'Class-1');

  const h1 = computeXmlChecksum('<ApexClass>\r\n  <apiVersion>62.0</apiVersion>\r\n</ApexClass>');
  const h2 = computeXmlChecksum('<ApexClass>\n  <apiVersion>62.0</apiVersion>\n</ApexClass>  ');
  assert.equal(h1, h2);
  assert.equal(computeXmlChecksum(null, null), null);
});

test('DS-004 tracks inventory lifecycle (Added/Updated/Deleted), incremental sync, and sync history', async (t) => {
  await withTempDbEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev-org',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D000000000111',
      instanceUrl: 'https://acme-dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-dev'),
    });

    let phase = 1;
    let capturedSoql = '';

    t.mock.method(axios, 'post', async (_url, body) => {
      if (body.includes('<met:describeMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result><metadataObjects><xmlName>ApexClass</xmlName></metadataObjects></result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      if (body.includes('<met:listMetadata>')) {
        if (phase === 1) {
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
              <result><id>01p1</id><fullName>ClassA</fullName><lastModifiedDate>2026-12-01T10:00:00.000Z</lastModifiedDate></result>
              <result><id>01p2</id><fullName>ClassB</fullName><lastModifiedDate>2026-12-01T10:00:00.000Z</lastModifiedDate></result>
            </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }
        // Phase 2: ClassA unchanged, ClassB removed/deleted, ClassC added
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
            <result><id>01p1</id><fullName>ClassA</fullName><lastModifiedDate>2026-12-01T10:00:00.000Z</lastModifiedDate></result>
            <result><id>01p3</id><fullName>ClassC</fullName><lastModifiedDate>2026-12-15T10:00:00.000Z</lastModifiedDate></result>
          </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      throw new Error('Unexpected POST');
    });

    t.mock.method(axios, 'get', async (url) => {
      if (url.includes('/tooling/sobjects/ApexClass/describe')) {
        return {
          data: {
            name: 'ApexClass',
            queryable: true,
            fields: [
              { name: 'Id' },
              { name: 'Name' },
              { name: 'ApiVersion' },
              { name: 'Status' },
              { name: 'LastModifiedDate' },
            ],
          },
        };
      }
      if (url.includes('/tooling/query')) {
        capturedSoql = decodeURIComponent(url.split('?q=')[1] || '');
        if (phase === 1) {
          return {
            data: {
              done: true,
              totalSize: 2,
              records: [
                { Id: '01p1', Name: 'ClassA', ApiVersion: 62, Status: 'Active', LastModifiedDate: '2026-12-01T10:00:00.000Z' },
                { Id: '01p2', Name: 'ClassB', ApiVersion: 61, Status: 'Active', LastModifiedDate: '2026-12-01T10:00:00.000Z' },
              ],
            },
          };
        }
        return {
          data: {
            done: true,
            totalSize: 1,
            records: [
              { Id: '01p3', Name: 'ClassC', ApiVersion: 62, Status: 'Active', LastModifiedDate: '2026-12-15T10:00:00.000Z' },
            ],
          },
        };
      }
      throw new Error(`Unexpected GET: ${url}`);
    });

    // Phase 1: Initial full sync
    const res1 = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=ApexClass`
    );
    assert.equal(res1.status, 200);
    const body1 = await res1.json();
    assert.equal(body1.data.count, 2);
    assert.equal(body1.data.syncStats.addedCount, 2);
    assert.equal(body1.data.syncStats.syncMode, 'full');

    // Phase 2: Incremental refresh
    phase = 2;
    const res2 = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=ApexClass&refresh=true&refreshMode=incremental`
    );
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.match(capturedSoql, /WHERE LastModifiedDate >=/);
    assert.equal(body2.data.syncStats.syncMode, 'incremental');
    assert.equal(body2.data.syncStats.addedCount, 1);
    assert.equal(body2.data.syncStats.deletedCount, 1);
    assert.equal(body2.data.syncStats.unchangedCount, 1);
    assert.equal(body2.data.count, 2); // ClassA, ClassC active

    // ClassA preserved its cached Tooling ApiVersion even though incremental Tooling query didn't re-return it
    const classA = body2.data.components.find((c) => c.fullName === 'ClassA');
    assert.equal(classA.apiVersion, 62);

    // includeDeleted=true surfaces ClassB with inventoryState: 'Deleted'
    const resDel = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=ApexClass&includeDeleted=true`
    );
    const bodyDel = await resDel.json();
    const classB = bodyDel.data.components.find((c) => c.fullName === 'ClassB');
    assert.equal(classB.inventoryState, 'Deleted');
    assert.ok(classB.deletedAt);

    // History endpoint returns both syncs
    const histRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/history?type=ApexClass`
    );
    assert.equal(histRes.status, 200);
    const histBody = await histRes.json();
    assert.equal(histBody.data.length, 2);
    assert.equal(histBody.data[0].syncMode, 'incremental');
    assert.equal(histBody.data[1].syncMode, 'full');
  });
});

test('DS-004 cross-org availability checks both orgs, matches Flow versions, compares XML checksums, and isolates org failures', async (t) => {
  await withTempDbEnv(async ({ baseUrl }) => {
    const sourceOrg = await createOrganizationRecord({
      name: 'Dev Org',
      alias: 'dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D111',
      instanceUrl: 'https://acme-dev.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-source'),
    });

    const targetOrg = await createOrganizationRecord({
      name: 'UAT Org',
      alias: 'uat',
      environmentType: 'Sandbox',
      username: 'uat@acme.com',
      organizationId: '00D222',
      instanceUrl: 'https://acme--uat.sandbox.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('tok-target'),
    });

    let failTargetFlow = false;

    t.mock.method(axios, 'post', async (url, body) => {
      const isSource = url.includes('acme-dev');

      if (body.includes('<met:describeMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
            <metadataObjects><xmlName>ApexClass</xmlName></metadataObjects>
            <metadataObjects><xmlName>Flow</xmlName></metadataObjects>
            <metadataObjects><xmlName>CustomField</xmlName></metadataObjects>
          </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (body.includes('<met:listMetadata>')) {
        if (body.includes('<met:type>ApexClass</met:type>')) {
          return {
            data: isSource
              ? `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                  <result><id>01pS1</id><fullName>SharedService</fullName><lastModifiedDate>2026-12-10T10:00:00.000Z</lastModifiedDate></result>
                  <result><id>01pS2</id><fullName>DevOnlyHelper</fullName><lastModifiedDate>2026-12-12T10:00:00.000Z</lastModifiedDate></result>
                </listMetadataResponse></soapenv:Body></soapenv:Envelope>`
              : `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                  <result><id>01pT1</id><fullName>SharedService</fullName><lastModifiedDate>2026-12-09T10:00:00.000Z</lastModifiedDate></result>
                  <result><id>01pT2</id><fullName>UatOnlyLegacy</fullName><lastModifiedDate>2026-12-01T10:00:00.000Z</lastModifiedDate></result>
                </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }

        if (body.includes('<met:type>Flow</met:type>')) {
          if (!isSource && failTargetFlow) {
            return {
              data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>sf:INSUFFICIENT_ACCESS</faultcode><faultstring>No Flow access</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
            };
          }
          return {
            data: isSource
              ? `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                  <result><id>301S1</id><fullName>Lead_Routing-4</fullName></result>
                </listMetadataResponse></soapenv:Body></soapenv:Envelope>`
              : `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
                  <result><id>301T1</id><fullName>Lead_Routing-2</fullName></result>
                </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }

        if (body.includes('<met:type>CustomField</met:type>')) {
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse/></soapenv:Body></soapenv:Envelope>`,
          };
        }
      }

      throw new Error(`Unexpected POST: ${url}`);
    });

    t.mock.method(axios, 'get', async () => {
      throw new Error('Tooling optional skip');
    });

    // Seed matching XML checksums for SharedService in both orgs
    await saveComponentXmlEntries(sourceOrg.id, 'ApexClass', [
      {
        fullName: 'SharedService',
        retrievedAt: '2026-12-16T00:00:00.000Z',
        primaryFileName: 'classes/SharedService.cls',
        xml: 'public class SharedService {}',
      },
    ]);
    await saveComponentXmlEntries(targetOrg.id, 'ApexClass', [
      {
        fullName: 'SharedService',
        retrievedAt: '2026-12-16T00:00:00.000Z',
        primaryFileName: 'classes/SharedService.cls',
        xml: 'public class SharedService {}',
      },
    ]);

    const availRes = await apiFetch(`${baseUrl}/metadata/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        components: [
          { metadataType: 'ApexClass', fullName: 'SharedService' },
          { metadataType: 'ApexClass', fullName: 'DevOnlyHelper' },
          { metadataType: 'ApexClass', fullName: 'UatOnlyLegacy' },
          { metadataType: 'Flow', fullName: 'Lead_Routing-4' },
          { metadataType: 'CustomField', fullName: 'Account.Name' },
        ],
      }),
    });

    assert.equal(availRes.status, 200);
    const body = await availRes.json();
    assert.equal(body.data.summary.availableInBoth, 2); // SharedService + Lead_Routing
    assert.equal(body.data.summary.sourceOnly, 1);
    assert.equal(body.data.summary.targetOnly, 1);
    assert.equal(body.data.summary.missingInBoth, 1);

    const byName = new Map(body.data.results.map((r) => [r.fullName, r]));
    assert.equal(byName.get('SharedService').availabilityStatus, 'AVAILABLE_IN_BOTH');
    assert.equal(byName.get('SharedService').xmlComparison, 'IDENTICAL_XML');
    assert.equal(byName.get('DevOnlyHelper').availabilityStatus, 'SOURCE_ONLY');
    assert.equal(byName.get('UatOnlyLegacy').availabilityStatus, 'TARGET_ONLY');
    assert.equal(byName.get('Lead_Routing-4').availabilityStatus, 'AVAILABLE_IN_BOTH');
    assert.match(byName.get('Lead_Routing-4').notes[0], /Lead_Routing-2/);
    assert.match(byName.get('Account.Name').notes[0], /Standard Salesforce field/);

    // Partial failure: Target Flow throws 403 -> status must be UNVERIFIED, not Missing!
    failTargetFlow = true;
    const partialRes = await apiFetch(`${baseUrl}/metadata/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: targetOrg.id,
        refresh: true,
        components: [{ metadataType: 'Flow', fullName: 'Lead_Routing-4' }],
      }),
    });
    assert.equal(partialRes.status, 200);
    const partialBody = await partialRes.json();
    assert.equal(partialBody.data.results[0].availabilityStatus, 'UNVERIFIED');
    assert.equal(partialBody.data.results[0].source.exists, true);
    assert.equal(partialBody.data.results[0].target.verified, false);
    assert.match(partialBody.data.results[0].target.error, /No Flow access/);

    // Same org validation
    const sameOrgRes = await apiFetch(`${baseUrl}/metadata/availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: sourceOrg.id,
        targetOrgId: sourceOrg.id,
        components: [{ metadataType: 'ApexClass', fullName: 'SharedService' }],
      }),
    });
    assert.equal(sameOrgRes.status, 400);
  });
});
