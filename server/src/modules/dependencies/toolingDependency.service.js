import { queryTooling } from '../../integrations/salesforce/toolingApi.client.js';

const SF_ID_REGEX = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;

const TOOLING_ID_LOOKUP_CONFIG = {
  ApexClass: { sobject: 'ApexClass', nameField: 'Name', idField: 'Id' },
  ApexTrigger: { sobject: 'ApexTrigger', nameField: 'Name', idField: 'Id' },
  ApexPage: { sobject: 'ApexPage', nameField: 'Name', idField: 'Id' },
  ApexComponent: { sobject: 'ApexComponent', nameField: 'Name', idField: 'Id' },
  PermissionSet: { sobject: 'PermissionSet', nameField: 'Name', idField: 'Id' },
  LightningComponentBundle: {
    sobject: 'LightningComponentBundle',
    nameField: 'DeveloperName',
    idField: 'Id',
  },
  AuraDefinitionBundle: {
    sobject: 'AuraDefinitionBundle',
    nameField: 'DeveloperName',
    idField: 'Id',
  },
  FlexiPage: {
    sobject: 'FlexiPage',
    nameField: 'DeveloperName',
    idField: 'Id',
  },
  FlowDefinition: {
    sobject: 'FlowDefinition',
    nameField: 'DeveloperName',
    idField: 'ActiveVersionId',
  },
  Flow: {
    sobject: 'FlowDefinition',
    nameField: 'DeveloperName',
    idField: 'ActiveVersionId',
  },
};

function escapeSoqlString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function normalizeLookupName(metadataType, fullName) {
  const raw = String(fullName || '').trim();
  if (metadataType === 'Flow') {
    return raw.replace(/-\d+$/, '');
  }
  if (raw.includes('.')) {
    return raw.split('.').pop();
  }
  return raw;
}

function isSalesforceId(value) {
  return typeof value === 'string' && SF_ID_REGEX.test(value.trim());
}

/**
 * Resolves Salesforce 15/18-char IDs for root components where possible so
 * MetadataComponentDependency can be filtered strictly by MetadataComponentId
 * (Salesforce forbids MetadataComponentName in MetadataComponentDependency WHERE clauses).
 */
async function resolveComponentIds({
  instanceUrl,
  accessToken,
  apiVersion,
  components,
  signal,
  toolingClient,
}) {
  const idToComp = new Map();
  const unresolvedByType = new Map();

  for (const comp of components) {
    const candidateId = comp.salesforceId || comp.toolingId || null;
    if (isSalesforceId(candidateId)) {
      idToComp.set(candidateId, comp);
      continue;
    }

    const cfg = TOOLING_ID_LOOKUP_CONFIG[comp.metadataType];
    if (cfg) {
      if (!unresolvedByType.has(comp.metadataType)) {
        unresolvedByType.set(comp.metadataType, []);
      }
      unresolvedByType.get(comp.metadataType).push(comp);
    }
  }

  for (const [metadataType, list] of unresolvedByType.entries()) {
    const cfg = TOOLING_ID_LOOKUP_CONFIG[metadataType];
    const lookupNames = Array.from(
      new Set(list.map((c) => normalizeLookupName(metadataType, c.fullName)))
    ).slice(0, 40);

    if (lookupNames.length === 0) continue;

    const inClause = lookupNames.map((n) => `'${escapeSoqlString(n)}'`).join(', ');
    const fields =
      cfg.idField === 'Id'
        ? `Id, ${cfg.nameField}`
        : `Id, ${cfg.nameField}, ${cfg.idField}`;
    const soql = `SELECT ${fields} FROM ${cfg.sobject} WHERE ${cfg.nameField} IN (${inClause})`;

    try {
      const res = await toolingClient.queryTooling({
        instanceUrl,
        accessToken,
        soql,
        apiVersion,
        maxPages: 2,
        signal,
      });

      const byName = new Map();
      for (const row of res.records || []) {
        const recName = row[cfg.nameField];
        const resolvedId = row[cfg.idField] || row.Id;
        if (recName && isSalesforceId(resolvedId)) {
          byName.set(String(recName).toLowerCase(), resolvedId);
        }
      }

      for (const comp of list) {
        const key = normalizeLookupName(metadataType, comp.fullName).toLowerCase();
        const foundId = byName.get(key);
        if (foundId) {
          idToComp.set(foundId, comp);
        }
      }
    } catch {
      // Optional ID resolution failure; caller handles remaining types safely
    }
  }

  return idToComp;
}

/**
 * Queries Salesforce Tooling API MetadataComponentDependency when supported in the org.
 * Filters strictly by MetadataComponentId or MetadataComponentType (never MetadataComponentName)
 * and isolates any Tooling API/Beta errors cleanly.
 */
export async function fetchToolingComponentDependencies({
  instanceUrl,
  accessToken,
  apiVersion,
  components = [],
  signal = undefined,
  toolingClient = { queryTooling },
}) {
  if (!components || components.length === 0) {
    return { supported: true, edges: [], warning: null };
  }

  const bounded = components.slice(0, 40);
  const idToComp = await resolveComponentIds({
    instanceUrl,
    accessToken,
    apiVersion,
    components: bounded,
    signal,
    toolingClient,
  });

  const resolvedIds = Array.from(idToComp.keys());
  const matchedCompKeys = new Set(
    Array.from(idToComp.values()).map(
      (c) => `${c.metadataType}::${String(c.fullName).toLowerCase()}`
    )
  );

  const unresolvedTypes = Array.from(
    new Set(
      bounded
        .filter(
          (c) =>
            !matchedCompKeys.has(
              `${c.metadataType}::${String(c.fullName).toLowerCase()}`
            )
        )
        .map((c) => (c.metadataType === 'FlowDefinition' ? 'Flow' : c.metadataType))
    )
  );

  const expectedNamesByType = new Map();
  for (const c of bounded) {
    const targetType = c.metadataType === 'FlowDefinition' ? 'Flow' : c.metadataType;
    if (!expectedNamesByType.has(targetType)) {
      expectedNamesByType.set(targetType, new Set());
    }
    expectedNamesByType
      .get(targetType)
      .add(normalizeLookupName(targetType, c.fullName).toLowerCase());
    expectedNamesByType
      .get(targetType)
      .add(String(c.fullName).toLowerCase());
  }

  const allRecords = [];
  let truncated = false;

  try {
    // 1. Query by MetadataComponentId in small OR chunks (Salesforce Dependency API allows = and OR)
    for (let i = 0; i < resolvedIds.length; i += 20) {
      const chunk = resolvedIds.slice(i, i + 20);
      const whereClause = chunk
        .map((id) => `MetadataComponentId = '${escapeSoqlString(id)}'`)
        .join(' OR ');
      const soql = `SELECT MetadataComponentId, MetadataComponentName, MetadataComponentType, RefMetadataComponentId, RefMetadataComponentName, RefMetadataComponentType FROM MetadataComponentDependency WHERE ${whereClause}`;

      const result = await toolingClient.queryTooling({
        instanceUrl,
        accessToken,
        soql,
        apiVersion,
        maxPages: 5,
        signal,
      });

      allRecords.push(...(result.records || []));
      if (result.truncated) truncated = true;
    }

    // 2. Fallback for unresolved types: filter by MetadataComponentType (never MetadataComponentName)
    if (unresolvedTypes.length > 0 && resolvedIds.length === 0) {
      for (const mType of unresolvedTypes.slice(0, 5)) {
        const soql = `SELECT MetadataComponentId, MetadataComponentName, MetadataComponentType, RefMetadataComponentId, RefMetadataComponentName, RefMetadataComponentType FROM MetadataComponentDependency WHERE MetadataComponentType = '${escapeSoqlString(mType)}'`;
        const result = await toolingClient.queryTooling({
          instanceUrl,
          accessToken,
          soql,
          apiVersion,
          maxPages: 3,
          signal,
        });

        for (const rec of result.records || []) {
          const recName = String(rec.MetadataComponentName || '').toLowerCase();
          const expected = expectedNamesByType.get(rec.MetadataComponentType);
          if (expected && expected.has(recName)) {
            allRecords.push(rec);
          }
        }
        if (result.truncated) truncated = true;
      }
    }

    const edges = [];
    for (const rec of allRecords) {
      if (
        !rec.MetadataComponentName ||
        !rec.MetadataComponentType ||
        !rec.RefMetadataComponentName ||
        !rec.RefMetadataComponentType
      ) {
        continue;
      }

      edges.push({
        sourceType: rec.MetadataComponentType,
        sourceName: rec.MetadataComponentName,
        targetType: rec.RefMetadataComponentType,
        targetName: rec.RefMetadataComponentName,
        confidence: 'Verified',
        detectionMethod: 'Tooling API',
        evidence: 'Salesforce Tooling API MetadataComponentDependency',
      });
    }

    return {
      supported: true,
      edges,
      warning: truncated
        ? 'Tooling API dependency results were truncated at pagination limit.'
        : null,
    };
  } catch (error) {
    return {
      supported: false,
      edges: [],
      warning: `Salesforce Tooling MetadataComponentDependency unavailable (${error.message}); using static XML & Apex analysis.`,
    };
  }
}
