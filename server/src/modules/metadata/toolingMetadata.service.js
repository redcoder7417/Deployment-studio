import {
  describeToolingSObject,
  queryTooling,
} from '../../integrations/salesforce/toolingApi.client.js';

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
    return {
      recordsByFullName: {},
      warning: `Tooling API supplementary data unavailable: ${error.message}`,
      enriched: false,
    };
  }
}
