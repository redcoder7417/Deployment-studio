import { getDatabase } from '../../config/database.js';
import { listOrganizations } from '../../services/organizationStore.js';
import { listComparisonRuns } from '../comparison/comparison.store.js';
import {
  getDependencyAnalysisById,
  listDependencyAnalyses,
} from '../dependencies/dependency.store.js';
import {
  computeDeploymentAnalytics,
  getDeploymentJobById,
  listDeploymentJobs,
} from '../deployments/deployment.store.js';
import {
  getDeploymentPackageById,
  listDeploymentPackages,
} from '../packages/package.store.js';
import { listRiskAssessments } from '../risk/risk.store.js';
import { getWorkspaceSettings } from '../settings/settings.store.js';
import { redactSensitiveText } from './llmClient.service.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'which', 'where',
  'when', 'how', 'why', 'who', 'can', 'could', 'would', 'should', 'show', 'list',
  'tell', 'give', 'find', 'check', 'explain', 'about', 'have', 'has', 'are', 'was',
  'were', 'been', 'into', 'onto', 'your', 'our', 'all', 'any', 'org', 'orgs',
  'organization', 'organizations', 'metadata', 'component', 'components', 'deploy',
  'deployment', 'deployments', 'package', 'packages', 'app', 'please', 'help',
]);

function extractSearchKeywords(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9_.-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 6);
}

/**
 * Safely inspects every operational store in Deploy Studio (without exposing tokens or API keys)
 * so the collapsible AI Agent sidebar can answer questions grounded in real workspace state.
 */
export async function exploreWorkspaceContext({
  question = '',
  activeTab = '',
  activePageTitle = '',
  packageDraft = null,
  jobId = null,
} = {}) {
  const db = getDatabase();

  // 1. Connected & disconnected organizations (sanitized — zero tokens)
  const orgs = await listOrganizations();
  const orgMap = new Map(orgs.map((o) => [o.id, o]));
  const organizationsSummary = orgs.map((o) => ({
    id: o.id,
    name: o.name,
    alias: o.alias,
    environmentType: o.environmentType,
    username: o.username,
    organizationId: o.organizationId,
    instanceUrl: o.instanceUrl,
    connectionStatus: o.connectionStatus,
    connectionMethod: o.connectionMethod,
    lastConnected: o.lastConnected,
  }));

  // 2. Metadata inventory counts across orgs & types
  const invCountRows = db
    .prepare(
      `SELECT organization_id, metadata_type, COUNT(*) AS cnt
       FROM metadata_inventory
       WHERE inventory_state = 'Active'
       GROUP BY organization_id, metadata_type
       ORDER BY cnt DESC`
    )
    .all();

  const inventoryByOrg = {};
  for (const row of invCountRows) {
    const org = orgMap.get(row.organization_id);
    const label = org ? `${org.name} (${org.alias})` : row.organization_id;
    if (!inventoryByOrg[label]) {
      inventoryByOrg[label] = { totalComponents: 0, types: {} };
    }
    inventoryByOrg[label].totalComponents += Number(row.cnt || 0);
    inventoryByOrg[label].types[row.metadata_type] = Number(row.cnt || 0);
  }

  // 3. Keyword search across cached metadata components & cached XML/Apex excerpts
  const keywords = extractSearchKeywords(question);
  let matchedMetadata = [];
  let xmlExcerpts = [];

  if (keywords.length > 0) {
    const clauses = keywords.map(
      () =>
        '(LOWER(full_name) LIKE ? OR LOWER(metadata_type) LIKE ? OR LOWER(COALESCE(last_modified_by, \'\')) LIKE ? OR LOWER(COALESCE(file_name, \'\')) LIKE ?)'
    );
    const params = [];
    for (const kw of keywords) {
      const pattern = `%${kw}%`;
      params.push(pattern, pattern, pattern, pattern);
    }

    const rows = db
      .prepare(
        `SELECT organization_id, metadata_type, full_name, namespace_prefix,
                api_version, last_modified_date, last_modified_by, has_xml, source
         FROM metadata_inventory
         WHERE inventory_state = 'Active' AND (${clauses.join(' OR ')})
         ORDER BY last_modified_date DESC
         LIMIT 30`
      )
      .all(...params);

    matchedMetadata = rows.map((r) => ({
      organization: orgMap.get(r.organization_id)?.alias || r.organization_id,
      metadataType: r.metadata_type,
      fullName: r.full_name,
      namespacePrefix: r.namespace_prefix || null,
      apiVersion: r.api_version || null,
      lastModifiedDate: r.last_modified_date || null,
      lastModifiedBy: r.last_modified_by || null,
      hasCachedXml: Boolean(r.has_xml),
    }));

    // Retrieve redacted XML/code excerpts for up to 3 cached matches
    const xmlClauses = keywords.map(() => '(LOWER(full_name) LIKE ? OR LOWER(metadata_type) LIKE ?)');
    const xmlParams = [];
    for (const kw of keywords) {
      const pattern = `%${kw}%`;
      xmlParams.push(pattern, pattern);
    }
    const xmlRows = db
      .prepare(
        `SELECT organization_id, metadata_type, full_name, primary_file_name, xml_content, retrieved_at
         FROM metadata_xml_cache
         WHERE (${xmlClauses.join(' OR ')}) AND xml_content IS NOT NULL
         ORDER BY retrieved_at DESC
         LIMIT 3`
      )
      .all(...xmlParams);

    xmlExcerpts = xmlRows.map((x) => ({
      organization: orgMap.get(x.organization_id)?.alias || x.organization_id,
      metadataType: x.metadata_type,
      fullName: x.full_name,
      fileName: x.primary_file_name,
      retrievedAt: x.retrieved_at,
      excerpt: redactSensitiveText(String(x.xml_content || '').slice(0, 1200)),
    }));
  }

  // 4. Org Comparisons (recent + latest diff sample)
  const comparisons = await listComparisonRuns({ limit: 6 });
  let latestComparisonDiffs = [];
  if (comparisons.length > 0) {
    const latestId = comparisons[0].comparisonId;
    const diffRows = db
      .prepare(
        `SELECT metadata_type, full_name, change_type, change_summary
         FROM org_comparison_items
         WHERE comparison_id = ? AND change_type != 'Unchanged'
         LIMIT 25`
      )
      .all(latestId);
    latestComparisonDiffs = diffRows.map((d) => ({
      metadataType: d.metadata_type,
      fullName: d.full_name,
      changeType: d.change_type,
      changeSummary: d.change_summary,
    }));
  }

  // 5. Saved Packages & Active Unsaved Package Draft
  const savedPackages = await listDeploymentPackages({ limit: 10 });
  const recentPackageDetails = [];
  for (const pkg of savedPackages.slice(0, 3)) {
    const fullPkg = await getDeploymentPackageById(pkg.packageId).catch(() => null);
    if (fullPkg) {
      recentPackageDetails.push({
        packageId: fullPkg.packageId,
        name: fullPkg.name,
        version: fullPkg.currentVersion,
        apiVersion: fullPkg.apiVersion,
        componentCount: fullPkg.componentCount,
        components: (fullPkg.components || []).slice(0, 30),
      });
    }
  }

  // 6. Dependency Analyses
  const depAnalyses = await listDependencyAnalyses({ limit: 5 });
  let latestDependencyDetails = null;
  if (depAnalyses.length > 0) {
    const fullDep = await getDependencyAnalysisById(depAnalyses[0].analysisId).catch(() => null);
    if (fullDep) {
      latestDependencyDetails = {
        analysisId: fullDep.analysisId,
        packageName: fullDep.packageName,
        sourceOrg: fullDep.sourceOrg?.name,
        targetOrg: fullDep.targetOrg?.name,
        summary: fullDep.summary,
        missingOrKeyEdges: (fullDep.edges || [])
          .filter((e) => e.missingStatus !== 'PresentInBoth' || e.confidence === 'Unknown')
          .slice(0, 25),
      };
    }
  }

  // 7. Risk Assessments
  const riskAssessments = await listRiskAssessments({ limit: 5 });

  // 8. Deployment & Validation Jobs + Analytics + Highlighted Job
  const analytics = await computeDeploymentAnalytics();
  const jobs = await listDeploymentJobs({ limit: 12 });
  let inspectedJob = jobId ? await getDeploymentJobById(jobId).catch(() => null) : null;
  if (!inspectedJob) {
    const latestFailed = jobs.find((j) => j.status === 'Failed');
    if (latestFailed) {
      inspectedJob = await getDeploymentJobById(latestFailed.jobId).catch(() => null);
    }
  }

  // 9. Sanitized Workspace Settings
  const settings = await getWorkspaceSettings();

  return {
    activeView: {
      path: activeTab || '/',
      pageTitle: activePageTitle || 'Deploy Studio',
    },
    organizations: organizationsSummary,
    metadataInventorySummary: inventoryByOrg,
    matchedMetadata,
    xmlExcerpts,
    recentComparisons: comparisons,
    latestComparisonDiffs,
    activePackageDraft: packageDraft
      ? {
          name: packageDraft.name || '(Unsaved Draft)',
          apiVersion: packageDraft.apiVersion,
          sourceOrgId: packageDraft.sourceOrgId || null,
          targetOrgId: packageDraft.targetOrgId || null,
          componentCount: Array.isArray(packageDraft.components)
            ? packageDraft.components.length
            : 0,
          components: (packageDraft.components || []).slice(0, 40),
        }
      : null,
    savedPackages: recentPackageDetails,
    dependencyAnalyses: depAnalyses,
    latestDependencyDetails,
    riskAssessments,
    deploymentAnalytics: analytics,
    recentDeploymentJobs: jobs.map((j) => ({
      jobId: j.jobId,
      deploymentName: j.deploymentName,
      operationType: j.operationType,
      status: j.status,
      validationStatus: j.validationStatus,
      deploymentStatus: j.deploymentStatus,
      sourceOrg: j.sourceOrg?.name,
      targetOrg: j.targetOrg?.name,
      componentCount: j.componentCount,
      componentsErrors: j.componentsErrors,
      testsFailed: j.testsFailed,
      errorMessage: j.errorMessage,
      startedAt: j.startedAt,
      completedAt: j.completedAt,
    })),
    inspectedJob: inspectedJob
      ? {
          jobId: inspectedJob.jobId,
          deploymentName: inspectedJob.deploymentName,
          operationType: inspectedJob.operationType,
          status: inspectedJob.status,
          errorMessage: inspectedJob.errorMessage,
          componentFailures: inspectedJob.details?.componentFailures || [],
          testFailures: inspectedJob.details?.testFailures || [],
        }
      : null,
    workspaceSettings: {
      defaultApiVersion: settings.defaultApiVersion,
      defaultTestLevel: settings.defaultTestLevel,
      rollbackOnError: settings.rollbackOnError,
      requireValidationBeforeProd: settings.requireValidationBeforeProd,
      aiProvider: settings.aiProvider,
      aiModel: settings.aiModel,
    },
  };
}
