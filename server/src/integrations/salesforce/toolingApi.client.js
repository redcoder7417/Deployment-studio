import axios from 'axios';
import env from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { validateSalesforceUrl } from '../../utils/sfEndpoints.js';

const TOOLING_TIMEOUT_MS = 20000;
const DEFAULT_MAX_PAGES = 10;

function translateToolingError(error, fallbackMessage) {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const sfMessage = Array.isArray(data)
    ? data[0]?.message
    : data?.message || error?.message || fallbackMessage;
  const sfCode = Array.isArray(data) ? data[0]?.errorCode : data?.errorCode;

  if (status === 401 || sfCode === 'INVALID_SESSION_ID') {
    return new AppError(
      'Salesforce session expired or is invalid.',
      401,
      'INVALID_SF_TOKEN'
    );
  }
  if (status === 403 || sfCode === 'INSUFFICIENT_ACCESS') {
    return new AppError(
      `Insufficient Tooling API permissions: ${sfMessage}`,
      403,
      'SF_INSUFFICIENT_PERMISSIONS'
    );
  }
  if (status === 429 || sfCode === 'REQUEST_LIMIT_EXCEEDED') {
    return new AppError(
      'Salesforce API rate limit reached for Tooling API.',
      429,
      'SF_RATE_LIMIT'
    );
  }

  return new AppError(sfMessage || fallbackMessage, status || 502, sfCode || 'TOOLING_API_ERROR');
}

/**
 * Describes a Tooling API sObject so callers can verify available fields before querying.
 */
export async function describeToolingSObject({
  instanceUrl,
  accessToken,
  sobjectType,
  apiVersion = env.sfApiVersion,
  httpClient = axios,
}) {
  const validOrigin = validateSalesforceUrl(instanceUrl);
  const url = `${validOrigin}/services/data/v${apiVersion}/tooling/sobjects/${encodeURIComponent(
    sobjectType
  )}/describe`;

  try {
    const response = await httpClient.get(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      timeout: TOOLING_TIMEOUT_MS,
    });

    const fields = Array.isArray(response.data?.fields)
      ? response.data.fields.map((f) => f.name)
      : [];

    return {
      name: response.data?.name || sobjectType,
      queryable: Boolean(response.data?.queryable),
      fields,
    };
  } catch (error) {
    throw translateToolingError(
      error,
      `Failed to describe Tooling sObject ${sobjectType}.`
    );
  }
}

/**
 * Executes a Tooling API SOQL query with automatic nextRecordsUrl pagination.
 */
export async function queryTooling({
  instanceUrl,
  accessToken,
  soql,
  apiVersion = env.sfApiVersion,
  maxPages = DEFAULT_MAX_PAGES,
  httpClient = axios,
}) {
  const validOrigin = validateSalesforceUrl(instanceUrl);
  const headers = {
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
  };

  let nextUrl = `${validOrigin}/services/data/v${apiVersion}/tooling/query/?q=${encodeURIComponent(
    soql
  )}`;

  const records = [];
  let pageCount = 0;
  let totalSize = 0;
  let done = false;

  try {
    while (nextUrl && pageCount < maxPages) {
      pageCount += 1;
      const response = await httpClient.get(nextUrl, {
        headers,
        timeout: TOOLING_TIMEOUT_MS,
      });

      const payload = response.data || {};
      if (pageCount === 1) {
        totalSize = payload.totalSize ?? 0;
      }

      if (Array.isArray(payload.records)) {
        records.push(...payload.records);
      }

      done = Boolean(payload.done);
      if (!done && payload.nextRecordsUrl) {
        nextUrl = payload.nextRecordsUrl.startsWith('http')
          ? validateSalesforceUrl(payload.nextRecordsUrl) +
            new URL(payload.nextRecordsUrl).pathname +
            new URL(payload.nextRecordsUrl).search
          : `${validOrigin}${payload.nextRecordsUrl}`;
      } else {
        nextUrl = null;
      }
    }

    return {
      records,
      totalSize,
      done,
      truncated: !done,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw translateToolingError(error, 'Tooling API query failed.');
  }
}
