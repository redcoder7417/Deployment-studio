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
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import {
  saveComponentXmlEntries,
  upsertInventorySnapshot,
} from '../src/modules/metadata/metadataStore.js';
import {
  parseApexDependencies,
  parseFlowDefinitionDependencies,
  parseFlowDependencies,
  parseLwcDependencies,
  parsePermissionDependencies,
  parseSchemaAndUiDependencies,
} from '../src/modules/dependencies/dependencyParsers.js';
import { fetchToolingComponentDependencies } from '../src/modules/dependencies/toolingDependency.service.js';
import { analyzeDependencies } from '../src/modules/dependencies/dependency.service.js';
import { buildDependencyGraph } from '../src/modules/dependencies/dependencyGraph.service.js';

async function withTempDepEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-dep-test-'));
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

async function seedOrg(name, alias) {
  return createOrganizationRecord({
    name,
    alias,
    environmentType: 'Sandbox',
    connectionMethod: 'Access Token',
    instanceUrl: 'https://example.my.salesforce.com',
    loginBaseUrl: 'https://test.salesforce.com',
    organizationId: `00D00000000${alias}`,
    username: `${alias.toLowerCase()}@example.com`,
    connectionStatus: 'Connected',
    encryptedAccessToken: encryptSecret('fake-token-for-unit-test'),
  });
}

test('dependencyParsers detect Apex, Flow, PermissionSet, and Schema/UI references accurately', () => {
  const knownApex = new Map([
    ['billingservice', 'BillingService'],
    ['audithelper', 'AuditHelper'],
  ]);

  const apexCode = `
    public with sharing class OrderController {
      public void run() {
        BillingService.process();
        Schema.SObjectField statusField = Invoice__c.Status__c;
        List<Invoice__c> items = [SELECT Id, Status__c FROM Invoice__c];
        String lbl = System.Label.Invoice_Title;
        Boolean allowed = FeatureManagement.checkPermission('Can_Approve_Invoice');
        Invoice__c inv = new Invoice__c(Total_Amount__c = 10);
      }
    }
  `;
  const apexEdges = parseApexDependencies(
    'ApexClass',
    'OrderController',
    apexCode,
    knownApex
  );

  assert.ok(
    apexEdges.some(
      (e) =>
        e.targetType === 'ApexClass' &&
        e.targetName === 'BillingService' &&
        e.confidence === 'Inferred'
    )
  );
  assert.ok(
    apexEdges.some(
      (e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'
    )
  );
  assert.ok(
    apexEdges.some(
      (e) =>
        e.targetType === 'CustomField' &&
        e.targetName === 'Invoice__c.Status__c'
    )
  );
  assert.ok(
    apexEdges.some(
      (e) =>
        e.targetType === 'CustomField' &&
        e.targetName === 'Invoice__c.Total_Amount__c'
    )
  );
  assert.ok(
    apexEdges.some(
      (e) => e.targetType === 'CustomLabel' && e.targetName === 'Invoice_Title'
    )
  );
  assert.ok(
    apexEdges.some(
      (e) =>
        e.targetType === 'CustomPermission' &&
        e.targetName === 'Can_Approve_Invoice'
    )
  );

  const flowXml = `
    <Flow xmlns="http://soap.sforce.com/2006/04/metadata">
      <start><object>Invoice__c</object></start>
      <subflows><flowName>Sub_Notify_Owner</flowName></subflows>
      <actionCalls>
        <actionType>apex</actionType>
        <actionName>BillingInvocable</actionName>
      </actionCalls>
      <actionCalls>
        <actionType>emailAlert</actionType>
        <actionName>Invoice__c.Send_Receipt</actionName>
      </actionCalls>
      <formulas><expression>{!$Label.Flow_Banner} &amp;&amp; {!$Permission.Run_Billing}</expression></formulas>
    </Flow>
  `;
  const flowEdges = parseFlowDependencies('Invoice_Trigger-1', flowXml);
  assert.ok(flowEdges.some((e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'));
  assert.ok(flowEdges.some((e) => e.targetType === 'Flow' && e.targetName === 'Sub_Notify_Owner'));
  assert.ok(flowEdges.some((e) => e.targetType === 'ApexClass' && e.targetName === 'BillingInvocable'));
  assert.ok(flowEdges.some((e) => e.targetType === 'WorkflowAlert' && e.targetName === 'Invoice__c.Send_Receipt'));
  assert.ok(flowEdges.some((e) => e.targetType === 'CustomLabel' && e.targetName === 'Flow_Banner'));
  assert.ok(flowEdges.some((e) => e.targetType === 'CustomPermission' && e.targetName === 'Run_Billing'));

  const permXml = `
    <PermissionSet xmlns="http://soap.sforce.com/2006/04/metadata">
      <classAccesses><apexClass>OrderController</apexClass><enabled>true</enabled></classAccesses>
      <fieldPermissions><field>Invoice__c.Total_Amount__c</field><readable>true</readable></fieldPermissions>
      <objectPermissions><object>Invoice__c</object><allowRead>true</allowRead></objectPermissions>
      <customPermissions><name>Can_Approve_Invoice</name><enabled>true</enabled></customPermissions>
    </PermissionSet>
  `;
  const permEdges = parsePermissionDependencies('PermissionSet', 'Billing_Admin', permXml);
  assert.ok(permEdges.some((e) => e.targetType === 'ApexClass' && e.targetName === 'OrderController'));
  assert.ok(permEdges.some((e) => e.targetType === 'CustomField' && e.targetName === 'Invoice__c.Total_Amount__c'));
  assert.ok(permEdges.some((e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'));
  assert.ok(permEdges.some((e) => e.targetType === 'CustomPermission' && e.targetName === 'Can_Approve_Invoice'));

  const fieldXml = `
    <CustomField xmlns="http://soap.sforce.com/2006/04/metadata">
      <fullName>Primary_Vendor__c</fullName>
      <referenceTo>Vendor__c</referenceTo>
      <formula>Tax_Rate__c * 1.1</formula>
    </CustomField>
  `;
  const schemaEdges = parseSchemaAndUiDependencies('CustomField', 'Invoice__c.Primary_Vendor__c', fieldXml);
  assert.ok(schemaEdges.some((e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'));
  assert.ok(schemaEdges.some((e) => e.targetType === 'CustomObject' && e.targetName === 'Vendor__c'));
  assert.ok(schemaEdges.some((e) => e.targetType === 'CustomField' && e.targetName === 'Invoice__c.Tax_Rate__c'));

  const flexiXml = `
    <FlexiPage xmlns="http://soap.sforce.com/2006/04/metadata">
      <flexiPageRegions>
        <itemInstances>
          <componentInstance>
            <componentName>c:invoiceSummaryCard</componentName>
          </componentInstance>
        </itemInstances>
      </flexiPageRegions>
    </FlexiPage>
  `;
  const flexiEdges = parseSchemaAndUiDependencies('FlexiPage', 'Invoice_Record_Page', flexiXml);
  assert.ok(flexiEdges.some((e) => e.targetType === 'LightningComponentBundle' && e.targetName === 'invoiceSummaryCard'));

  const flowDefEdges = parseFlowDefinitionDependencies(
    'Churn_Risk_Follow_Up_Flow',
    '<FlowDefinition xmlns="http://soap.sforce.com/2006/04/metadata"><activeVersionNumber>3</activeVersionNumber></FlowDefinition>'
  );
  assert.equal(flowDefEdges.length, 1);
  assert.equal(flowDefEdges[0].targetType, 'Flow');
  assert.equal(flowDefEdges[0].targetName, 'Churn_Risk_Follow_Up_Flow-3');
  assert.equal(flowDefEdges[0].confidence, 'Verified');
});

test('fetchToolingComponentDependencies resolves MetadataComponentId (never MetadataComponentName in WHERE) and isolates Tooling failures', async () => {
  const executedQueries = [];
  const okResult = await fetchToolingComponentDependencies({
    instanceUrl: 'https://example.my.salesforce.com',
    accessToken: 'token',
    apiVersion: '62.0',
    components: [{ metadataType: 'FlowDefinition', fullName: 'Churn_Risk_Follow_Up_Flow' }],
    toolingClient: {
      queryTooling: async ({ soql }) => {
        executedQueries.push(soql);
        if (soql.includes('FROM FlowDefinition')) {
          return {
            records: [
              {
                Id: '300000000000001AAA',
                DeveloperName: 'Churn_Risk_Follow_Up_Flow',
                ActiveVersionId: '301000000000002AAA',
              },
            ],
            truncated: false,
          };
        }
        return {
          records: [
            {
              MetadataComponentId: '301000000000002AAA',
              MetadataComponentName: 'Churn_Risk_Follow_Up_Flow',
              MetadataComponentType: 'Flow',
              RefMetadataComponentName: 'BillingService',
              RefMetadataComponentType: 'ApexClass',
            },
          ],
          truncated: false,
        };
      },
    },
  });

  assert.equal(okResult.supported, true);
  assert.equal(okResult.edges.length, 1);
  assert.equal(okResult.edges[0].confidence, 'Verified');
  assert.equal(okResult.edges[0].detectionMethod, 'Tooling API');
  const depQuery = executedQueries.find((q) => q.includes('FROM MetadataComponentDependency'));
  assert.ok(depQuery);
  assert.match(depQuery, /MetadataComponentId = '301000000000002AAA'/);
  assert.ok(!/WHERE[\s\S]*MetadataComponentName/i.test(depQuery));

  const failResult = await fetchToolingComponentDependencies({
    instanceUrl: 'https://example.my.salesforce.com',
    accessToken: 'token',
    apiVersion: '62.0',
    components: [{ metadataType: 'ApexClass', fullName: 'OrderController', salesforceId: '01p000000000001AAA' }],
    toolingClient: {
      queryTooling: async () => {
        throw new Error('MetadataComponentDependency not enabled');
      },
    },
  });

  assert.equal(failResult.supported, false);
  assert.deepEqual(failResult.edges, []);
  assert.match(failResult.warning, /MetadataComponentDependency unavailable/i);
});

test('analyzeDependencies gracefully emits Unknown edges when Tooling fails and XML is unavailable', async () => {
  await withTempDepEnv(async () => {
    const srcOrg = await seedOrg('Source Dev', 'DEV1');

    const analysis = await analyzeDependencies(
      {
        sourceOrgId: srcOrg.id,
        components: [{ metadataType: 'ApexClass', fullName: 'OpaqueClass' }],
        retrieveMissingXml: false,
        useToolingDependencyApi: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({
            instanceUrl: 'https://example.my.salesforce.com',
            accessToken: 'fake-token',
            apiVersion: '62.0',
          }),
        toolingDepFetcher: async () => ({
          supported: false,
          edges: [],
          warning: 'Tooling MetadataComponentDependency disabled in sandbox.',
        }),
        listComponentsFn: async () => ({ components: [] }),
        getXmlCacheFn: async () => null,
      }
    );

    assert.equal(analysis.status, 'Completed with Warnings');
    assert.equal(analysis.summary.unknownCount, 1);
    assert.equal(analysis.edges[0].confidence, 'Unknown');
    assert.equal(analysis.edges[0].missingStatus, 'Unverified');
    assert.ok(analysis.warnings.length >= 1);
  });
});

test('DS-009 REST API analyzes package dependencies, checks Target Org inventory, persists history, and validates inputs', async (t) => {
  await withTempDepEnv(async ({ baseUrl }) => {
    const srcOrg = await seedOrg('Source QA', 'QA01');
    const tgtOrg = await seedOrg('Target UAT', 'UAT1');

    // Seed cached XML and org inventories so no live Salesforce call is required
    const now = new Date().toISOString();
    await upsertInventorySnapshot(srcOrg.id, 'ApexClass', {
      components: [
        {
          id: `${srcOrg.id}::ApexClass::OrderController`,
          name: 'OrderController',
          fullName: 'OrderController',
          logicalName: 'OrderController',
          metadataType: 'ApexClass',
          source: 'Metadata API',
        },
        {
          id: `${srcOrg.id}::ApexClass::BillingService`,
          name: 'BillingService',
          fullName: 'BillingService',
          logicalName: 'BillingService',
          metadataType: 'ApexClass',
          source: 'Metadata API',
        },
      ],
      retrievedAt: now,
    });

    await upsertInventorySnapshot(tgtOrg.id, 'CustomObject', {
      components: [
        {
          id: `${tgtOrg.id}::CustomObject::Invoice__c`,
          name: 'Invoice__c',
          fullName: 'Invoice__c',
          logicalName: 'Invoice__c',
          metadataType: 'CustomObject',
          source: 'Metadata API',
        },
      ],
      retrievedAt: now,
    });

    await saveComponentXmlEntries(srcOrg.id, 'ApexClass', [
      {
        fullName: 'OrderController',
        primaryFileName: 'classes/OrderController.cls',
        xml: `
          public class OrderController {
            public void exec() {
              BillingService.charge();
              Invoice__c inv = new Invoice__c();
            }
          }
        `,
        retrievedAt: now,
      },
    ]);

    const createPkgRes = await apiFetch(`${baseUrl}/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Release 1.4',
        description: 'Order checkout release',
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        apiVersion: '62.0',
        components: [{ metadataType: 'ApexClass', fullName: 'OrderController' }],
      }),
    });
    assert.equal(createPkgRes.status, 201);
    const pkg = (await createPkgRes.json()).data;

    // Mock axios.get for Tooling API MetadataComponentDependency query
    t.mock.method(axios, 'get', async (url) => {
      if (String(url).includes('/tooling/query')) {
        return {
          data: {
            records: [
              {
                MetadataComponentName: 'OrderController',
                MetadataComponentType: 'ApexClass',
                RefMetadataComponentName: 'BillingService',
                RefMetadataComponentType: 'ApexClass',
              },
            ],
            done: true,
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    // POST /api/dependencies/analyze
    const analyzeRes = await apiFetch(`${baseUrl}/dependencies/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: pkg.packageId,
        sourceOrgId: srcOrg.id,
        targetOrgId: tgtOrg.id,
        retrieveMissingXml: false,
        useToolingDependencyApi: true,
      }),
    });
    assert.equal(analyzeRes.status, 201);
    const analyzeBody = await analyzeRes.json();
    assert.equal(analyzeBody.success, true);

    const data = analyzeBody.data;
    assert.equal(data.packageId, pkg.packageId);
    assert.equal(data.packageName, 'Release 1.4');
    assert.ok(data.summary.verifiedCount >= 1);

    const billingEdge = data.edges.find((e) => e.targetName === 'BillingService');
    assert.ok(billingEdge);
    assert.equal(billingEdge.confidence, 'Verified');
    assert.equal(billingEdge.missingStatus, 'Missing');

    const invoiceEdge = data.edges.find((e) => e.targetName === 'Invoice__c');
    assert.ok(invoiceEdge);
    assert.equal(invoiceEdge.missingStatus, 'In Target Org');
    assert.equal(invoiceEdge.existsInTargetOrg, true);

    // GET /api/dependencies?packageId=...
    const listRes = await apiFetch(`${baseUrl}/dependencies?packageId=${pkg.packageId}`);
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.data.length, 1);
    assert.equal(listBody.data[0].analysisId, data.analysisId);

    // GET /api/dependencies/:analysisId
    const getRes = await apiFetch(`${baseUrl}/dependencies/${data.analysisId}`);
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.equal(getBody.data.analysisId, data.analysisId);
    assert.equal(getBody.data.edges.length, data.edges.length);

    // GET /api/dependencies/:analysisId/graph
    const graphRes = await apiFetch(`${baseUrl}/dependencies/${data.analysisId}/graph`);
    assert.equal(graphRes.status, 200);
    const graphBody = await graphRes.json();
    assert.equal(graphBody.success, true);
    assert.equal(graphBody.data.analysisId, data.analysisId);
    assert.ok(graphBody.data.deploymentLayers.length >= 2);
    assert.equal(graphBody.data.summary.cycleCount, 0);

    // DELETE /api/dependencies/:analysisId
    const delRes = await apiFetch(`${baseUrl}/dependencies/${data.analysisId}`, {
      method: 'DELETE',
    });
    assert.equal(delRes.status, 200);

    const notFoundRes = await apiFetch(`${baseUrl}/dependencies/${data.analysisId}`);
    assert.equal(notFoundRes.status, 404);

    const missingGraphRes = await apiFetch(`${baseUrl}/dependencies/${data.analysisId}/graph`);
    assert.equal(missingGraphRes.status, 404);

    // Validation errors
    const badRes = await apiFetch(`${baseUrl}/dependencies/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceOrgId: srcOrg.id, components: [] }),
    });
    assert.equal(badRes.status, 400);

    const missingOrgRes = await apiFetch(`${baseUrl}/dependencies/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceOrgId: 'org-does-not-exist',
        components: [{ metadataType: 'ApexClass', fullName: 'Foo' }],
      }),
    });
    assert.equal(missingOrgRes.status, 404);
  });
});

test('DS-010 buildDependencyGraph computes ordered deployment layers, detects cycles, and isolates Unknown nodes', () => {
  const graph = buildDependencyGraph({
    analysisId: 'dep-graph-test',
    sourceOrg: { id: 'org-1', name: 'Dev' },
    targetOrg: { id: 'org-2', name: 'UAT' },
    status: 'Completed with Warnings',
    warnings: [],
    createdAt: '2026-12-16T10:00:00.000Z',
    rootComponents: [
      { metadataType: 'ApexClass', fullName: 'OrderController' },
      { metadataType: 'ApexClass', fullName: 'CycleA' },
      { metadataType: 'ApexClass', fullName: 'CycleB' },
      { metadataType: 'Flow', fullName: 'OpaqueFlow' },
    ],
    edges: [
      {
        id: 'e1',
        sourceType: 'ApexClass',
        sourceName: 'OrderController',
        targetType: 'ApexClass',
        targetName: 'BillingService',
        confidence: 'Verified',
        detectionMethod: 'Tooling API',
        evidence: 'Tooling ref',
        inPackage: false,
        missingStatus: 'Missing',
      },
      {
        id: 'e2',
        sourceType: 'ApexClass',
        sourceName: 'BillingService',
        targetType: 'CustomObject',
        targetName: 'Invoice__c',
        confidence: 'Inferred',
        detectionMethod: 'Apex Static Analysis',
        evidence: 'SOQL Invoice__c',
        inPackage: false,
        missingStatus: 'In Target Org',
        existsInTargetOrg: true,
      },
      {
        id: 'e3',
        sourceType: 'ApexClass',
        sourceName: 'CycleA',
        targetType: 'ApexClass',
        targetName: 'CycleB',
        confidence: 'Verified',
        detectionMethod: 'Tooling API',
        evidence: 'CycleA -> CycleB',
        inPackage: true,
        missingStatus: 'In Package',
      },
      {
        id: 'e4',
        sourceType: 'ApexClass',
        sourceName: 'CycleB',
        targetType: 'ApexClass',
        targetName: 'CycleA',
        confidence: 'Verified',
        detectionMethod: 'Tooling API',
        evidence: 'CycleB -> CycleA',
        inPackage: true,
        missingStatus: 'In Package',
      },
      {
        id: 'e5',
        sourceType: 'ApexClass',
        sourceName: 'CycleB',
        targetType: 'CustomObject',
        targetName: 'Shared__c',
        confidence: 'Inferred',
        detectionMethod: 'Apex Static Analysis',
        evidence: 'SOQL Shared__c',
        inPackage: false,
        missingStatus: 'Missing',
      },
      {
        id: 'e6',
        sourceType: 'Flow',
        sourceName: 'OpaqueFlow',
        targetType: 'Unknown',
        targetName: 'Unverified (XML unavailable)',
        confidence: 'Unknown',
        detectionMethod: 'Static Analysis Guard',
        evidence: 'No XML',
        inPackage: false,
        missingStatus: 'Unverified',
      },
    ],
  });

  // Cycle detection: CycleA <-> CycleB
  assert.equal(graph.summary.cycleCount, 1);
  assert.equal(graph.cycles[0].components.length, 2);
  assert.ok(graph.cycles[0].components.some((c) => c.fullName === 'CycleA'));
  assert.ok(graph.cycles[0].components.some((c) => c.fullName === 'CycleB'));

  // Deployment layers:
  // Layer 1 prerequisites: Invoice__c, Shared__c, OpaqueFlow
  // Layer 2: BillingService, CycleA + CycleB (cycle group)
  // Layer 3: OrderController
  assert.equal(graph.deploymentLayers.length, 3);
  const layer1Names = graph.deploymentLayers[0].components.map((c) => c.fullName);
  const layer2Names = graph.deploymentLayers[1].components.map((c) => c.fullName);
  const layer3Names = graph.deploymentLayers[2].components.map((c) => c.fullName);

  assert.ok(layer1Names.includes('Invoice__c'));
  assert.ok(layer1Names.includes('Shared__c'));
  assert.ok(layer2Names.includes('BillingService'));
  assert.ok(layer2Names.includes('CycleA'));
  assert.ok(layer2Names.includes('CycleB'));
  assert.equal(graph.deploymentLayers[1].hasCycle, true);
  assert.ok(layer3Names.includes('OrderController'));

  // Unknown placeholder node should NOT appear in deploymentLayers, but IS preserved in nodes/edges
  assert.equal(graph.summary.unknownPlaceholderNodes, 1);
  assert.equal(graph.summary.unknownEdges, 1);
  assert.ok(
    !graph.deploymentLayers.some((l) =>
      l.components.some((c) => c.metadataType === 'Unknown')
    )
  );
});

test('parseLwcDependencies and transitive FlowDefinition->Flow inspection work accurately', async () => {
  const lwcEdges = parseLwcDependencies(
    'invoiceCard',
    `
      import getOrders from '@salesforce/apex/OrderController.getOrders';
      import STATUS_FIELD from '@salesforce/schema/Invoice__c.Status__c';
      import TITLE from '@salesforce/label/c.Invoice_Title';
      import CAN_EDIT from '@salesforce/customPermission/Edit_Invoices';
    `
  );
  assert.ok(lwcEdges.some((e) => e.targetType === 'ApexClass' && e.targetName === 'OrderController'));
  assert.ok(lwcEdges.some((e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'));
  assert.ok(lwcEdges.some((e) => e.targetType === 'CustomField' && e.targetName === 'Invoice__c.Status__c'));
  assert.ok(lwcEdges.some((e) => e.targetType === 'CustomLabel' && e.targetName === 'Invoice_Title'));
  assert.ok(lwcEdges.some((e) => e.targetType === 'CustomPermission' && e.targetName === 'Edit_Invoices'));

  await withTempDepEnv(async () => {
    const srcOrg = await seedOrg('Flow Dev', 'FDEV');
    const now = new Date().toISOString();

    await saveComponentXmlEntries(srcOrg.id, 'FlowDefinition', [
      {
        fullName: 'Auto_Invoice_Flow',
        primaryFileName: 'flowDefinitions/Auto_Invoice_Flow.flowDefinition',
        xml: '<FlowDefinition><activeVersionNumber>2</activeVersionNumber></FlowDefinition>',
        retrievedAt: now,
      },
    ]);
    await saveComponentXmlEntries(srcOrg.id, 'Flow', [
      {
        fullName: 'Auto_Invoice_Flow-2',
        primaryFileName: 'flows/Auto_Invoice_Flow-2.flow',
        xml: '<Flow><start><object>Invoice__c</object></start><actionCalls><actionType>apex</actionType><actionName>BillingInvocable</actionName></actionCalls></Flow>',
        retrievedAt: now,
      },
    ]);

    const analysis = await analyzeDependencies(
      {
        sourceOrgId: srcOrg.id,
        components: [{ metadataType: 'FlowDefinition', fullName: 'Auto_Invoice_Flow' }],
        retrieveMissingXml: false,
        useToolingDependencyApi: false,
      },
      { listComponentsFn: async () => ({ components: [] }) }
    );

    assert.ok(
      analysis.edges.some(
        (e) => e.targetType === 'Flow' && e.targetName === 'Auto_Invoice_Flow-2'
      )
    );
    assert.ok(
      analysis.edges.some(
        (e) => e.targetType === 'CustomObject' && e.targetName === 'Invoice__c'
      )
    );
    assert.ok(
      analysis.edges.some(
        (e) => e.targetType === 'ApexClass' && e.targetName === 'BillingInvocable'
      )
    );
  });
});
