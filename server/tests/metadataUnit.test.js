import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

import {
  buildCheckRetrieveStatusSoap,
  buildDescribeMetadataSoap,
  buildListMetadataSoap,
  buildRetrieveSoap,
  escapeXml,
  extractSafeZipArchive,
  parseMetadataSoapResponse,
} from '../src/integrations/salesforce/salesforceXml.service.js';
import {
  describeMetadata,
  listMetadata,
  retrieveAndExtract,
} from '../src/integrations/salesforce/metadataApi.client.js';
import {
  describeToolingSObject,
  queryTooling,
} from '../src/integrations/salesforce/toolingApi.client.js';
import { fetchToolingSupplement } from '../src/modules/metadata/toolingMetadata.service.js';
import { normalizeMetadataInventory } from '../src/modules/metadata/metadata.normalizer.js';
import { getMetadataTypeConfig } from '../src/modules/metadata/metadata.types.js';
import {
  validateMetadataType,
  validateRetrieveRequest,
} from '../src/modules/metadata/metadata.validator.js';
import {
  getRetrievalJob,
  startMetadataRetrievalJob,
} from '../src/modules/metadata/metadataRetrieval.service.js';

test('salesforceXml builds escaped SOAP envelopes for describe, list, retrieve, and status', () => {
  assert.equal(escapeXml('A&B<C>"D"\'E'), 'A&amp;B&lt;C&gt;&quot;D&quot;&apos;E');

  const descSoap = buildDescribeMetadataSoap('sess-123', '62.0');
  assert.match(descSoap, /<met:sessionId>sess-123<\/met:sessionId>/);
  assert.match(descSoap, /<met:asOfVersion>62\.0<\/met:asOfVersion>/);

  const listSoap = buildListMetadataSoap(
    'sess-123',
    [{ type: 'ApexClass', folder: null }],
    '62.0'
  );
  assert.match(listSoap, /<met:type>ApexClass<\/met:type>/);

  const retSoap = buildRetrieveSoap('sess-123', '62.0', 'ApexClass', [
    'Account&Helper',
  ]);
  assert.match(retSoap, /<met:members>Account&amp;Helper<\/met:members>/);
  assert.match(retSoap, /<met:name>ApexClass<\/met:name>/);

  const chkSoap = buildCheckRetrieveStatusSoap('sess-123', '09S0000001', true);
  assert.match(chkSoap, /<met:asyncProcessId>09S0000001<\/met:asyncProcessId>/);
  assert.match(chkSoap, /<met:includeZip>true<\/met:includeZip>/);
});

test('salesforceXml parses SOAP responses and classifies SOAP faults safely', () => {
  const okXml = `<?xml version="1.0" encoding="UTF-8"?>
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
      <soapenv:Body>
        <listMetadataResponse>
          <result>
            <fullName>AccountController</fullName>
            <type>ApexClass</type>
          </result>
        </listMetadataResponse>
      </soapenv:Body>
    </soapenv:Envelope>`;

  const result = parseMetadataSoapResponse(okXml, 'listMetadataResponse');
  assert.equal(result.fullName, 'AccountController');

  const faultXml = `<?xml version="1.0" encoding="UTF-8"?>
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
      <soapenv:Body>
        <soapenv:Fault>
          <faultcode>sf:INVALID_SESSION_ID</faultcode>
          <faultstring>Session expired or invalid</faultstring>
        </soapenv:Fault>
      </soapenv:Body>
    </soapenv:Envelope>`;

  assert.throws(
    () => parseMetadataSoapResponse(faultXml, 'listMetadataResponse'),
    (err) => err.statusCode === 401 && err.code === 'INVALID_SF_TOKEN'
  );
});

test('extractSafeZipArchive extracts valid archives and blocks path traversal', async () => {
  const zip = new JSZip();
  zip.file('classes/AccountController.cls', 'public class AccountController {}');
  zip.file(
    'classes/AccountController.cls-meta.xml',
    '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>62.0</apiVersion></ApexClass>'
  );
  const base64 = await zip.generateAsync({ type: 'base64' });

  const extracted = await extractSafeZipArchive(base64);
  assert.equal(extracted.files.length, 2);
  assert.equal(
    extracted.files[0].fileName,
    'classes/AccountController.cls'
  );

  const evilZip = new JSZip();
  evilZip.file('AA/BB/evil.txt', 'root:x:0:0');
  const rawBuf = await evilZip.generateAsync({ type: 'nodebuffer' });
  // Patch filename inside the ZIP binary headers to embed real traversal segments
  const patchedBuf = Buffer.from(
    rawBuf.toString('latin1').replaceAll('AA/BB/evil.txt', '../../evil.txt'),
    'latin1'
  );
  const evilBase64 = patchedBuf.toString('base64');

  await assert.rejects(
    () => extractSafeZipArchive(evilBase64),
    (err) => err.code === 'INVALID_ZIP_ARCHIVE'
  );

  // Phase 2.2: Supports > 200 files under raised default limit & rejects when configured maxFiles is exceeded
  const largeZip = new JSZip();
  for (let i = 0; i < 220; i += 1) {
    largeZip.file(`classes/Cls${i}.cls`, `public class Cls${i} {}`);
  }
  const largeBase64 = await largeZip.generateAsync({ type: 'base64' });
  const largeExtracted = await extractSafeZipArchive(largeBase64);
  assert.equal(largeExtracted.files.length, 220);

  await assert.rejects(
    () => extractSafeZipArchive(largeBase64, { maxFiles: 205 }),
    (err) => err.code === 'INVALID_ZIP_ARCHIVE' && /205/.test(err.message)
  );
});

test('metadataApi.client handles describeMetadata, listMetadata, polling, and timeout', async () => {
  const describeXml = `
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
      <soapenv:Body>
        <describeMetadataResponse>
          <result>
            <partialSaveAllowed>true</partialSaveAllowed>
            <metadataObjects>
              <xmlName>ApexClass</xmlName>
              <directoryName>classes</directoryName>
              <suffix>cls</suffix>
            </metadataObjects>
          </result>
        </describeMetadataResponse>
      </soapenv:Body>
    </soapenv:Envelope>`;

  const mockHttp = {
    post: async () => ({ data: describeXml }),
  };

  const described = await describeMetadata({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    httpClient: mockHttp,
  });
  assert.equal(described.metadataObjects.length, 1);
  assert.equal(described.metadataObjects[0].xmlName, 'ApexClass');

  const emptyListXml = `
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
      <soapenv:Body><listMetadataResponse/></soapenv:Body>
    </soapenv:Envelope>`;

  const emptyItems = await listMetadata({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    metadataType: 'Flow',
    httpClient: { post: async () => ({ data: emptyListXml }) },
  });
  assert.deepEqual(emptyItems, []);

  // Multi-poll retrieveAndExtract
  const zip = new JSZip();
  zip.file('classes/SampleClass.cls', 'public class SampleClass {}');
  const zipBase64 = await zip.generateAsync({ type: 'base64' });

  let pollCount = 0;
  const pollingHttp = {
    post: async (_url, body) => {
      if (body.includes('<met:retrieve>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><retrieveResponse><result><id>09S001</id><done>false</done><state>Queued</state></result></retrieveResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      pollCount += 1;
      if (pollCount === 1) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><checkRetrieveStatusResponse><result><id>09S001</id><done>false</done><status>InProgress</status></result></checkRetrieveStatusResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      return {
        data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><checkRetrieveStatusResponse><result><id>09S001</id><done>true</done><success>true</success><status>Succeeded</status><zipFile>${zipBase64}</zipFile></result></checkRetrieveStatusResponse></soapenv:Body></soapenv:Envelope>`,
      };
    },
  };

  const retrieved = await retrieveAndExtract({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    metadataType: 'ApexClass',
    fullNames: ['SampleClass'],
    httpClient: pollingHttp,
    pollIntervalMs: 5,
    maxPolls: 5,
  });
  assert.equal(pollCount, 2);
  assert.equal(retrieved.files[0].content, 'public class SampleClass {}');

  // Timeout when Salesforce never finishes within maxPolls
  const neverDoneHttp = {
    post: async (_url, body) => {
      if (body.includes('<met:retrieve>')) {
        return {
          data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><retrieveResponse><result><id>09S002</id><done>false</done></result></retrieveResponse></soapenv:Body></soapenv:Envelope>`,
        };
      }
      return {
        data: `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/"><soapenv:Body><checkRetrieveStatusResponse><result><id>09S002</id><done>false</done><status>InProgress</status></result></checkRetrieveStatusResponse></soapenv:Body></soapenv:Envelope>`,
      };
    },
  };

  await assert.rejects(
    () =>
      retrieveAndExtract({
        instanceUrl: 'https://acme.my.salesforce.com',
        accessToken: 'tok-1',
        metadataType: 'ApexClass',
        fullNames: ['SampleClass'],
        httpClient: neverDoneHttp,
        pollIntervalMs: 1,
        maxPolls: 2,
      }),
    (err) => err.code === 'RETRIEVE_TIMEOUT'
  );
});

test('toolingApi.client paginates nextRecordsUrl and fetchToolingSupplement isolates errors', async () => {
  const mockHttp = {
    get: async (url) => {
      if (url.includes('/describe')) {
        return {
          data: {
            name: 'ApexClass',
            queryable: true,
            fields: [
              { name: 'Id' },
              { name: 'Name' },
              { name: 'ApiVersion' },
              { name: 'Status' },
            ],
          },
        };
      }
      if (url.includes('/next-page-2')) {
        return {
          data: {
            done: true,
            records: [{ Id: '01p002', Name: 'ClassB', ApiVersion: 62, Status: 'Active' }],
          },
        };
      }
      return {
        data: {
          totalSize: 2,
          done: false,
          nextRecordsUrl: '/services/data/v62.0/tooling/query/next-page-2',
          records: [{ Id: '01p001', Name: 'ClassA', ApiVersion: 61, Status: 'Active' }],
        },
      };
    },
  };

  const described = await describeToolingSObject({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    sobjectType: 'ApexClass',
    httpClient: mockHttp,
  });
  assert.ok(described.fields.includes('ApiVersion'));

  const queried = await queryTooling({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    soql: 'SELECT Id, Name FROM ApexClass',
    httpClient: mockHttp,
  });
  assert.equal(queried.records.length, 2);
  assert.equal(queried.done, true);

  // Non-fatal failure isolation
  const brokenTooling = await fetchToolingSupplement({
    instanceUrl: 'https://acme.my.salesforce.com',
    accessToken: 'tok-1',
    apiVersion: '62.0',
    typeConfig: getMetadataTypeConfig('ApexClass'),
    toolingClient: {
      describeToolingSObject: async () => {
        throw new Error('Insufficient privileges');
      },
      queryTooling,
    },
  });
  assert.equal(brokenTooling.enriched, false);
  assert.match(brokenTooling.warning, /Insufficient privileges/);
});

test('metadata.normalizer produces stable normalized records without fabricated fields', () => {
  const normalized = normalizeMetadataInventory({
    organizationId: 'org-1',
    metadataType: 'ApexClass',
    metadataItems: [
      {
        id: '01pXX1',
        fullName: 'AccountController',
        fileName: 'classes/AccountController.cls',
        lastModifiedDate: '2026-12-10T10:00:00.000Z',
        lastModifiedByName: 'Jane Doe',
      },
    ],
    toolingRecordsByFullName: {
      AccountController: {
        Id: '01pXX1',
        Name: 'AccountController',
        ApiVersion: 62,
        Status: 'Active',
      },
    },
  });

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].id, 'org-1::ApexClass::AccountController');
  assert.equal(normalized[0].source, 'Metadata API + Tooling API');
  assert.equal(normalized[0].apiVersion, 62);
  assert.equal(normalized[0].namespacePrefix, null);
  assert.equal(normalized[0].hasXml, false);
});

test('metadata.validator validates allowed types and retrieval batch constraints', () => {
  assert.equal(validateMetadataType('ApexClass').name, 'ApexClass');
  assert.throws(() => validateMetadataType('InvalidType'), (e) => e.statusCode === 400);

  const valid = validateRetrieveRequest({
    metadataType: 'ApexClass',
    fullNames: ['ClassA', 'ClassA', 'ClassB'],
  });
  assert.deepEqual(valid.fullNames, ['ClassA', 'ClassB']);

  assert.throws(() =>
    validateRetrieveRequest({ metadataType: 'ApexClass', fullNames: [] })
  );
  assert.throws(() =>
    validateRetrieveRequest({ metadataType: 'ApexClass', fullNames: ['Bad*Name'] })
  );
});

test('metadataRetrieval.service tracks job transitions from Running to Completed', async () => {
  const { job, completionPromise } = startMetadataRetrievalJob({
    organizationId: 'org-test',
    metadataType: 'ApexClass',
    fullNames: ['SampleClass'],
    authRunner: async (_orgId, fn) =>
      fn({
        instanceUrl: 'https://acme.my.salesforce.com',
        accessToken: 'tok-1',
        apiVersion: '62.0',
      }),
    retrieveClient: async ({ onProgress }) => {
      onProgress('Requesting retrieval');
      onProgress('Waiting for Salesforce');
      onProgress('Processing retrieved archive');
      return {
        files: [
          {
            fileName: 'classes/SampleClass.cls',
            content: 'public class SampleClass {}',
            sizeBytes: 27,
          },
        ],
        messages: [],
      };
    },
  });

  assert.ok(job.jobId.startsWith('ret-'));
  const completed = await completionPromise;
  assert.equal(completed.status, 'Completed');
  assert.equal(completed.retrievedComponents, 1);
  assert.equal(completed.components[0].xml, 'public class SampleClass {}');

  const fetched = getRetrievalJob('org-test', job.jobId);
  assert.equal(fetched.status, 'Completed');
});
