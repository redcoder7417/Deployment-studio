import { findOrganizationByIdRaw } from '../../services/organizationStore.js';
import { AppError } from '../../utils/AppError.js';
import { getDeploymentPackageById } from '../packages/package.store.js';
import {
  getDependencyAnalysisById,
  listDependencyAnalyses,
} from '../dependencies/dependency.store.js';
import { buildDependencyGraph } from '../dependencies/dependencyGraph.service.js';
import {
  buildProfilePermissionWarnings,
  getMetadataTypeConfig,
} from '../metadata/metadata.types.js';
import {
  getRiskAssessmentById,
  listRiskAssessments,
  saveRiskAssessment,
} from './risk.store.js';

const HIGH_IMPACT_TYPES = new Map([
  ['Profile', { weight: 22, reason: 'Profiles control object, field, and system permissions org-wide and carry high overwrite risk. Note: Retrieved Profile XML depends on the other package contents in the same retrieve manifest.' }],
  ['PermissionSet', { weight: 14, reason: 'Permission Sets grant user access to sensitive objects, Apex, and flows.' }],
  ['PermissionSetGroup', { weight: 14, reason: 'Permission Set Groups bundle multiple access grants and muting rules.' }],
  ['SharingRules', { weight: 20, reason: 'Sharing Rules recalculate record visibility across the target organization.' }],
  ['ApexTrigger', { weight: 18, reason: 'Apex Triggers alter synchronous DML execution paths and require test coverage in Production.' }],
  ['ApexClass', { weight: 12, reason: 'Apex Classes require unit test execution in Production and can affect dependent code.' }],
  ['Flow', { weight: 15, reason: 'Flows execute automated record/UI mutations and activate/version in the target org.' }],
  ['FlowDefinition', { weight: 16, reason: 'FlowDefinition switches active Flow versions immediately upon deployment.' }],
  ['CustomObject', { weight: 14, reason: 'Custom Objects modify schema, sharing models, and lookup relationships.' }],
  ['CustomField', { weight: 10, reason: 'Custom Fields can introduce required constraints or formula dependencies.' }],
  ['ValidationRule', { weight: 12, reason: 'Validation Rules can block existing integrations or user saves if criteria differ.' }],
  ['ConnectedApp', { weight: 16, reason: 'Connected Apps affect OAuth policies and external integrations.' }],
  ['NamedCredential', { weight: 14, reason: 'Named Credentials govern authenticated outbound callout endpoints.' }],
  ['SecuritySettings', { weight: 25, reason: 'Security Settings modify org-wide authentication and password policies.' }],
  ['SessionSettings', { weight: 25, reason: 'Session Settings alter active user session and CORS/CSP enforcement.' }],
]);

/**
 * Evaluates deployment risk deterministically from package components,
 * target organization environment, and persisted DS-009/DS-010 dependency findings.
 */
export async function analyzePackageRisk(body = {}) {
  const packageId = body.packageId || null;
  const analysisId = body.analysisId || null;
  let sourceOrgId = body.sourceOrgId || null;
  let targetOrgId = body.targetOrgId || null;
  let packageName = null;
  let components = Array.isArray(body.components) ? body.components : [];

  if (packageId) {
    const pkg = await getDeploymentPackageById(packageId);
    if (!pkg) {
      throw new AppError(`Deployment package "${packageId}" not found.`, 404, 'PACKAGE_NOT_FOUND');
    }
    packageName = pkg.name;
    components = pkg.components || [];
    sourceOrgId = sourceOrgId || pkg.sourceOrgId || null;
    targetOrgId = targetOrgId || pkg.targetOrgId || null;
  }

  if (!components || components.length === 0) {
    throw new AppError('At least one metadata component is required for risk analysis.', 400, 'EMPTY_PACKAGE');
  }

  const sourceOrg = sourceOrgId ? await findOrganizationByIdRaw(sourceOrgId) : null;
  const targetOrg = targetOrgId ? await findOrganizationByIdRaw(targetOrgId) : null;
  if (targetOrgId && !targetOrg) {
    throw new AppError(`Target organization "${targetOrgId}" not found.`, 404, 'ORG_NOT_FOUND');
  }

  const findings = [];
  const recommendations = new Set();
  let score = 0;

  // 1. Target environment escalation
  const isProdTarget = targetOrg?.environmentType === 'Production';
  if (isProdTarget) {
    score += 18;
    findings.push({
      id: 'env-production-target',
      severity: 'High',
      category: 'Environment',
      metadataType: 'Organization',
      componentName: targetOrg.name,
      reason: `Target organization "${targetOrg.name}" is classified as Production.`,
      recommendation: 'Run a check-only Salesforce Validation before executing a live deployment.',
    });
    recommendations.add('Run Check-Only Validation against Production prior to deployment.');
  }

  // 2. Apex test requirements
  const hasApex = components.some(
    (c) => c.metadataType === 'ApexClass' || c.metadataType === 'ApexTrigger'
  );
  if (hasApex) {
    score += isProdTarget ? 12 : 5;
    findings.push({
      id: 'apex-test-coverage',
      severity: isProdTarget ? 'High' : 'Medium',
      category: 'Apex & Tests',
      metadataType: 'Apex',
      componentName: `${components.filter((c) => c.metadataType === 'ApexClass' || c.metadataType === 'ApexTrigger').length} Apex items`,
      reason: isProdTarget
        ? 'Deploying Apex to Production requires at least 75% code coverage and passing Apex tests.'
        : 'Package contains Apex code; running local or specified tests reduces runtime regression risk.',
      recommendation: isProdTarget
        ? 'Select RunLocalTests or RunSpecifiedTests for validation and deployment.'
        : 'Consider running specified Apex tests during validation.',
    });
    if (isProdTarget) {
      recommendations.add('Use RunLocalTests or RunSpecifiedTests when validating Apex for Production.');
    }
  }

  const profilePermissionWarnings = buildProfilePermissionWarnings(components);
  for (const warn of profilePermissionWarnings) {
    recommendations.add(warn);
  }

  // 3. Per-component metadata impact & catalog support checks
  for (const comp of components) {
    const impact = HIGH_IMPACT_TYPES.get(comp.metadataType);
    if (impact) {
      score += Math.min(impact.weight, 16);
      findings.push({
        id: `type-${comp.metadataType}-${comp.fullName}`,
        severity: impact.weight >= 20 ? 'High' : 'Medium',
        category: 'Metadata Impact',
        metadataType: comp.metadataType,
        componentName: comp.fullName,
        reason: impact.reason,
        recommendation: `Inspect XML differences for ${comp.fullName} before deploying.`,
      });
    }

    const catalogEntry = getMetadataTypeConfig(comp.metadataType);
    if (!catalogEntry) {
      score += 8;
      findings.push({
        id: `unknown-type-${comp.metadataType}-${comp.fullName}`,
        severity: 'Medium',
        category: 'Metadata Coverage',
        metadataType: comp.metadataType,
        componentName: comp.fullName,
        reason: `Metadata type "${comp.metadataType}" is not in the standard Deploy Studio catalog; deployability depends on target org API support.`,
        recommendation: 'Verify Metadata API support in target org using check-only validation.',
      });
    }
  }

  // 4. Dependency & Circularity checks from DS-009 / DS-010
  let depAnalysis = null;
  if (analysisId) {
    depAnalysis = await getDependencyAnalysisById(analysisId);
  } else if (packageId) {
    const history = await listDependencyAnalyses({ packageId, limit: 1 });
    if (history.length > 0) {
      depAnalysis = await getDependencyAnalysisById(history[0].analysisId);
    }
  }

  if (depAnalysis) {
    const graph = buildDependencyGraph(depAnalysis);
    if (graph.summary.missingFromPackageCount > 0) {
      score += Math.min(graph.summary.missingFromPackageCount * 10, 30);
      findings.push({
        id: 'dep-missing-prereqs',
        severity: 'Critical',
        category: 'Dependencies',
        metadataType: 'DependencyAnalysis',
        componentName: `${graph.summary.missingFromPackageCount} missing prerequisite(s)`,
        reason: `${graph.summary.missingFromPackageCount} referenced dependencies are not included in the package (some may be absent in target org).`,
        recommendation: 'Review Dependency Analysis and add missing prerequisites to the package before validation.',
      });
      recommendations.add('Include missing prerequisites detected in Dependency Analysis or verify they already exist in Target Org.');
    }

    if (graph.summary.cycleCount > 0) {
      score += Math.min(graph.summary.cycleCount * 12, 24);
      findings.push({
        id: 'dep-circular-cycles',
        severity: 'High',
        category: 'Dependencies',
        metadataType: 'DependencyGraph',
        componentName: `${graph.summary.cycleCount} circular reference cycle(s)`,
        reason: 'Mutual circular references require cyclic components to be deployed together in one atomic package.',
        recommendation: 'Keep all components participating in a cycle inside the same deployment package.',
      });
      recommendations.add('Ensure all circularly dependent components are included in the same package.');
    }

    if (graph.summary.unknownEdges > 0) {
      score += 8;
      findings.push({
        id: 'dep-unknown-edges',
        severity: 'Medium',
        category: 'Verification Gap',
        metadataType: 'DependencyAnalysis',
        componentName: `${graph.summary.unknownEdges} unverified component(s)`,
        reason: 'Some components could not be inspected via XML or Tooling API; unverified dependencies may exist.',
        recommendation: 'Run Salesforce check-only validation to confirm target org compatibility.',
      });
    }
  } else {
    score += 10;
    findings.push({
      id: 'dep-not-analyzed',
      severity: 'Low',
      category: 'Verification Gap',
      metadataType: 'DependencyAnalysis',
      componentName: packageName || 'Package Draft',
      reason: 'No persisted Dependency Analysis was found for this package yet.',
      recommendation: 'Run Dependency Analysis before validation to catch missing prerequisites early.',
    });
    recommendations.add('Run Dependency Analysis on this package before deployment.');
  }

  const cappedScore = Math.min(Math.max(Math.round(score), 0), 100);
  let riskLevel = 'Low';
  if (cappedScore >= 75) riskLevel = 'Critical';
  else if (cappedScore >= 50) riskLevel = 'High';
  else if (cappedScore >= 25) riskLevel = 'Medium';

  if (recommendations.size === 0) {
    recommendations.add('Proceed with Salesforce check-only validation before final deployment.');
  }

  return saveRiskAssessment({
    packageId,
    packageName,
    sourceOrg,
    targetOrg,
    riskScore: cappedScore,
    riskLevel,
    totalComponents: components.length,
    findings,
    recommendations: Array.from(recommendations),
    requiresTests: hasApex && isProdTarget,
  });
}

export async function getRiskAssessment(assessmentId) {
  const row = await getRiskAssessmentById(assessmentId);
  if (!row) {
    throw new AppError(`Risk assessment "${assessmentId}" not found.`, 404, 'ASSESSMENT_NOT_FOUND');
  }
  return row;
}

export async function getRiskHistory({ packageId = null, limit = 20 } = {}) {
  return listRiskAssessments({ packageId, limit });
}
