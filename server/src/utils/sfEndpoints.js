import { AppError } from './AppError.js';

const ALLOWED_SF_SUFFIXES = [
  '.salesforce.com',
  '.force.com',
  '.salesforce-setup.com',
  '.visualforce.com',
];

/**
 * Validates that a URL is an HTTPS Salesforce domain (mitigates SSRF).
 * @param {string} rawUrl
 * @returns {string} Normalized origin without trailing slash
 */
export function validateSalesforceUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    throw new AppError(
      'Salesforce Instance URL is required.',
      400,
      'INVALID_SALESFORCE_URL'
    );
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new AppError(
      'Invalid Salesforce URL format.',
      400,
      'INVALID_SALESFORCE_URL'
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new AppError(
      'Salesforce Instance URL must use HTTPS.',
      400,
      'INVALID_SALESFORCE_URL'
    );
  }

  const host = parsed.hostname.toLowerCase();
  const isAllowed = ALLOWED_SF_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
  );

  if (!isAllowed) {
    throw new AppError(
      'Instance URL must be a valid Salesforce domain (*.salesforce.com or *.force.com).',
      400,
      'INVALID_SALESFORCE_URL'
    );
  }

  return parsed.origin;
}

/**
 * Resolves the Salesforce OAuth login base URL from environmentType or custom My Domain.
 */
export function resolveLoginBaseUrl(environmentType, customDomain) {
  if (customDomain && customDomain.trim()) {
    return validateSalesforceUrl(customDomain);
  }

  if (environmentType === 'Sandbox') {
    return 'https://test.salesforce.com';
  }

  // Production and Developer Edition orgs authenticate via login.salesforce.com
  return 'https://login.salesforce.com';
}
