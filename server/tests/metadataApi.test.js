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

async function withMockedTestEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-meta-api-'));
  const origPath = env.dataFilePath;
  const origEncryptionKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.encryptionKey = env.encryptionKey || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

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

test('Metadata REST API endpoints handle discovery, listing, tooling fallback, retrieve, status, and errors', async (t) => {
  await withMockedTestEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Mock Dev Org',
      alias: 'mock-dev',
      environmentType: 'Development',
      username: 'dev@acme.com',
      organizationId: '00D000000000123',
      instanceUrl: 'https://acme.my.salesforce.com',
      loginBaseUrl: 'https://login.salesforce.com',
      connectionMethod: 'OAuth 2.0 Web Flow',
      encryptedAccessToken: encryptSecret('expired-or-valid-token'),
      encryptedRefreshToken: encryptSecret('valid-refresh-token'),
    });

    const zip = new JSZip();
    zip.file('classes/AccountService.cls', 'public with sharing class AccountService {}');
    zip.file(
      'classes/AccountService.cls-meta.xml',
      '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>62.0</apiVersion></ApexClass>'
    );
    const zipBase64 = await zip.generateAsync({ type: 'base64' });

    let simulateToolingFailure = false;
    let simulateExpiredOnce = true;

    t.mock.method(axios, 'post', async (url, body) => {
      if (url.includes('/services/oauth2/token')) {
        return {
          data: {
            access_token: 'refreshed-access-token',
            instance_url: 'https://acme.my.salesforce.com',
          },
        };
      }

      if (typeof body === 'string' && body.includes('<met:describeMetadata>')) {
        if (simulateExpiredOnce) {
          simulateExpiredOnce = false;
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><soapenv:Fault><faultcode>sf:INVALID_SESSION_ID</faultcode><faultstring>Session expired</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
          };
        }
        return {
          data: `
            <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
              <soapenv:Body>
                <describeMetadataResponse>
                  <result>
                    <metadataObjects><xmlName>ApexClass</xmlName><directoryName>classes</directoryName></metadataObjects>
                    <metadataObjects><xmlName>ApexTrigger</xmlName><directoryName>triggers</directoryName></metadataObjects>
                    <metadataObjects><xmlName>CustomObject</xmlName><directoryName>objects</directoryName></metadataObjects>
                    <metadataObjects><xmlName>CustomField</xmlName><directoryName>objects</directoryName></metadataObjects>
                    <metadataObjects><xmlName>Flow</xmlName><directoryName>flows</directoryName></metadataObjects>
                    <metadataObjects><xmlName>PermissionSet</xmlName><directoryName>permissionsets</directoryName></metadataObjects>
                  </result>
                </describeMetadataResponse>
              </soapenv:Body>
            </soapenv:Envelope>`,
        };
      }

      if (typeof body === 'string' && body.includes('<met:listMetadata>')) {
        return {
          data: `
            <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
              <soapenv:Body>
                <listMetadataResponse>
                  <result>
                    <id>01p0000001</id>
                    <fullName>AccountService</fullName>
                    <fileName>classes/AccountService.cls</fileName>
                    <type>ApexClass</type>
                    <lastModifiedDate>2026-12-15T12:00:00.000Z</lastModifiedDate>
                    <lastModifiedByName>Eleanor Vance</lastModifiedByName>
                  </result>
                </listMetadataResponse>
              </soapenv:Body>
            </soapenv:Envelope>`,
        };
      }

      if (typeof body === 'string' && body.includes('<met:retrieve>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><retrieveResponse><result><id>09S000999</id><done>false</done></result></retrieveResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (typeof body === 'string' && body.includes('<met:checkRetrieveStatus>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><checkRetrieveStatusResponse><result><id>09S000999</id><done>true</done><success>true</success><status>Succeeded</status><zipFile>${zipBase64}</zipFile></result></checkRetrieveStatusResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      throw new Error(`Unexpected POST in test: ${url}`);
    });

    t.mock.method(axios, 'get', async (url) => {
      if (simulateToolingFailure) {
        const err = new Error('Forbidden');
        err.response = {
          status: 403,
          data: [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'No Tooling access' }],
        };
        throw err;
      }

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
              { name: 'NamespacePrefix' },
              { name: 'LastModifiedDate' },
            ],
          },
        };
      }

      if (url.includes('/tooling/query')) {
        return {
          data: {
            done: true,
            totalSize: 1,
            records: [
              {
                Id: '01p0000001',
                Name: 'AccountService',
                ApiVersion: 62,
                Status: 'Active',
                NamespacePrefix: null,
              },
            ],
          },
        };
      }

      throw new Error(`Unexpected GET in test: ${url}`);
    });

    // 1. Discover metadata types (also exercises expired token auto-refresh)
    const typesRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/types`
    );
    assert.equal(typesRes.status, 200);
    const typesBody = await typesRes.json();
    assert.equal(typesBody.success, true);
    assert.ok(typesBody.data.length >= 90);
    assert.equal(typesBody.data.filter((t) => t.supported).length, 15);
    assert.equal(typesBody.data[0].supported, true);

    // 1b. Metadata catalog endpoint
    const catalogRes = await apiFetch(`${baseUrl}/metadata/catalog`);
    assert.equal(catalogRes.status, 200);
    const catalogBody = await catalogRes.json();
    assert.ok(catalogBody.data.categories.length >= 8);
    assert.ok(catalogBody.data.types.some((t) => t.name === 'LightningComponentBundle'));
    assert.ok(catalogBody.data.types.some((t) => t.name === 'GenAiPlanner'));
    assert.ok(catalogBody.data.types.some((t) => t.name === 'GenAiPromptTemplate'));
    assert.ok(catalogBody.data.types.some((t) => t.name === 'WaveDashboard'));
    assert.ok(catalogBody.data.types.some((t) => t.name === 'AnalyticsDashboard'));

    // 2. List ApexClass components with Tooling enrichment
    const listRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=ApexClass`
    );
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.count, 1);
    assert.equal(listBody.data.source, 'Metadata API + Tooling API');
    assert.equal(listBody.data.components[0].fullName, 'AccountService');
    assert.equal(listBody.data.components[0].apiVersion, 62);

    // 3. Tooling API failure still preserves Metadata API results on refresh
    simulateToolingFailure = true;
    const degradedRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=ApexClass&refresh=true`
    );
    assert.equal(degradedRes.status, 200);
    const degradedBody = await degradedRes.json();
    assert.equal(degradedBody.data.count, 1);
    assert.equal(degradedBody.data.source, 'Metadata API');
    assert.equal(degradedBody.data.warnings.length, 1);

    // 4. Retrieve component XML synchronously & inspect job status
    const retrieveRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/retrieve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          metadataType: 'ApexClass',
          fullNames: ['AccountService'],
        }),
      }
    );
    assert.equal(retrieveRes.status, 200);
    const retrieveBody = await retrieveRes.json();
    assert.equal(retrieveBody.data.job.status, 'Completed');
    assert.match(
      retrieveBody.data.components[0].xml,
      /public with sharing class AccountService/
    );

    const jobId = retrieveBody.data.job.jobId;
    const jobRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/retrieve/${jobId}`
    );
    assert.equal(jobRes.status, 200);
    const jobBody = await jobRes.json();
    assert.equal(jobBody.data.status, 'Completed');

    // 5. Get component details (includes cached XML)
    const detailRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components/ApexClass/AccountService`
    );
    assert.equal(detailRes.status, 200);
    const detailBody = await detailRes.json();
    assert.equal(detailBody.data.hasXml, true);
    assert.match(detailBody.data.metaXml, /<apiVersion>62\.0<\/apiVersion>/);

    // 6. Error handling: invalid orgId, unsupported type, missing params
    const notFoundRes = await apiFetch(
      `${baseUrl}/organizations/missing-org/metadata/types`
    );
    assert.equal(notFoundRes.status, 404);

    const unsupportedRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=UnknownType`
    );
    assert.equal(unsupportedRes.status, 400);

    const missingTypeRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components`
    );
    assert.equal(missingTypeRes.status, 400);

    const badRetrieveRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/retrieve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metadataType: 'ApexClass', fullNames: [] }),
      }
    );
    assert.equal(badRetrieveRes.status, 400);
  });
});

test('Supports folder-based metadata (Report) and dynamically discovered org metadata types', async (t) => {
  await withMockedTestEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Folder & Dynamic Org',
      alias: 'dyn-org',
      environmentType: 'Development',
      username: 'dyn@acme.com',
      organizationId: '00D000000000999',
      instanceUrl: 'https://acme.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('valid-tok'),
    });

    t.mock.method(axios, 'post', async (_url, body) => {
      if (body.includes('<met:describeMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
            <metadataObjects><xmlName>Report</xmlName><inFolder>true</inFolder><directoryName>reports</directoryName></metadataObjects>
            <metadataObjects><xmlName>CustomBrandNewType</xmlName><inFolder>false</inFolder><directoryName>brandnew</directoryName></metadataObjects>
          </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }

      if (body.includes('<met:listMetadata>')) {
        if (body.includes('<met:type>ReportFolder</met:type>')) {
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
              <result><id>00l1</id><fullName>Sales_Reports</fullName><type>ReportFolder</type></result>
            </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }
        if (
          body.includes('<met:type>Report</met:type>') &&
          body.includes('<met:folder>Sales_Reports</met:folder>')
        ) {
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
              <result><id>00O1</id><fullName>Sales_Reports/Pipeline_Q4</fullName><type>Report</type></result>
            </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }
        if (body.includes('<met:type>CustomBrandNewType</met:type>')) {
          return {
            data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
              <result><id>99X1</id><fullName>DynamicItemOne</fullName><type>CustomBrandNewType</type></result>
            </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
          };
        }
      }

      throw new Error('Unexpected POST');
    });

    const reportRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=Report`
    );
    assert.equal(reportRes.status, 200);
    const reportBody = await reportRes.json();
    assert.equal(reportBody.data.count, 1);
    assert.equal(reportBody.data.components[0].fullName, 'Sales_Reports/Pipeline_Q4');

    const dynRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=CustomBrandNewType`
    );
    assert.equal(dynRes.status, 200);
    const dynBody = await dynRes.json();
    assert.equal(dynBody.data.count, 1);
    assert.equal(dynBody.data.components[0].fullName, 'DynamicItemOne');
  });
});

test('Marks childXmlNames (CustomField, ValidationRule, WorkflowRule) supported when parent exists', async (t) => {
  await withMockedTestEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Child Types Org',
      alias: 'child-org',
      environmentType: 'Development',
      username: 'child@acme.com',
      organizationId: '00D000000000888',
      instanceUrl: 'https://acme.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('valid-tok'),
    });

    t.mock.method(axios, 'post', async (_url, body) => {
      if (body.includes('<met:describeMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
            <metadataObjects>
              <xmlName>CustomObject</xmlName>
              <directoryName>objects</directoryName>
              <childXmlNames>CustomField</childXmlNames>
              <childXmlNames>ValidationRule</childXmlNames>
              <childXmlNames>Index</childXmlNames>
              <childXmlNames>SharingReason</childXmlNames>
            </metadataObjects>
            <metadataObjects>
              <xmlName>Workflow</xmlName>
              <directoryName>workflows</directoryName>
              <childXmlNames>WorkflowRule</childXmlNames>
              <childXmlNames>WorkflowOutboundMessage</childXmlNames>
            </metadataObjects>
          </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      if (body.includes('<met:listMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
            <result><id>00N1</id><fullName>Account.Customer_Tier__c</fullName><type>CustomField</type></result>
          </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      throw new Error('Unexpected POST');
    });

    const typesRes = await apiFetch(`${baseUrl}/organizations/${org.id}/metadata/types`);
    assert.equal(typesRes.status, 200);
    const typesBody = await typesRes.json();
    const byName = new Map(typesBody.data.map((item) => [item.name, item]));

    assert.equal(byName.get('CustomField').supported, true);
    assert.equal(byName.get('ValidationRule').supported, true);
    assert.equal(byName.get('WorkflowRule').supported, true);
    assert.equal(byName.get('WorkflowOutboundMessage').supported, true);

    const fieldRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=CustomField`
    );
    assert.equal(fieldRes.status, 200);
    const fieldBody = await fieldRes.json();
    assert.equal(fieldBody.data.components[0].fullName, 'Account.Customer_Tier__c');
  });
});

test('Phase 4.6: Profile and PermissionSet endpoints surface manifest-dependence warnings across Metadata Explorer and Package Builder', async (t) => {
  await withMockedTestEnv(async ({ baseUrl }) => {
    const org = await createOrganizationRecord({
      name: 'Security Org',
      alias: 'sec-org',
      environmentType: 'Sandbox',
      username: 'sec@acme.com',
      organizationId: '00D000000000777',
      instanceUrl: 'https://acme.my.salesforce.com',
      connectionMethod: 'Access Token',
      encryptedAccessToken: encryptSecret('valid-tok'),
    });

    t.mock.method(axios, 'post', async (_url, body) => {
      if (body.includes('<met:describeMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><describeMetadataResponse><result>
            <metadataObjects><xmlName>Profile</xmlName><directoryName>profiles</directoryName></metadataObjects>
            <metadataObjects><xmlName>PermissionSet</xmlName><directoryName>permissionsets</directoryName></metadataObjects>
          </result></describeMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      if (body.includes('<met:listMetadata>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><listMetadataResponse>
            <result><id>00e1</id><fullName>Admin</fullName><type>Profile</type></result>
          </listMetadataResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      throw new Error('Unexpected POST');
    });

    const profileListRes = await apiFetch(
      `${baseUrl}/organizations/${org.id}/metadata/components?type=Profile&refresh=true`
    );
    assert.equal(profileListRes.status, 200);
    const profileListBody = await profileListRes.json();
    assert.ok(
      profileListBody.data.warnings.some((w) =>
        w.includes('other package contents in the same retrieve manifest')
      )
    );

    const manifestRes = await apiFetch(`${baseUrl}/packages/manifest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiVersion: '64.0',
        components: [
          { metadataType: 'Profile', fullName: 'Admin' },
          { metadataType: 'ApexClass', fullName: 'BillingService' },
        ],
      }),
    });
    assert.equal(manifestRes.status, 200);
    const manifestBody = await manifestRes.json();
    assert.ok(
      manifestBody.data.warnings.some((w) =>
        w.includes('included in the same package/retrieve manifest')
      )
    );
  });
});
