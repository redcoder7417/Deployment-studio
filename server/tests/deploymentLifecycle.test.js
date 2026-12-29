import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import env from '../src/config/env.js';
import { closeDatabase, getDatabase } from '../src/config/database.js';
import { encryptSecret } from '../src/services/cryptoService.js';
import { createOrganizationRecord } from '../src/services/organizationStore.js';
import {
  cancelDeploymentJob,
  getDeploymentBackupInfo,
  getDeploymentJob,
  previewDestructiveChanges,
  resumePendingDeploymentJobs,
  rollbackDeploymentJob,
  startDestructiveDeployment,
  startQuickDeploy,
  startValidationOrDeployment,
  syncDeploymentJobStatus,
  verifyRetrievedPackageCompleteness,
} from '../src/modules/deployments/deployment.service.js';
import JSZip from 'jszip';
import {
  assessQuickDeployEligibility,
  createDeploymentJob,
  updateDeploymentJob,
} from '../src/modules/deployments/deployment.store.js';
import { buildDeployRecentValidationSoap } from '../src/integrations/salesforce/salesforceXml.service.js';

async function withTempDeployEnv(fn) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-deploy-life-'));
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

async function seedOrgs() {
  const src = await createOrganizationRecord({
    name: 'Source Dev',
    alias: 'src-dev',
    environmentType: 'Development',
    connectionMethod: 'Access Token',
    instanceUrl: 'https://src.my.salesforce.com',
    organizationId: '00D000000000010',
    username: 'src@example.com',
    connectionStatus: 'Connected',
    encryptedAccessToken: encryptSecret('tok-src'),
  });
  const tgt = await createOrganizationRecord({
    name: 'Target UAT',
    alias: 'tgt-uat',
    environmentType: 'Sandbox',
    connectionMethod: 'Access Token',
    instanceUrl: 'https://tgt.my.salesforce.com',
    organizationId: '00D000000000020',
    username: 'tgt@example.com',
    connectionStatus: 'Connected',
    encryptedAccessToken: encryptSecret('tok-tgt'),
  });
  return { src, tgt };
}

test('Phase 1.3: Poll timeout marks job Unknown (not Failed), syncDeploymentJobStatus uses job apiVersion, and startup resumes Running jobs', async () => {
  await withTempDeployEnv(async () => {
    const { src, tgt } = await seedOrgs();

    // 1. Poll timeout results in Unknown
    const timedOutJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'validation',
        checkOnly: true,
        apiVersion: '61.0',
        zipFileBase64: 'UEsDBAoAAAAA',
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok-tgt' }),
        startDeployFn: async () => ({ asyncProcessId: '0AfTIMEOUT001', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfTIMEOUT001',
          done: false,
          status: 'InProgress',
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
        }),
        pollIntervalMs: 1,
        maxIntervalMs: 2,
        maxPolls: 2,
      }
    );

    assert.equal(timedOutJob.status, 'Unknown');
    assert.equal(timedOutJob.apiVersion, '61.0');
    assert.equal(timedOutJob.completedAt, null);
    assert.notEqual(timedOutJob.status, 'Failed');

    // Manual sync uses job.apiVersion and resolves Unknown -> Succeeded
    let capturedSyncVersion = null;
    const synced = await syncDeploymentJobStatus(timedOutJob.jobId, {
      authRunner: async (_orgId, fn) =>
        fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok-tgt' }),
      checkDeployStatusFn: async ({ apiVersion }) => {
        capturedSyncVersion = apiVersion;
        return {
          id: '0AfTIMEOUT001',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 3,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        };
      },
    });
    assert.equal(capturedSyncVersion, '61.0');
    assert.equal(synced.status, 'Succeeded');

    // 2. Startup resume picks up Running job with sfAsyncId & marks no-asyncId job Unknown
    const orphanedNoId = await createDeploymentJob({
      deploymentName: 'Crashed Before Submit',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'validation',
      checkOnly: true,
      apiVersion: '63.0',
      components: [{ metadataType: 'ApexClass', fullName: 'Foo' }],
    });
    await updateDeploymentJob(orphanedNoId.jobId, { status: 'Running' });

    const interruptedWithId = await createDeploymentJob({
      deploymentName: 'Long Running After Restart',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'validation',
      checkOnly: true,
      apiVersion: '60.0',
      components: [{ metadataType: 'ApexClass', fullName: 'Bar' }],
    });
    await updateDeploymentJob(interruptedWithId.jobId, {
      status: 'Running',
      sfAsyncId: '0AfRESUME002',
    });

    let resumePolledApiVersion = null;
    const resumed = await resumePendingDeploymentJobs({
      authRunner: async (_orgId, fn) =>
        fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok-tgt' }),
      checkDeployStatusFn: async ({ apiVersion }) => {
        resumePolledApiVersion = apiVersion;
        return {
          id: '0AfRESUME002',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        };
      },
      pollIntervalMs: 1,
      maxPolls: 2,
    });

    assert.equal(resumed.length, 1);
    await resumed[0].promise;

    const afterOrphan = await getDeploymentJob(orphanedNoId.jobId);
    assert.equal(afterOrphan.status, 'Unknown');

    const afterResume = await getDeploymentJob(interruptedWithId.jobId);
    assert.equal(afterResume.status, 'Succeeded');
    assert.equal(resumePolledApiVersion, '60.0');
  });
});

test('Phase 1.3 DB migration: adds api_version column to pre-existing deployment_jobs table cleanly', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-db-mig-'));
  const origOrgs = env.dataFilePath;
  const origDb = env.dbFilePath;
  const dbPath = path.join(tempDir, 'legacy.db');
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = dbPath;
  closeDatabase();

  try {
    // Seed a legacy deployment_jobs table without api_version
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(`
      CREATE TABLE deployment_jobs (
        job_id TEXT PRIMARY KEY,
        sf_async_id TEXT,
        package_id TEXT,
        package_name TEXT,
        deployment_name TEXT NOT NULL,
        source_org_id TEXT NOT NULL,
        source_org_name TEXT NOT NULL,
        target_org_id TEXT NOT NULL,
        target_org_name TEXT NOT NULL,
        target_env_type TEXT,
        operation_type TEXT NOT NULL,
        check_only INTEGER NOT NULL DEFAULT 1,
        test_level TEXT NOT NULL DEFAULT 'NoTestRun',
        run_tests_json TEXT,
        rollback_on_error INTEGER NOT NULL DEFAULT 1,
        ignore_warnings INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        validation_status TEXT NOT NULL,
        deployment_status TEXT NOT NULL,
        current_stage TEXT,
        component_count INTEGER NOT NULL DEFAULT 0,
        components_deployed INTEGER NOT NULL DEFAULT 0,
        components_errors INTEGER NOT NULL DEFAULT 0,
        tests_total INTEGER NOT NULL DEFAULT 0,
        tests_completed INTEGER NOT NULL DEFAULT 0,
        tests_failed INTEGER NOT NULL DEFAULT 0,
        error_message TEXT,
        details_json TEXT,
        components_json TEXT,
        initiated_by TEXT,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO deployment_jobs (
        job_id, deployment_name, source_org_id, source_org_name,
        target_org_id, target_org_name, operation_type, check_only,
        status, validation_status, deployment_status, started_at, created_at
      ) VALUES (
        'job-legacy-1', 'Legacy Job', 'src-1', 'Src', 'tgt-1', 'Tgt',
        'validation', 1, 'Succeeded', 'Validated', 'Validation Only',
        '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'
      );
    `);
    rawDb.close();

    const migratedDb = getDatabase();
    const cols = migratedDb.prepare('PRAGMA table_info(deployment_jobs)').all();
    assert.ok(cols.some((c) => c.name === 'api_version'));
    const legacyJob = await getDeploymentJob('job-legacy-1');
    assert.equal(legacyJob.deploymentName, 'Legacy Job');
    assert.equal(legacyJob.apiVersion, null);
  } finally {
    closeDatabase();
    env.dataFilePath = origOrgs;
    env.dbFilePath = origDb;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Phase 1.4: Cancel during startDeploy calls cancelDeploy once async ID arrives, stays Cancelling until confirmed, and reports failed cancel', async () => {
  await withTempDeployEnv(async () => {
    const { src, tgt } = await seedOrgs();

    // Part A: Cancel while startDeployFn is in-flight
    let resolveStartDeploy;
    const startDeployCalled = new Promise((res) => {
      resolveStartDeploy = res;
    });
    let releaseStartDeploy;
    const startDeployGate = new Promise((res) => {
      releaseStartDeploy = res;
    });

    let cancelDeployCalls = 0;
    let pollStep = 0;

    const initialJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        zipFileBase64: 'UEsDBAoAAAAA',
        waitForCompletion: false,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok-tgt' }),
        startDeployFn: async () => {
          resolveStartDeploy();
          await startDeployGate;
          return { asyncProcessId: '0AfINFLIGHT01', done: false };
        },
        cancelDeployFn: async ({ asyncProcessId }) => {
          cancelDeployCalls += 1;
          assert.equal(asyncProcessId, '0AfINFLIGHT01');
          return { id: asyncProcessId, done: false };
        },
        checkDeployStatusFn: async () => {
          pollStep += 1;
          if (pollStep === 1) {
            return {
              id: '0AfINFLIGHT01',
              done: false,
              status: 'Canceling',
              numberComponentsDeployed: 0,
              numberComponentErrors: 0,
              numberTestsTotal: 0,
              numberTestsCompleted: 0,
              numberTestErrors: 0,
            };
          }
          return {
            id: '0AfINFLIGHT01',
            done: true,
            status: 'Canceled',
            success: false,
            numberComponentsDeployed: 0,
            numberComponentErrors: 0,
            numberTestsTotal: 0,
            numberTestsCompleted: 0,
            numberTestErrors: 0,
            componentSuccesses: [],
            componentFailures: [],
            testFailures: [],
            codeCoverageWarnings: [],
          };
        },
        pollIntervalMs: 5,
        maxPolls: 5,
      }
    );

    await startDeployCalled;
    const cancellingJob = await cancelDeploymentJob(initialJob.jobId);
    assert.equal(cancellingJob.status, 'Cancelling');

    releaseStartDeploy();

    // Poll until background lifecycle settles after Salesforce confirms Canceled
    let finalJob = await getDeploymentJob(initialJob.jobId);
    for (let i = 0; i < 40 && finalJob.status === 'Cancelling'; i += 1) {
      await new Promise((r) => setTimeout(r, 15));
      finalJob = await getDeploymentJob(initialJob.jobId);
    }

    assert.equal(cancelDeployCalls, 1);
    assert.equal(finalJob.sfAsyncId, '0AfINFLIGHT01');
    assert.equal(finalJob.status, 'Cancelled');

    // Part B: Failed cancelDeploy reports failure and does NOT mark Cancelled
    const activeJob = await createDeploymentJob({
      deploymentName: 'Cancel Failure Test',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'deployment',
      checkOnly: false,
      components: [{ metadataType: 'ApexClass', fullName: 'Foo' }],
    });
    await updateDeploymentJob(activeJob.jobId, {
      status: 'Running',
      sfAsyncId: '0AfFAILCANCEL',
    });

    await assert.rejects(
      () =>
        cancelDeploymentJob(activeJob.jobId, {
          authRunner: async (_orgId, fn) =>
            fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok-tgt' }),
          cancelDeployFn: async () => {
            throw new Error('Salesforce rejected cancelDeploy');
          },
        }),
      (err) => err.code === 'CANCEL_DEPLOY_FAILED'
    );

    const afterFailedCancel = await getDeploymentJob(activeJob.jobId);
    assert.equal(afterFailedCancel.status, 'Running');
    assert.match(afterFailedCancel.errorMessage, /Failed to cancel deployment/i);
  });
});

test('Phase 1.5: Missing components check inspects retrieved.messages and fileProperties and blocks by default', async () => {
  await withTempDeployEnv(async () => {
    const { src, tgt } = await seedOrgs();

    // Unit check: missing PermissionSet + message reported
    const completeness = verifyRetrievedPackageCompleteness({
      requestedComponents: [
        { metadataType: 'ApexClass', fullName: 'AccountController' },
        { metadataType: 'PermissionSet', fullName: 'Missing_PermSet' },
      ],
      retrieved: {
        fileProperties: [
          { type: 'Package', fullName: 'package.xml', fileName: 'package.xml' },
          {
            type: 'ApexClass',
            fullName: 'AccountController',
            fileName: 'classes/AccountController.cls',
          },
        ],
        files: [
          { fileName: 'package.xml' },
          { fileName: 'classes/AccountController.cls' },
        ],
        messages: [
          {
            fileName: 'package.xml',
            problem: "Entity of type 'PermissionSet' named 'Missing_PermSet' cannot be found",
          },
        ],
      },
    });

    assert.equal(completeness.complete, false);
    assert.deepEqual(completeness.missingComponents, [
      { metadataType: 'PermissionSet', fullName: 'Missing_PermSet' },
    ]);
    assert.equal(completeness.retrievalMessages.length, 1);

    // End-to-end block check: startDeploy must NOT be invoked when retrieval has missing components
    let startDeployCalled = false;
    const blockedJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        components: [
          { metadataType: 'ApexClass', fullName: 'AccountController' },
          { metadataType: 'PermissionSet', fullName: 'Missing_PermSet' },
        ],
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://src.my.salesforce.com', accessToken: 'tok-src' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'classes/AccountController.cls' }],
          fileProperties: [
            { type: 'ApexClass', fullName: 'AccountController' },
          ],
          messages: [
            {
              fileName: 'package.xml',
              problem: "Entity of type 'PermissionSet' named 'Missing_PermSet' cannot be found",
            },
          ],
          totalBytes: 120,
        }),
        startDeployFn: async () => {
          startDeployCalled = true;
          return { asyncProcessId: '0AfSHOULDNOTRUN' };
        },
      }
    );

    assert.equal(startDeployCalled, false);
    assert.equal(blockedJob.status, 'Failed');
    assert.match(blockedJob.errorMessage, /PermissionSet:Missing_PermSet/);
    assert.match(blockedJob.errorMessage, /cannot be found/);
    assert.equal(blockedJob.details.missingComponents.length, 1);
  });
});

import { updateWorkspaceSettings } from '../src/modules/settings/settings.store.js';

test('Phase 2.1 & 2.4: Enforces requireValidationBeforeProd (same content), defaultTestLevel, rollbackOnError, and sync Canceled with job apiVersion', async () => {
  await withTempDeployEnv(async () => {
    const src = await createOrganizationRecord({
      name: 'Src Sandbox',
      alias: 'src-sbx',
      environmentType: 'Sandbox',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://src.my.salesforce.com',
      organizationId: '00D000000000030',
      username: 'src@example.com',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('tok-src'),
    });
    const prod = await createOrganizationRecord({
      name: 'Prod Org',
      alias: 'prod-org',
      environmentType: 'Production',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://prod.my.salesforce.com',
      organizationId: '00D000000000040',
      username: 'prod@example.com',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('tok-prod'),
    });

    await updateWorkspaceSettings({
      requireValidationBeforeProd: true,
      defaultTestLevel: 'RunLocalTests',
      rollbackOnError: false,
    });

    const pkgComponents = [{ metadataType: 'ApexClass', fullName: 'OrderController' }];

    // 1. Production deployment without prior matching validation must be blocked
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          sourceOrgId: src.id,
          targetOrgId: prod.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          components: pkgComponents,
        }),
      (err) => err.code === 'PROD_VALIDATION_REQUIRED'
    );

    // 2. Validate package A cleanly (and capture defaultTestLevel / rollbackOnError passed to startDeploy)
    let capturedDeployOptions = null;
    const valJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: prod.id,
        operationType: 'validation',
        checkOnly: true,
        apiVersion: '64.0',
        components: pkgComponents,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://prod.my.salesforce.com', accessToken: 'tok-prod' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'classes/OrderController.cls' }],
          fileProperties: [{ type: 'ApexClass', fullName: 'OrderController' }],
          messages: [],
          totalBytes: 100,
        }),
        startDeployFn: async ({ deployOptions }) => {
          capturedDeployOptions = deployOptions;
          return { asyncProcessId: '0AfVALPROD1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfVALPROD1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 1,
          numberTestsCompleted: 1,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(valJob.status, 'Succeeded');
    assert.equal(capturedDeployOptions.testLevel, 'RunLocalTests');
    assert.equal(capturedDeployOptions.rollbackOnError, false);

    // 3. Different package content is still blocked against Production
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          sourceOrgId: src.id,
          targetOrgId: prod.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          apiVersion: '64.0',
          components: [
            ...pkgComponents,
            { metadataType: 'ApexClass', fullName: 'AddedLaterClass' },
          ],
        }),
      (err) => err.code === 'PROD_VALIDATION_REQUIRED'
    );

    // 4. Exact same package content succeeds and inherits workspace defaultTestLevel & rollbackOnError
    let prodDeployOpts = null;
    const prodJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: prod.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        confirmOrgName: prod.name,
        apiVersion: '64.0',
        components: pkgComponents,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://prod.my.salesforce.com', accessToken: 'tok-prod' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [{ fileName: 'classes/OrderController.cls' }],
          fileProperties: [{ type: 'ApexClass', fullName: 'OrderController' }],
          messages: [],
          totalBytes: 100,
        }),
        startDeployFn: async ({ deployOptions }) => {
          prodDeployOpts = deployOptions;
          return { asyncProcessId: '0AfDEPPROD1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfDEPPROD1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 1,
          numberTestsCompleted: 1,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );
    assert.equal(prodJob.status, 'Succeeded');
    assert.equal(prodDeployOpts.testLevel, 'RunLocalTests');
    assert.equal(prodDeployOpts.rollbackOnError, false);

    // 5. syncDeploymentJobStatus handles Salesforce Canceled using job's stored apiVersion
    const cancellingJob = await createDeploymentJob({
      deploymentName: 'Sync Canceled Check',
      sourceOrg: src,
      targetOrg: prod,
      operationType: 'deployment',
      checkOnly: false,
      apiVersion: '59.0',
      components: pkgComponents,
    });
    await updateDeploymentJob(cancellingJob.jobId, {
      status: 'Cancelling',
      sfAsyncId: '0AfSYNCCANCEL',
    });

    let capturedSyncApiVer = null;
    const syncedCanceled = await syncDeploymentJobStatus(cancellingJob.jobId, {
      authRunner: async (_orgId, fn) =>
        fn({ instanceUrl: 'https://prod.my.salesforce.com', accessToken: 'tok-prod' }),
      checkDeployStatusFn: async ({ apiVersion }) => {
        capturedSyncApiVer = apiVersion;
        return {
          id: '0AfSYNCCANCEL',
          done: true,
          status: 'Canceled',
          success: false,
          numberComponentsDeployed: 0,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        };
      },
    });
    assert.equal(capturedSyncApiVer, '59.0');
    assert.equal(syncedCanceled.status, 'Cancelled');
    assert.ok(
      syncedCanceled.events.some((e) => e.stage === 'Cancelled')
    );
  });
});

test('Phase 4.1: Quick deploy via deployRecentValidation enforces test/window/single-use eligibility', async () => {
  const soap = buildDeployRecentValidationSoap('sess-1', '0AfVALID123');
  assert.match(soap, /<met:deployRecentValidation>/);
  assert.match(soap, /<met:validationId>0AfVALID123<\/met:validationId>/);

  await withTempDeployEnv(async () => {
    const { src, tgt } = await seedOrgs();

    // Ineligible when NoTestRun (testsTotal === 0)
    const noTestVal = await createDeploymentJob({
      deploymentName: 'No Test Validation',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'validation',
      checkOnly: true,
      testLevel: 'NoTestRun',
      components: [{ metadataType: 'ApexClass', fullName: 'Foo' }],
    });
    await updateDeploymentJob(noTestVal.jobId, {
      status: 'Succeeded',
      sfAsyncId: '0AfNOTEST',
      testsTotal: 0,
      completedAt: new Date().toISOString(),
    });
    const noTestFetched = await getDeploymentJob(noTestVal.jobId);
    assert.equal(noTestFetched.quickDeployEligible, false);

    await assert.rejects(
      () => startQuickDeploy(noTestVal.jobId, { confirmDeploy: true }),
      (err) => err.code === 'QUICK_DEPLOY_INELIGIBLE'
    );

    // Eligible validation with passing Apex tests -> Quick Deploy succeeds and blocks reuse
    const validWithTests = await createDeploymentJob({
      deploymentName: 'Tested Validation',
      sourceOrg: src,
      targetOrg: tgt,
      operationType: 'validation',
      checkOnly: true,
      apiVersion: '65.0',
      testLevel: 'RunLocalTests',
      components: [{ metadataType: 'ApexClass', fullName: 'Foo' }],
    });
    await updateDeploymentJob(validWithTests.jobId, {
      status: 'Succeeded',
      sfAsyncId: '0AfVALIDTESTED',
      testsTotal: 5,
      testsCompleted: 5,
      testsFailed: 0,
      completedAt: new Date().toISOString(),
    });

    const qdJob = await startQuickDeploy(
      validWithTests.jobId,
      { confirmDeploy: true, waitForCompletion: true },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok' }),
        deployRecentValidationFn: async ({ validationId, apiVersion }) => {
          assert.equal(validationId, '0AfVALIDTESTED');
          assert.equal(apiVersion, '65.0');
          return { asyncProcessId: '0AfQUICK001', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfQUICK001',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(qdJob.status, 'Succeeded');
    assert.equal(qdJob.sourceValidationJobId, validWithTests.jobId);
    assert.equal(qdJob.sfAsyncId, '0AfQUICK001');

    // Reusing the same validation is now blocked
    const reusedCheck = await getDeploymentJob(validWithTests.jobId);
    assert.equal(reusedCheck.quickDeployEligible, false);
    await assert.rejects(
      () => startQuickDeploy(validWithTests.jobId, { confirmDeploy: true }),
      (err) => err.code === 'QUICK_DEPLOY_INELIGIBLE'
    );

    // Expired (>10 days old) validation is ineligible
    const oldEligible = assessQuickDeployEligibility({
      checkOnly: true,
      status: 'Succeeded',
      sfAsyncId: '0AfOLD',
      testLevel: 'RunLocalTests',
      testsTotal: 2,
      testsFailed: 0,
      completedAt: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(),
    });
    assert.equal(oldEligible.eligible, false);
  });
});

test('Phase 4.2: Pre-deploy target backup captures prior ZIP, rollback restores changed components and lists newly created components needing destructive change', async () => {
  await withTempDeployEnv(async () => {
    const { src, tgt } = await seedOrgs();
    const pkgComponents = [
      { metadataType: 'ApexClass', fullName: 'ExistingSvc' },
      { metadataType: 'ApexClass', fullName: 'BrandNewHelper' },
    ];

    let capturedRollbackZip = null;
    const deployedJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: tgt.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        apiVersion: '65.0',
        components: pkgComponents,
        waitForCompletion: true,
      },
      {
        authRunner: async (orgId, fn) =>
          fn({
            instanceUrl:
              orgId === src.id
                ? 'https://src.my.salesforce.com'
                : 'https://tgt.my.salesforce.com',
            accessToken: 'tok',
          }),
        retrieveZipFn: async ({ instanceUrl }) => {
          if (instanceUrl.includes('src.my.salesforce.com')) {
            return {
              zipFileBase64: 'SOURCE_ZIP_B64',
              files: [
                { fileName: 'package.xml' },
                { fileName: 'classes/ExistingSvc.cls' },
                { fileName: 'classes/BrandNewHelper.cls' },
              ],
              fileProperties: [
                { type: 'ApexClass', fullName: 'ExistingSvc' },
                { type: 'ApexClass', fullName: 'BrandNewHelper' },
              ],
              messages: [],
              totalBytes: 300,
            };
          }
          // Target org only has ExistingSvc; BrandNewHelper is brand new
          return {
            zipFileBase64: 'TARGET_BACKUP_ZIP_B64',
            files: [
              { fileName: 'package.xml' },
              { fileName: 'classes/ExistingSvc.cls' },
            ],
            fileProperties: [{ type: 'ApexClass', fullName: 'ExistingSvc' }],
            messages: [
              {
                fileName: 'package.xml',
                problem: "Entity of type 'ApexClass' named 'BrandNewHelper' cannot be found",
              },
            ],
            totalBytes: 150,
          };
        },
        startDeployFn: async () => ({ asyncProcessId: '0AfDEPLOYBK1', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfDEPLOYBK1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 2,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [
            { componentType: 'ApexClass', fullName: 'ExistingSvc', changed: true, created: false, success: true },
            { componentType: 'ApexClass', fullName: 'BrandNewHelper', changed: false, created: true, success: true },
          ],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(deployedJob.status, 'Succeeded');
    assert.equal(deployedJob.hasBackup, true);

    const backupInfo = await getDeploymentBackupInfo(deployedJob.jobId);
    assert.equal(backupInfo.hasZipArchive, true);
    assert.deepEqual(backupInfo.restorableComponents, [
      { metadataType: 'ApexClass', fullName: 'ExistingSvc' },
    ]);
    assert.deepEqual(backupInfo.createdComponentsNeedingDestructiveChange, [
      { metadataType: 'ApexClass', fullName: 'BrandNewHelper' },
    ]);

    const rollbackRes = await rollbackDeploymentJob(
      deployedJob.jobId,
      { confirmDeploy: true, waitForCompletion: true },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok' }),
        startDeployFn: async ({ zipFileBase64 }) => {
          capturedRollbackZip = zipFileBase64;
          return { asyncProcessId: '0AfROLLBACK1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfROLLBACK1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 1,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(capturedRollbackZip, 'TARGET_BACKUP_ZIP_B64');
    assert.equal(rollbackRes.rollbackJob.status, 'Succeeded');
    assert.equal(rollbackRes.rollbackJob.rollbackOfJobId, deployedJob.jobId);
    assert.deepEqual(rollbackRes.createdComponentsNeedingDestructiveChange, [
      { metadataType: 'ApexClass', fullName: 'BrandNewHelper' },
    ]);
  });
});

test('Phase 4.3: Destructive changes generate destructiveChanges.xml ZIP, enforce typed confirmation, and pass purgeOnDelete', async () => {
  await withTempDeployEnv(async () => {
    const { tgt } = await seedOrgs();
    const deleteComponents = [
      { metadataType: 'ApexClass', fullName: 'ObsoleteHelper' },
      { metadataType: 'CustomField', fullName: 'Account.Legacy_Code__c' },
    ];

    const preview = await previewDestructiveChanges({
      targetOrgId: tgt.id,
      components: deleteComponents,
      placement: 'pre',
    });
    assert.equal(preview.destructiveFileName, 'destructiveChanges.xml');
    assert.equal(preview.requiredConfirmationText, `DELETE ${tgt.name}`);
    assert.match(preview.destructiveChangesXml, /<members>ObsoleteHelper<\/members>/);
    assert.match(preview.destructiveChangesXml, /<name>ApexClass<\/name>/);

    // Typed confirmation mismatch must fail
    await assert.rejects(
      () =>
        startDestructiveDeployment({
          targetOrgId: tgt.id,
          confirmDeploy: true,
          confirmDestructiveText: 'WRONG TEXT',
          components: deleteComponents,
        }),
      (err) => err.code === 'DESTRUCTIVE_CONFIRMATION_REQUIRED'
    );

    let capturedZipBase64 = null;
    let capturedOpts = null;
    const delJob = await startDestructiveDeployment(
      {
        targetOrgId: tgt.id,
        confirmDeploy: true,
        confirmDestructiveText: `DELETE ${tgt.name}`,
        purgeOnDelete: true,
        components: deleteComponents,
        skipBackup: true,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://tgt.my.salesforce.com', accessToken: 'tok' }),
        startDeployFn: async ({ zipFileBase64, deployOptions }) => {
          capturedZipBase64 = zipFileBase64;
          capturedOpts = deployOptions;
          return { asyncProcessId: '0AfDESTRUCT1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfDESTRUCT1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: 2,
          numberComponentErrors: 0,
          numberTestsTotal: 0,
          numberTestsCompleted: 0,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(delJob.status, 'Succeeded');
    assert.equal(delJob.operationType, 'destructive');
    assert.equal(capturedOpts.purgeOnDelete, true);

    const zip = await JSZip.loadAsync(Buffer.from(capturedZipBase64, 'base64'));
    const pkgXml = await zip.file('package.xml').async('string');
    const destrXml = await zip.file('destructiveChanges.xml').async('string');
    assert.ok(!pkgXml.includes('ObsoleteHelper'));
    assert.match(destrXml, /<members>ObsoleteHelper<\/members>/);
    assert.match(destrXml, /<members>Account\.Legacy_Code__c<\/members>/);
  });
});

test('Phase 4.4: Production guardrails require org name confirmation, default to RunLocalTests, and block Critical risk unless overridden', async () => {
  await withTempDeployEnv(async () => {
    const { src } = await seedOrgs();
    const prod = await createOrganizationRecord({
      name: 'ACME Production',
      alias: 'acme-prod',
      environmentType: 'Production',
      connectionMethod: 'Access Token',
      instanceUrl: 'https://prod.my.salesforce.com',
      organizationId: '00D000000000099',
      username: 'prod@example.com',
      connectionStatus: 'Connected',
      encryptedAccessToken: encryptSecret('tok-prod'),
    });

    // Use enough high-impact components so analyzePackageRisk scores >= 75 (Critical)
    const criticalComponents = [
      { metadataType: 'Profile', fullName: 'Admin' },
      { metadataType: 'PermissionSet', fullName: 'Super_Access' },
      { metadataType: 'Flow', fullName: 'Billing_Master_Flow' },
      { metadataType: 'ApexTrigger', fullName: 'AccountTrigger' },
      { metadataType: 'ApexClass', fullName: 'BillingEngine' },
      { metadataType: 'SharingRules', fullName: 'Account' },
    ];

    // Pre-satisfy validation guardrail with matching components
    await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: prod.id,
        operationType: 'validation',
        checkOnly: true,
        testLevel: 'RunLocalTests',
        apiVersion: '64.0',
        components: criticalComponents,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://prod.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [],
          fileProperties: criticalComponents.map((c) => ({
            type: c.metadataType,
            fullName: c.fullName,
          })),
          messages: [],
          totalBytes: 100,
        }),
        startDeployFn: async () => ({ asyncProcessId: '0AfVALCRIT1', done: false }),
        checkDeployStatusFn: async () => ({
          id: '0AfVALCRIT1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: criticalComponents.length,
          numberComponentErrors: 0,
          numberTestsTotal: 2,
          numberTestsCompleted: 2,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    // 1. Missing confirmOrgName must reject
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          sourceOrgId: src.id,
          targetOrgId: prod.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          confirmOrgName: 'Wrong Org Name',
          apiVersion: '64.0',
          components: criticalComponents,
        }),
      (err) => err.code === 'PROD_ORG_NAME_CONFIRMATION_REQUIRED'
    );

    // 2. Critical risk must reject without an override reason
    await assert.rejects(
      () =>
        startValidationOrDeployment({
          sourceOrgId: src.id,
          targetOrgId: prod.id,
          operationType: 'deployment',
          checkOnly: false,
          confirmDeploy: true,
          confirmOrgName: prod.name,
          apiVersion: '64.0',
          components: criticalComponents,
        }),
      (err) => err.code === 'CRITICAL_RISK_BLOCKED'
    );

    // 3. Explicit override reason allows deployment, defaults testLevel to RunLocalTests, and persists guardrail metadata
    let capturedTestLevel = null;
    const prodJob = await startValidationOrDeployment(
      {
        sourceOrgId: src.id,
        targetOrgId: prod.id,
        operationType: 'deployment',
        checkOnly: false,
        confirmDeploy: true,
        confirmOrgName: prod.name,
        criticalRiskOverrideReason: 'Approved emergency tax patch CHG-9001',
        apiVersion: '64.0',
        components: criticalComponents,
        skipBackup: true,
        waitForCompletion: true,
      },
      {
        authRunner: async (_orgId, fn) =>
          fn({ instanceUrl: 'https://prod.my.salesforce.com', accessToken: 'tok' }),
        retrieveZipFn: async () => ({
          zipFileBase64: 'UEsDBAoAAAAA',
          files: [],
          fileProperties: criticalComponents.map((c) => ({
            type: c.metadataType,
            fullName: c.fullName,
          })),
          messages: [],
          totalBytes: 100,
        }),
        startDeployFn: async ({ deployOptions }) => {
          capturedTestLevel = deployOptions.testLevel;
          return { asyncProcessId: '0AfPRODCRIT1', done: false };
        },
        checkDeployStatusFn: async () => ({
          id: '0AfPRODCRIT1',
          done: true,
          status: 'Succeeded',
          success: true,
          numberComponentsDeployed: criticalComponents.length,
          numberComponentErrors: 0,
          numberTestsTotal: 2,
          numberTestsCompleted: 2,
          numberTestErrors: 0,
          componentSuccesses: [],
          componentFailures: [],
          testFailures: [],
          codeCoverageWarnings: [],
        }),
        pollIntervalMs: 1,
      }
    );

    assert.equal(prodJob.status, 'Succeeded');
    assert.equal(capturedTestLevel, 'RunLocalTests');
    assert.equal(prodJob.riskLevel, 'Critical');
    assert.equal(prodJob.confirmedOrgName, prod.name);
    assert.equal(
      prodJob.riskOverrideReason,
      'Approved emergency tax patch CHG-9001'
    );
    assert.ok(
      prodJob.events.some(
        (e) =>
          e.stage === 'Critical Risk Override' &&
          e.message.includes('CHG-9001')
      )
    );
  });
});
