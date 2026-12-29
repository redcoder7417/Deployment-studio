import { AppError } from '../../utils/AppError.js';
import { getComparisonById } from '../comparison/comparison.store.js';
import { getDependencyAnalysisById } from '../dependencies/dependency.store.js';
import { buildDependencyGraph } from '../dependencies/dependencyGraph.service.js';
import { getDeploymentJobById } from '../deployments/deployment.store.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import { getRiskAssessmentById } from '../risk/risk.store.js';
import { analyzeSalesforceErrors } from './errorAnalyzer.service.js';
import { invokeConfiguredLlm, listAiUsageLogs } from './llmClient.service.js';
import { exploreWorkspaceContext } from './workspaceExplorer.service.js';

/**
 * Generates deterministic + optionally LLM-enriched diagnostics across
 * deployment/validation errors, dependency graphs, risk reports, packages, and comparisons.
 * AI never autonomously executes deployments or overrides Salesforce validation results.
 */
export async function assistWithDeploymentContext(
  {
    jobId = null,
    analysisId = null,
    assessmentId = null,
    comparisonId = null,
    packageId = null,
    rawErrorText = '',
    question = '',
  } = {},
  { llmInvoker = invokeConfiguredLlm, signal = undefined } = {}
) {
  if (
    !jobId &&
    !analysisId &&
    !assessmentId &&
    !comparisonId &&
    !packageId &&
    !String(rawErrorText || '').trim() &&
    !String(question || '').trim()
  ) {
    throw new AppError(
      'Provide a deployment job, analysis, comparison, package, error log, or question.',
      400,
      'VALIDATION_ERROR'
    );
  }

  const job = jobId ? await getDeploymentJobById(jobId) : null;
  const depAnalysis = analysisId ? await getDependencyAnalysisById(analysisId) : null;
  const depGraph = depAnalysis ? buildDependencyGraph(depAnalysis) : null;
  const risk = assessmentId ? await getRiskAssessmentById(assessmentId) : null;
  const comparison = comparisonId ? await getComparisonById(comparisonId) : null;
  const pkg = packageId ? await getDeploymentPackageById(packageId) : null;

  const errorAnalysis = analyzeSalesforceErrors({ rawText: rawErrorText, job });

  const verifiedFacts = [...errorAnalysis.verifiedFacts];
  const assumptions = [...errorAnalysis.assumptions];
  const recommendations = new Set(errorAnalysis.troubleshootingSteps);

  if (pkg) {
    verifiedFacts.push(
      `Package "${pkg.name}" v${pkg.currentVersion} contains ${pkg.componentCount} component(s) targeting API v${pkg.apiVersion}.`
    );
  }

  if (depGraph) {
    verifiedFacts.push(
      `Dependency Graph: ${depGraph.summary.totalNodes} nodes, ${depGraph.summary.verifiedEdges} Verified edges, ${depGraph.summary.inferredEdges} Inferred edges, ${depGraph.summary.unknownEdges} Unknown edges, ${depGraph.summary.cycleCount} cycles, ${depGraph.summary.layerCount} deployment layers.`
    );
    if (depGraph.summary.missingFromPackageCount > 0) {
      recommendations.add(
        `Add ${depGraph.summary.missingFromPackageCount} missing dependency prerequisite(s) identified in Dependency Analysis before validating.`
      );
    }
    if (depGraph.summary.cycleCount > 0) {
      recommendations.add(
        'Include cyclic components together in a single Metadata API deployment.'
      );
    }
  }

  if (risk) {
    verifiedFacts.push(
      `Risk Assessment: Score ${risk.riskScore}/100 (${risk.riskLevel}), ${risk.findingCount} finding(s), ${risk.blockingCount} high/critical.`
    );
    for (const r of risk.recommendations || []) {
      recommendations.add(r);
    }
  }

  if (comparison) {
    verifiedFacts.push(
      `Org Comparison (${comparison.sourceOrg?.name} -> ${comparison.targetOrg?.name}): ${comparison.summary?.added || 0} OIS, ${comparison.summary?.modified || 0} Both Modified, ${comparison.summary?.deleted || 0} OIT, ${comparison.summary?.unchanged || 0} Both Same.`
    );
  }

  const contextSummary = {
    question: String(question || '').trim() || 'Diagnose deployment readiness and errors',
    errorAnalysis,
    verifiedFacts,
    recommendations: Array.from(recommendations),
  };

  const llmResult = await llmInvoker({
    feature: job || rawErrorText ? 'error_diagnosis' : 'deployment_assistant',
    systemPrompt:
      'You are an enterprise Salesforce DevOps diagnostic assistant inside Deploy Studio. Base explanations strictly on provided facts, separate verified Salesforce findings from hypotheses, and never recommend bypassing check-only validation.',
    userPrompt: JSON.stringify(contextSummary, null, 2),
    signal,
  });

  const sections = [];
  if (llmResult.text) {
    sections.push(llmResult.text);
  } else {
    if (errorAnalysis.matchedCodes?.length > 0 || rawErrorText || job) {
      sections.push(`**Error Classification (${errorAnalysis.category} · ${errorAnalysis.severity}):** ${errorAnalysis.summary}`);
    }
    if (verifiedFacts.length > 0) {
      sections.push(`**Verified Context:**\n- ${verifiedFacts.join('\n- ')}`);
    }
    if (recommendations.size > 0) {
      sections.push(`**Recommended Actions:**\n- ${Array.from(recommendations).join('\n- ')}`);
    }
  }

  return {
    answer: sections.join('\n\n'),
    errorAnalysis,
    verifiedFacts,
    assumptions,
    recommendations: Array.from(recommendations),
    llm: {
      usedExternalLlm: llmResult.usedExternalLlm,
      provider: llmResult.provider,
      model: llmResult.model,
      usage: llmResult.usage || null,
      warning: llmResult.warning || null,
    },
  };
}

export async function getAiUsage(limit = 25) {
  return listAiUsageLogs(limit);
}

function buildDeterministicWorkspaceAnswer(snapshot, question, errorAnalysis) {
  const q = String(question || '').toLowerCase();
  const lines = [];

  if (errorAnalysis && (errorAnalysis.matchedCodes?.length > 0 || snapshot.inspectedJob)) {
    lines.push(
      `**Deployment / Error Diagnosis (${errorAnalysis.category} · ${errorAnalysis.severity}):** ${errorAnalysis.summary}`
    );
    if (errorAnalysis.troubleshootingSteps?.length > 0) {
      lines.push(`- ${errorAnalysis.troubleshootingSteps.join('\n- ')}`);
    }
  }

  if (snapshot.matchedMetadata.length > 0) {
    const items = snapshot.matchedMetadata
      .slice(0, 10)
      .map((m) => `\`${m.metadataType}: ${m.fullName}\` (${m.organization})`)
      .join(', ');
    lines.push(`**Matching Metadata Components (${snapshot.matchedMetadata.length}):** ${items}`);
  }

  const orgList = snapshot.organizations;
  if (q.includes('org') || q.includes('connect') || lines.length === 0) {
    const connected = orgList.filter((o) => o.connectionStatus === 'Connected');
    lines.push(
      `**Organizations (${connected.length}/${orgList.length} connected):** ${
        orgList.length > 0
          ? orgList.map((o) => `${o.name} [${o.environmentType}, ${o.connectionStatus}]`).join('; ')
          : 'No Salesforce organizations connected yet.'
      }`
    );
  }

  const invEntries = Object.entries(snapshot.metadataInventorySummary || {});
  if (invEntries.length > 0 && (q.includes('metadata') || q.includes('count') || q.includes('explore') || lines.length < 3)) {
    lines.push(
      `**Cached Metadata Inventory:** ${invEntries
        .map(([orgName, info]) => `${orgName}: ${info.totalComponents} component(s)`)
        .join(' | ')}`
    );
  }

  if (snapshot.activePackageDraft?.componentCount > 0 && (q.includes('package') || q.includes('draft') || lines.length < 4)) {
    lines.push(
      `**Active Package Draft:** ${snapshot.activePackageDraft.componentCount} component(s) (${snapshot.activePackageDraft.components
        .slice(0, 6)
        .map((c) => `${c.metadataType}:${c.fullName}`)
        .join(', ')})`
    );
  }

  if (snapshot.recentDeploymentJobs.length > 0 && (q.includes('deploy') || q.includes('fail') || q.includes('valid') || q.includes('job') || lines.length < 4)) {
    const latest = snapshot.recentDeploymentJobs[0];
    lines.push(
      `**Latest Execution:** ${latest.deploymentName} (${latest.operationType}) — ${latest.status}${
        latest.errorMessage ? ` · ${latest.errorMessage}` : ''
      }`
    );
  }

  return lines.join('\n\n') || 'No matching workspace records found yet.';
}

/**
 * Full-app Workspace AI Agent for the collapsible right sidebar.
 * Explores organizations, metadata caches, XML excerpts, comparisons, packages,
 * dependency graphs, risks, deployments, and settings cleanly.
 */
export async function chatWithAppAgent(
  {
    question = '',
    messages = [],
    activeTab = '',
    activePageTitle = '',
    packageDraft = null,
    jobId = null,
  } = {},
  {
    llmInvoker = invokeConfiguredLlm,
    explorerFn = exploreWorkspaceContext,
    signal = undefined,
  } = {}
) {
  const cleanQuestion = String(question || '').trim();
  if (!cleanQuestion) {
    throw new AppError('Ask a question for the Deploy Studio AI Agent.', 400, 'VALIDATION_ERROR');
  }

  const snapshot = await explorerFn({
    question: cleanQuestion,
    activeTab,
    activePageTitle,
    packageDraft,
    jobId,
  });

  const errorAnalysis =
    snapshot.inspectedJob || /fail|error|invalid|coverage|missing/i.test(cleanQuestion)
      ? analyzeSalesforceErrors({
          rawText: cleanQuestion,
          job: snapshot.inspectedJob
            ? {
                errorMessage: snapshot.inspectedJob.errorMessage,
                details: {
                  componentFailures: snapshot.inspectedJob.componentFailures,
                  testFailures: snapshot.inspectedJob.testFailures,
                },
              }
            : null,
        })
      : null;

  const recentHistory = Array.isArray(messages)
    ? messages
        .slice(-8)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content)
        .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${String(m.content).slice(0, 800)}`)
        .join('\n')
    : '';

  const userPromptPayload = {
    question: cleanQuestion,
    recentConversation: recentHistory || undefined,
    errorClassification: errorAnalysis,
    workspaceSnapshot: snapshot,
  };

  const llmResult = await llmInvoker({
    feature: 'workspace_agent',
    systemPrompt:
      'You are the Deploy Studio Workspace AI Agent embedded in an enterprise Salesforce DevOps desktop application. You have read-only access to the full workspaceSnapshot provided in JSON (connected orgs, cached metadata inventory & XML excerpts, comparisons, packages, active package draft, dependency analyses, risk assessments, deployment/validation jobs, analytics, and settings). Structure your response cleanly using concise Markdown headings (###), crisp bullet points (- ), bold labels (**Label**), and backticks (`ApiName` / `jobId`) for technical identifiers. Answer strictly from observed workspace facts, never fabricate component names or deployment statuses, and keep guidance direct and actionable.',
    userPrompt: JSON.stringify(userPromptPayload, null, 2),
    signal,
  });

  const answer =
    llmResult.text || buildDeterministicWorkspaceAnswer(snapshot, cleanQuestion, errorAnalysis);

  return {
    answer,
    exploredSummary: {
      activePage: snapshot.activeView.pageTitle,
      organizationsCount: snapshot.organizations.length,
      matchedMetadataCount: snapshot.matchedMetadata.length,
      xmlExcerptsCount: snapshot.xmlExcerpts.length,
      comparisonsCount: snapshot.recentComparisons.length,
      packagesCount: snapshot.savedPackages.length,
      jobsCount: snapshot.recentDeploymentJobs.length,
    },
    llm: {
      usedExternalLlm: llmResult.usedExternalLlm,
      provider: llmResult.provider,
      model: llmResult.model,
      usage: llmResult.usage || null,
      warning: llmResult.warning || null,
    },
  };
}
