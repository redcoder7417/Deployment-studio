const ERROR_PATTERNS = [
  {
    code: 'MISSING_DEPENDENCY_OR_REFERENCE',
    category: 'Missing Dependency',
    severity: 'High',
    regex:
      /In field: .* - no (?:ApexClass|CustomObject|CustomField|Flow|PermissionSet|CustomLabel|CustomTab|Layout) named|Variable does not exist:|Invalid type:|Dependent class is invalid|Method does not exist|does not exist in the target|not found/i,
    explanation:
      'A component in your package references a class, field, object, flow, or label that is missing from both the deployment package and the target Salesforce organization.',
    rootCauses: [
      'A referenced prerequisite metadata component was omitted from the deployment package.',
      'A custom field or Apex class was created or renamed in the source org but not yet deployed to the target org.',
    ],
    steps: [
      'Run Dependency Analysis on this package against the Target Org to locate missing prerequisites.',
      'Click "Add Missing to Package" or deploy the prerequisite metadata layer first.',
    ],
  },
  {
    code: 'APEX_COMPILE_ERROR',
    category: 'Apex Compilation',
    severity: 'High',
    regex:
      /Compile error|Illegal assignment|Unexpected token|Method is not visible|Non-void method might not return|Constructor not defined/i,
    explanation:
      'Salesforce failed to compile one or more Apex classes or triggers in the target environment.',
    rootCauses: [
      'Signature or visibility mismatch between the deployed Apex class and existing classes in the target org.',
      'Missing fields or SObject definitions referenced by static SOQL or DML statements.',
    ],
    steps: [
      'Inspect the failing Apex file and line number reported in the component failure details.',
      'Compare dependent Apex classes and SObject schemas between Source and Target orgs in Org Comparison.',
    ],
  },
  {
    code: 'CODE_COVERAGE_OR_TEST_FAILURE',
    category: 'Apex Tests & Coverage',
    severity: 'High',
    regex:
      /Average test coverage across all Apex Classes and Triggers is \d+%|Code coverage|System\.AssertException|System\.DmlException|System\.NullPointerException|Test failure|RunLocalTests|at least 75%/i,
    explanation:
      'Production (or test-enforced) validation failed due to failing unit tests or overall Apex code coverage falling below the 75% Salesforce threshold.',
    rootCauses: [
      'A test class makes assumptions about target org data, custom settings, or validation rules.',
      'New Apex code was included without accompanying unit test classes or sufficient branch coverage.',
    ],
    steps: [
      'Review the Test Failures list for stack traces and failing assertion messages.',
      'Include the corresponding Apex test classes in the package or use RunSpecifiedTests where appropriate.',
    ],
  },
  {
    code: 'INSUFFICIENT_ACCESS_OR_PERMISSIONS',
    category: 'Security & Permissions',
    severity: 'High',
    regex:
      /INSUFFICIENT_ACCESS|permission|not authorized|API_DISABLED_FOR_ORG|INVALID_SESSION_ID|ModifyAllData|ManageUsers/i,
    explanation:
      'The authenticated Salesforce user or session lacks required permissions or API access in the target organization.',
    rootCauses: [
      'The connected org user does not hold Modify Metadata / Modify All Data or Author Apex permissions.',
      'The OAuth session expired or the org edition restricts Metadata API operations.',
    ],
    steps: [
      'Verify the connected user permissions in Organization Management and reconnect or refresh the token if needed.',
      'Confirm the metadata type is supported and enabled in the target organization.',
    ],
  },
  {
    code: 'FIELD_INTEGRITY_OR_VALIDATION',
    category: 'Schema & Integrity',
    severity: 'Medium',
    regex:
      /FIELD_INTEGRITY_EXCEPTION|INVALID_CROSS_REFERENCE_KEY|REQUIRED_FIELD_MISSING|CANNOT_INSERT_UPDATE_ACTIVATE_ENTITY|duplicate value found|DUPLICATE_DEVELOPER_NAME/i,
    explanation:
      'Target org metadata integrity rules, duplicate API names, or invalid record/ID references rejected the component.',
    rootCauses: [
      'Environment-specific Salesforce record IDs (e.g., Queue, RecordType, or User IDs) are hardcoded inside Flow or metadata XML.',
      'A component with the same API DeveloperName or unique attribute already exists under a conflicting type or namespace.',
    ],
    steps: [
      'Inspect the XML for hardcoded 15/18-character Salesforce IDs and replace them with developer-name lookups.',
      'Compare existing target components in Org Comparison before re-validating.',
    ],
  },
  {
    code: 'FLOW_VALIDATION_ERROR',
    category: 'Flow & Automation',
    severity: 'Medium',
    regex:
      /Flow|FlowDefinition|invalid element|screen component|cannot activate|activeVersionNumber/i,
    explanation:
      'A Salesforce Flow or FlowDefinition failed validation or activation in the target organization.',
    rootCauses: [
      'The Flow references an email alert, Apex invocable action, subflow, or custom field not yet present in target.',
      'FlowDefinition attempts to activate a Flow version number that does not match the target org version.',
    ],
    steps: [
      'Include the referenced Flow metadata alongside FlowDefinition (or inspect downstream Flow dependencies).',
      'Verify subflows and invocable Apex classes are included in an earlier deployment layer.',
    ],
  },
];

/**
 * Deterministically analyzes raw Salesforce error messages and structured deployment job failures.
 * Clearly separates verified error facts from inferred root causes.
 */
export function analyzeSalesforceErrors({ rawText = '', job = null } = {}) {
  const verifiedFacts = [];
  const affectedComponents = [];
  const combinedTexts = [];

  if (rawText && String(rawText).trim()) {
    combinedTexts.push(String(rawText).trim());
    verifiedFacts.push('User-supplied error text analyzed.');
  }

  if (job) {
    verifiedFacts.push(
      `Job "${job.deploymentName}" (${job.checkOnly ? 'Check-Only Validation' : 'Deployment'}) ended with status: ${job.status}.`
    );
    if (job.sfAsyncId) {
      verifiedFacts.push(`Salesforce Async Job ID: ${job.sfAsyncId}.`);
    }
    if (job.errorMessage) {
      combinedTexts.push(job.errorMessage);
    }
    for (const fail of job.details?.componentFailures || []) {
      const line = `${fail.componentType || 'Metadata'} ${fail.fullName || fail.fileName || ''}: ${fail.problem}`;
      combinedTexts.push(line);
      affectedComponents.push({
        metadataType: fail.componentType || 'Metadata',
        fullName: fail.fullName || fail.fileName || 'Unknown',
        lineNumber: fail.lineNumber || null,
        problem: fail.problem,
      });
    }
    for (const tf of job.details?.testFailures || []) {
      const line = `Test ${tf.name}.${tf.methodName}: ${tf.message}`;
      combinedTexts.push(line);
      affectedComponents.push({
        metadataType: 'ApexTest',
        fullName: `${tf.name}.${tf.methodName}`,
        lineNumber: null,
        problem: tf.message,
      });
    }
    for (const cw of job.details?.codeCoverageWarnings || []) {
      combinedTexts.push(`CodeCoverageWarning ${cw.name || ''}: ${cw.message}`);
    }
  }

  const haystack = combinedTexts.join('\n');
  const matched = ERROR_PATTERNS.filter((p) => p.regex.test(haystack));

  if (matched.length === 0) {
    return {
      category: haystack ? 'General Salesforce Error' : 'No Errors Reported',
      severity: haystack ? 'Medium' : 'Low',
      summary: haystack
        ? 'No specific well-known Salesforce error code matched; review the exact component message and target org configuration.'
        : 'No error text or failed job details were provided.',
      verifiedFacts,
      assumptions: haystack
        ? [
            'Exact failure cause depends on target org metadata state or Apex runtime logs.',
          ]
        : [],
      likelyRootCauses: haystack
        ? ['Target org state, feature enablement, or metadata syntax mismatch.']
        : [],
      troubleshootingSteps: haystack
        ? [
            'Run a check-only validation in Risk & Validation to obtain structured component-level Salesforce errors.',
            'Inspect component differences in Org Comparison.',
          ]
        : ['Select a failed validation/deployment job or paste a Salesforce error log to analyze.'],
      affectedComponents,
    };
  }

  const primary = matched[0];
  const likelyRootCauses = Array.from(
    new Set(matched.flatMap((m) => m.rootCauses))
  );
  const troubleshootingSteps = Array.from(
    new Set(matched.flatMap((m) => m.steps))
  );

  return {
    category: primary.category,
    severity: primary.severity,
    summary: matched.map((m) => m.explanation).join(' '),
    matchedCodes: matched.map((m) => m.code),
    verifiedFacts,
    assumptions: [
      'Root causes are inferred from Salesforce error signatures; confirm exact missing/conflicting components via Salesforce Metadata API validation.',
    ],
    likelyRootCauses,
    troubleshootingSteps,
    affectedComponents,
  };
}
