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
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import {
  buildCancelDeploySoap,
  buildCheckDeployStatusSoap,
  buildDeploySoap,
  buildRetrieveManifestSoap,
} from '../src/integrations/salesforce/salesforceXml.service.js';
import { startValidationOrDeployment } from '../src/modules/deployments/deployment.service.js';
import { setupInitialDeploymentPassword } from '../src/modules/security/security.service.js';
import { generateDeploymentWorkbookBuffer } from '../src/modules/tracker/xlsxWorkbook.generator.js';
import { analyzeSalesforceErrors } from '../src/modules/ai/errorAnalyzer.service.js';
import {
  detectAiModels,
  inferProviderFromApiKey,
  redactSensitiveText,
} from '../src/modules/ai/llmClient.service.js';
import {
  assistWithDeploymentContext,
  chatWithAppAgent,
} from '../src/modules/ai/ai.service.js';
import {
  saveComponentXmlEntries,
  upsertInventorySnapshot,
} from '../src/modules/metadata/metadataStore.js';

async function withTempEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-release-test-'));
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

async function seedOrg(name, alias, environmentType = 'Sandbox') {
  return createOrganizationRecord({
    name,
    alias,
    environmentType,
    connectionMethod: 'Access Token',
    instanceUrl: 'https://example.my.salesforce.com',
    loginBaseUrl: 'https://test.salesforce.com',
    organizationId: `00D00000000${alias}`,
    username: `${alias.toLowerCase()}@example.com`,
    connectionStatus: 'Connected',
    encryptedAccessToken: encryptSecret('fake-token-for-unit-test'),
  });
}

test('Metadata API deploy/retrieveManifest/checkDeployStatus/cancelDeploy SOAP builders generate valid XML', () => {
  const retrieveXml = buildRetrieveManifestSoap('sess-123', '62.0', [
    { metadataType: 'ApexClass', fullName: 'OrderController' },
    { metadataType: 'Flow', fullName: 'Order_Flow-1' },
  ]);
  assert.match(retrieveXml, /<met:name>ApexClass<\/met:name>/);
  assert.match(retrieveXml, /<met:name>Flow<\/met:name>/);

  const deployXml = buildDeploySoap('sess-123', 'UEsDBAoAAAAA', {
    checkOnly: true,
    testLevel: 'RunSpecifiedTests',
    runTests: ['OrderControllerTest'],
  });
  assert.match(deployXml, /<met:checkOnly>true<\/met:checkOnly>/);
  assert.match(deployXml, /<met:runTests>OrderControllerTest<\/met:runTests>/);
  assert.match(deployXml, /<met:testLevel>RunSpecifiedTests<\/met:testLevel>/);

  const statusXml = buildCheckDeployStatusSoap('sess-123', '0Af000000000001');
  assert.match(statusXml, /<met:asyncProcessId>0Af000000000001<\/met:asyncProcessId>/);

  const cancelXml = buildCancelDeploySoap('sess-123', '0Af000000000001');
  assert.match(cancelXml, /<met:String>0Af000000000001<\/met:String>/);
});

test('DS-011 Risk Analysis, DS-012 Validation, DS-013 Deploy Guard, DS-016 Excel XLSX, and Analytics work end-to-end', async () => {
  await withTempEnv(async ({ baseUrl }) => {
    const devOrg = await seedOrg('Dev Org', 'DEV', 'Development');
    const prodOrg = await seedOrg('Prod Org', 'PROD', 'Production');

    // Create saved package
    const pkgRes = await apiFetch(`${baseUrl}/packages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Checkout Core',
        sourceOrgId: devOrg.id,
        targetOrgId: prodOrg.id,
        apiVersion: '62.0',
        components: [
          { metadataType: 'ApexClass', fullName: 'OrderController' },
          { metadataType: 'PermissionSet', fullName: 'Order_Admin' },
        ],
      }),
    });
    assert.equal(pkgRes.status, 201);
    const pkg = (await pkgRes.json()).data;

    // 1. DS-011 Risk Analysis
    const riskRes = await apiFetch(`${baseUrl}/risk/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        packageId: pkg.packageId,
        sourceOrgId: devOrg.id,
        targetOrgId: prodOrg.id,
      }),
    });
    assert.equal(riskRes.status, 201);
    const risk = (await riskRes.json()).data;
    assert.ok(risk.riskScore >= 40);
    assert.equal(risk.requiresTests, true);
    assert.ok(risk.findings.some((f) => f.category === 'Environment'));

    // 2. DS-013 Confirmation Guard blocks non-checkOnly deployment without confirmDeploy: true
    const unconfirmedRes = await apiFetch(`${baseUrl}/deployments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deploymentName: 'Unconfirmed Order Core',
        packageId: pkg.packageId,
        sourceOrgId: devOrg.id,
        targetOrgId: prodOrg.id,
        operationType: 'deployment',
        checkOnly: false,
      }),
    });
    assert.equal(unconfirmedRes.status, 400);
    const unconfirmedBody = await unconfirmedRes.json();
    assert.equal(unconfirmedBody.code, 'DEPLOY_CONFIRMATION_REQUIRED');

    // Phase 2 (Titles): Missing deployment/validation title must fail (no Ad-hoc Package default)
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          packageId: pkg.packageId,
          sourceOrgId: devOrg.id,
          targetOrgId: prodOrg.id,
          operationType: 'validation',
          checkOnly: true,
        }),
      (err) => err.code === 'INVALID_DEPLOYMENT_TITLE'
    );

    // 3. DS-012 / DS-013 / DS-014 Validation & Deployment lifecycle with mocked Salesforce adapters
    const valJob = await startValidationOrDeployment(
      {
        deploymentName: 'Order Core Validation v1',
        packageId: pkg.packageId,
        sourceOrgId: devOrg.id,
        targetOrgId: prodOrg.id,
        operationType: 'validation',
        checkOnly: true,
        testLevel: 'RunLocalTests',
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://example.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [
            { fileName: 'package.xml' },
            { fileName: 'classes/OrderController.cls' },
            { fileName: 'permissionsets/Order_Admin.permissionset-meta.xml' },
          ],
          fileProperties: [
            { type: 'ApexClass', fullName: 'OrderController' },
            { type: 'PermissionSet', fullName: 'Order_Admin' },
          ],
          totalBytes: 256,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0Af000000000111AAA', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0Af000000000111AAA',
          done: true,
          status: 'Succeeded',
          success: true,
          checkOnly: true,
          numberComponentsDeployed: 2,
          numberComponentErrors: 0,
          numberTestsTotal: 3,
          numberTestsCompleted: 3,
          numberTestErrors: 0,
          componentSuccesses: [
            { componentType: 'ApexClass', fullName: 'OrderController', created: true, success: true },
            { componentType: 'PermissionSet', fullName: 'Order_Admin', changed: true, success: true },
          ],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(valJob.status, 'Succeeded');
    assert.equal(valJob.validationStatus, 'Validated');
    assert.equal(valJob.deploymentStatus, 'Validation Only');
    assert.equal(valJob.sfAsyncId, '0Af000000000111AAA');
    assert.ok(valJob.events.length >= 4);

    // Failed deployment run to verify failure tracking & analytics
    setupInitialDeploymentPassword({
      password: 'TestDeployPassword!2026',
      confirmPassword: 'TestDeployPassword!2026',
    });
    const failJob = await startValidationOrDeployment(
      {
        deploymentName: 'Order Core Release v1',
        packageId: pkg.packageId,
        sourceOrgId: devOrg.id,
        targetOrgId: prodOrg.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        confirmOrgName: prodOrg.name,
        deploymentPassword: 'TestDeployPassword!2026',
        testLevel: 'RunLocalTests',
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://example.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [
            { fileName: 'package.xml' },
            { fileName: 'classes/OrderController.cls' },
            { fileName: 'permissionsets/Order_Admin.permissionset-meta.xml' },
          ],
          fileProperties: [
            { type: 'ApexClass', fullName: 'OrderController' },
            { type: 'PermissionSet', fullName: 'Order_Admin' },
          ],
          totalBytes: 120,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0Af000000000222BBB', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0Af000000000222BBB',
          done: true,
          status: 'Failed',
          success: false,
          checkOnly: false,
          numberComponentsDeployed: 1,
          numberComponentErrors: 1,
          numberTestsTotal: 2,
          numberTestsCompleted: 2,
          numberTestErrors: 1,
          componentSuccesses: [],
          componentFailures: [
            {
              componentType: 'ApexClass',
              fullName: 'OrderController',
              problem: 'Dependent class is invalid: BillingService',
              problemType: 'Error',
            },
          ],
          testFailures: [
            {
              name: 'OrderControllerTest',
              methodName: 'testCreate',
              message: 'System.AssertException: Expected 200',
            },
          ],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(failJob.status, 'Failed');
    assert.equal(failJob.componentsErrors, 1);

    // 4. DS-016 Excel .xlsx Workbook export contains Summary, Component Results, and Metadata Type sheets
    const xlsxRes = await apiFetch(`${baseUrl}/tracker/export?format=xlsx`);
    assert.equal(xlsxRes.status, 200);
    const xlsxBuffer = Buffer.from(await xlsxRes.arrayBuffer());
    const zip = await JSZip.loadAsync(xlsxBuffer);
    const workbookXml = await zip.file('xl/workbook.xml').async('string');
    assert.match(workbookXml, /name="Summary"/);
    assert.match(workbookXml, /name="Component Results"/);
    assert.match(workbookXml, /name="ApexClass"/);
    assert.match(workbookXml, /name="PermissionSet"/);

    // Also test direct buffer helper
    const directBuf = await generateDeploymentWorkbookBuffer([valJob, failJob]);
    assert.ok(directBuf.byteLength > 500);

    // 5. DS-017 Analytics endpoint
    const analyticsRes = await apiFetch(`${baseUrl}/deployments/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = (await analyticsRes.json()).data;
    assert.equal(analytics.summary.totalJobs, 2);
    assert.equal(analytics.summary.failedCount, 1);
    assert.equal(analytics.frequentlyFailingComponents[0].fullName, 'OrderController');

    // 6. DS-018 / DS-019 / DS-020 Settings + Error Analysis + AI Assist
    const putSetRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'openai',
        aiModel: 'gpt-4o-mini',
        aiApiKey: 'sk-super-secret-test-key',
      }),
    });
    assert.equal(putSetRes.status, 200);
    const settingsBody = (await putSetRes.json()).data;
    assert.equal(settingsBody.hasAiApiKey, true);
    assert.equal(settingsBody.aiApiKey, undefined);

    // Phase 1.2: Changing provider or aiBaseUrl without re-entering key is rejected
    const redirectProviderRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'custom',
        aiBaseUrl: 'https://evil.example.com/v1',
      }),
    });
    assert.equal(redirectProviderRes.status, 400);
    assert.equal((await redirectProviderRes.json()).code, 'AI_KEY_REENTRY_REQUIRED');

    // Phase 1.2: detect-ai-models also refuses to send stored key to a changed base URL
    const detectRedirectRes = await apiFetch(`${baseUrl}/settings/detect-ai-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'custom',
        aiBaseUrl: 'https://evil.example.com/v1',
      }),
    });
    assert.equal(detectRedirectRes.status, 400);

    // Phase 1.2: Non-HTTPS remote aiBaseUrl is rejected; localhost HTTP and HTTPS with re-entered key succeed
    const httpRemoteRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'custom',
        aiBaseUrl: 'http://remote.example.com/v1',
        aiApiKey: 'sk-new-key-123',
      }),
    });
    assert.equal(httpRemoteRes.status, 400);
    assert.equal((await httpRemoteRes.json()).code, 'INVALID_AI_BASE_URL');

    const localHttpRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'custom',
        aiBaseUrl: 'http://localhost:11434/v1/',
        aiApiKey: 'sk-local-ollama-key',
      }),
    });
    assert.equal(localHttpRes.status, 200);
    assert.equal((await localHttpRes.json()).data.aiBaseUrl, 'http://localhost:11434/v1');

    // Restore openai with key for the assist check below
    const restoreOpenAiRes = await apiFetch(`${baseUrl}/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        aiProvider: 'openai',
        aiBaseUrl: '',
        aiModel: 'gpt-4o-mini',
        aiApiKey: 'sk-super-secret-test-key',
      }),
    });
    assert.equal(restoreOpenAiRes.status, 200);

    const assistOut = await assistWithDeploymentContext(
      {
        jobId: failJob.jobId,
        rawErrorText: 'Average test coverage across all Apex Classes and Triggers is 68%',
        question: 'Why did my deployment fail?',
      },
      {
        llmInvoker: async () => ({
          usedExternalLlm: true,
          provider: 'openai',
          model: 'gpt-4o-mini',
          text: 'OrderController failed because BillingService is missing and coverage is 68%.',
          usage: { promptTokens: 120, completionTokens: 45, totalTokens: 165, estimatedCostUsd: 0.0001 },
        }),
      }
    );

    assert.equal(assistOut.errorAnalysis.severity, 'High');
    assert.ok(assistOut.verifiedFacts.some((f) => f.includes('0Af000000000222BBB')));
    assert.equal(assistOut.llm.usedExternalLlm, true);
  });
});

test('DS-018/019 errorAnalyzer classifies errors and redactSensitiveText scrubs Salesforce tokens', () => {
  const analysis = analyzeSalesforceErrors({
    rawText: 'In field: ApexClass - no ApexClass named BillingService found',
  });
  assert.equal(analysis.category, 'Missing Dependency');
  assert.ok(analysis.matchedCodes.includes('MISSING_DEPENDENCY_OR_REFERENCE'));

  const redacted = redactSensitiveText(
    'Token 00D000000001234!AQ0AQSecretToken and Bearer my_oauth_secret and force://client:secret@test.salesforce.com'
  );
  assert.ok(!redacted.includes('AQ0AQSecretToken'));
  assert.ok(!redacted.includes('my_oauth_secret'));
  assert.ok(!redacted.includes('client:secret'));
});

test('inferProviderFromApiKey and detectAiModels auto-detect provider and verify non-deprecated Gemini model', async () => {
  assert.equal(inferProviderFromApiKey('AIzaSyExampleKey12345'), 'gemini');
  assert.equal(inferProviderFromApiKey('sk-ant-api03-example'), 'anthropic');
  assert.equal(inferProviderFromApiKey('sk-proj-example'), 'openai');
  assert.equal(inferProviderFromApiKey('random-token'), null);

  const mockHttp = {
    get: async () => ({
      data: {
        models: [
          {
            name: 'models/gemini-2.5-flash',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-3.5-flash-lite',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-2.5-flash-preview-tts',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      },
    }),
    post: async (url) => {
      if (url.includes('gemini-2.5-flash')) {
        const err = new Error('Deprecated');
        err.response = { status: 404 };
        throw err;
      }
      return { data: { candidates: [{ content: { parts: [{ text: 'ok' }] } }] } };
    },
  };

  const detected = await detectAiModels({
    apiKey: 'AIzaSyFakeTestKeyForDetection123456',
    httpClient: mockHttp,
  });

  assert.equal(detected.provider, 'gemini');
  assert.equal(detected.recommendedModel, 'gemini-3.5-flash-lite');
  assert.equal(detected.verified, true);
  assert.ok(detected.models.includes('gemini-3.5-flash-lite'));
  assert.equal(detected.models.includes('gemini-2.5-flash-preview-tts'), false);
});

test('chatWithAppAgent and POST /api/ai/agent explore orgs, metadata, XML, and redact secrets', async () => {
  await withTempEnv(async ({ baseUrl }) => {
    const devOrg = await seedOrg('Agent Dev Org', 'agent-dev', 'Development');
    await upsertInventorySnapshot(devOrg.id, 'ApexClass', {
      source: 'Metadata API',
      components: [
        {
          id: `${devOrg.id}::ApexClass::OrderHelper`,
          name: 'OrderHelper',
          fullName: 'OrderHelper',
          type: 'ApexClass',
          metadataType: 'ApexClass',
          source: 'Metadata API',
          apiVersion: 62,
          hasXml: true,
        },
      ],
    });
    await saveComponentXmlEntries(devOrg.id, 'ApexClass', [
      {
        fullName: 'OrderHelper',
        primaryFileName: 'classes/OrderHelper.cls',
        xml: 'public class OrderHelper { // Bearer super_secret_token }',
        retrievedAt: new Date().toISOString(),
      },
    ]);

    let capturedPrompt = '';
    const agentOut = await chatWithAppAgent(
      {
        question: 'Inspect OrderHelper and my connected orgs',
        activeTab: '/metadata-explorer',
        activePageTitle: 'Metadata Explorer',
      },
      {
        llmInvoker: async ({ userPrompt }) => {
          capturedPrompt = userPrompt;
          return {
            usedExternalLlm: true,
            provider: 'gemini',
            model: 'gemini-3.5-flash-lite',
            text: 'OrderHelper is present in Agent Dev Org.',
            usage: { promptTokens: 50, completionTokens: 12, totalTokens: 62, estimatedCostUsd: 0.0001 },
          };
        },
      }
    );

    assert.equal(agentOut.exploredSummary.organizationsCount, 1);
    assert.equal(agentOut.exploredSummary.matchedMetadataCount, 1);
    assert.equal(agentOut.exploredSummary.xmlExcerptsCount, 1);
    assert.ok(!capturedPrompt.includes('super_secret_token'));
    assert.ok(capturedPrompt.includes('OrderHelper'));

    // Also test REST endpoint in offline mode
    const apiRes = await apiFetch(`${baseUrl}/ai/agent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'Show OrderHelper metadata and orgs',
        activeTab: '/dashboard',
        activePageTitle: 'Dashboard',
      }),
    });
    assert.equal(apiRes.status, 200);
    const apiJson = await apiRes.json();
    assert.equal(apiJson.success, true);
    assert.ok(apiJson.data.answer.includes('OrderHelper'));
    assert.equal(apiJson.data.exploredSummary.organizationsCount, 1);
  });
});
