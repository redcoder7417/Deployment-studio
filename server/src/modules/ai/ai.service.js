import { AppError } from '../../utils/AppError.js';
import { getComparisonById } from '../comparison/comparison.store.js';
import { getDependencyAnalysisById } from '../dependencies/dependency.store.js';
import { buildDependencyGraph } from '../dependencies/dependencyGraph.service.js';
import { getDeploymentJobById } from '../deployments/deployment.store.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import { getRiskAssessmentById } from '../risk/risk.store.js';
import { analyzeSalesforceErrors } from './errorAnalyzer.service.js';
import { invokeConfiguredLlm, listAiUsageLogs } from './llmClient.service.js';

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
  { llmInvoker = invokeConfiguredLlm } = {}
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
