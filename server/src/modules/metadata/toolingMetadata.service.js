import {
  describeSObject,
  describeToolingSObject,
  queryTooling,
} from '../../integrations/salesforce/toolingApi.client.js';
import { isOperationCancelledError } from '../../utils/operationRegistry.js';

/**
 * Fetches supplementary Tooling API attributes for supported metadata types
 * (e.g. ApexClass, ApexTrigger). Failures are isolated and returned as warnings
 * so Metadata API inventory is preserved.
 */
export async function fetchToolingSupplement({
  instanceUrl,
  accessToken,
  apiVersion,
  typeConfig,
  modifiedSince = null,
  signal = undefined,
  toolingClient = { describeToolingSObject, queryTooling },
}) {
  if (!typeConfig?.toolingSObject) {
    return {
      recordsByFullName: {},
      warning: null,
      enriched: false,
    };
  }

  try {
    const described = await toolingClient.describeToolingSObject({
      instanceUrl,
      accessToken,
      sobjectType: typeConfig.toolingSObject,
      apiVersion,
      signal,
    });

    if (!described.queryable) {
      return {
        recordsByFullName: {},
        warning: `Tooling API object ${typeConfig.toolingSObject} is not queryable in this organization.`,
        enriched: false,
      };
    }

    const availableFields = new Set(described.fields);
    const selectFields = typeConfig.toolingFields.filter((f) =>
      availableFields.has(f)
    );

    if (!selectFields.includes('Name')) {
      return {
        recordsByFullName: {},
        warning: `Tooling API ${typeConfig.toolingSObject} did not expose Name field for matching.`,
        enriched: false,
      };
    }

    let soql = `SELECT ${selectFields.join(', ')} FROM ${typeConfig.toolingSObject}`;
    if (modifiedSince && availableFields.has('LastModifiedDate')) {
      // Normalize ISO timestamp for SOQL datetime literal
      const isoLiteral = new Date(modifiedSince).toISOString();
      soql += ` WHERE LastModifiedDate >= ${isoLiteral}`;
    }
    const result = await toolingClient.queryTooling({
      instanceUrl,
      accessToken,
      soql,
      apiVersion,
      signal,
    });

    const recordsByFullName = {};
    for (const rec of result.records) {
      if (!rec?.Name) continue;
      // If a managed package has a namespace prefix, Metadata API fullName is Namespace__Name
      const key = rec.NamespacePrefix
        ? `${rec.NamespacePrefix}__${rec.Name}`
        : rec.Name;
      recordsByFullName[key] = rec;
      if (!recordsByFullName[rec.Name]) {
        recordsByFullName[rec.Name] = rec;
      }
    }

    return {
      recordsByFullName,
      warning: result.truncated
        ? 'Tooling API results were truncated at pagination limit; some records may lack supplementary details.'
        : null,
      enriched: true,
    };
  } catch (error) {
    if (isOperationCancelledError(error)) {
      throw error;
    }
    return {
      recordsByFullName: {},
      warning: `Tooling API supplementary data unavailable: ${error.message}`,
      enriched: false,
    };
  }
}

/**
 * Fetches fields for a specific Salesforce object (two-step Object -> Fields workflow)
 * using REST SObject Describe plus optional Tooling API CustomField enrichment.
 */
export async function fetchObjectFieldsViaRestAndTooling({
  instanceUrl,
  accessToken,
  apiVersion,
  objectName,
  signal = undefined,
  restClient = { describeSObject, queryTooling },
}) {
  const described = await restClient.describeSObject({
    instanceUrl,
    accessToken,
    sobjectType: objectName,
    apiVersion,
    signal,
  });

  const toolingByDeveloperName = new Map();
  let toolingWarning = null;
  let toolingEnriched = false;

  try {
    const safeObj = String(objectName).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const soql = `SELECT Id, DeveloperName, NamespacePrefix, LastModifiedDate FROM CustomField WHERE TableEnumOrId = '${safeObj}'`;
    const toolingRes = await restClient.queryTooling({
      instanceUrl,
      accessToken,
      soql,
      apiVersion,
      signal,
    });
    for (const rec of toolingRes.records || []) {
      if (rec?.DeveloperName) {
        const apiName = rec.NamespacePrefix
          ? `${rec.NamespacePrefix}__${rec.DeveloperName}__c`
          : `${rec.DeveloperName}__c`;
        toolingByDeveloperName.set(apiName.toLowerCase(), rec);
        toolingByDeveloperName.set(rec.DeveloperName.toLowerCase(), rec);
      }
    }
    toolingEnriched = true;
  } catch (err) {
    if (isOperationCancelledError(err)) {
      throw err;
    }
    toolingWarning = `Tooling API field timestamps unavailable (${err.message}); showing live SObject Describe fields.`;
  }

  return {
    object: {
      name: described.name,
      label: described.label,
      custom: described.custom,
    },
    fields: described.fields || [],
    toolingByDeveloperName,
    toolingEnriched,
    warning: toolingWarning,
  };
}
