import crypto from 'node:crypto';
import axios from 'axios';
import env, { isOAuthConfigured } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import {
  resolveLoginBaseUrl,
  validateSalesforceUrl,
} from '../utils/sfEndpoints.js';
import { decryptSecret, encryptSecret } from './cryptoService.js';
import {
  findOrganizationByIdRaw,
  updateOrganizationRecord,
} from './organizationStore.js';
import { isOperationCancelledError } from '../utils/operationRegistry.js';
import { getWorkspaceSettingsRaw } from '../modules/settings/settings.store.js';

export { AppError };

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const pendingOAuthStates = new Map();

function pruneExpiredStates() {
  const now = Date.now();
  for (const [key, entry] of pendingOAuthStates.entries()) {
    if (entry.expiresAt <= now) {
      pendingOAuthStates.delete(key);
    }
  }
}

function extractSalesforceError(error, fallbackMessage) {
  const data = error?.response?.data;
  if (typeof data === 'string' && data.trim()) {
    return data;
  }
  if (data?.error_description) {
    return `${data.error || 'Salesforce Error'}: ${data.error_description}`;
  }
  if (Array.isArray(data) && data[0]?.message) {
    return data[0].message;
  }
  if (data?.message) {
    return data.message;
  }
  return error?.message || fallbackMessage;
}

/**
 * Initiates Salesforce OAuth 2.0 Web Server Flow with PKCE.
 */
export function createOAuthAuthorization({
  name,
  alias,
  environmentType,
  customDomain,
}) {
  if (!isOAuthConfigured()) {
    throw new AppError(
      'Salesforce OAuth is not configured on the server. Set SF_CLIENT_ID and SF_CALLBACK_URL in server/.env, or connect using Access Token or SFDX Auth URL.',
      503,
      'OAUTH_NOT_CONFIGURED'
    );
  }

  pruneExpiredStates();

  const loginBaseUrl = resolveLoginBaseUrl(environmentType, customDomain);
  const state = crypto.randomBytes(24).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  pendingOAuthStates.set(state, {
    name: name.trim(),
    alias: alias.trim(),
    environmentType,
    loginBaseUrl,
    codeVerifier,
    expiresAt: Date.now() + OAUTH_STATE_TTL_MS,
  });

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: env.sfClientId,
    redirect_uri: env.sfCallbackUrl,
    scope: 'api refresh_token openid profile email',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'login',
  });

  return {
    state,
    authorizeUrl: `${loginBaseUrl}/services/oauth2/authorize?${params.toString()}`,
    expiresInSeconds: Math.floor(OAUTH_STATE_TTL_MS / 1000),
  };
}

/**
 * Queries Salesforce `/services/data/` to discover supported API versions
 * and selects the highest version supported by the organization.
 */
export async function detectOrgApiVersions(
  rawInstanceUrl,
  accessToken,
  { httpClient = axios } = {}
) {
  const instanceUrl = validateSalesforceUrl(rawInstanceUrl);
  const headers = {
    Accept: 'application/json',
    ...(accessToken ? { Authorization: `Bearer ${String(accessToken).trim()}` } : {}),
  };

  try {
    const resp = await httpClient.get(`${instanceUrl}/services/data/`, {
      headers,
      timeout: 30000,
    });
    const list = Array.isArray(resp.data) ? resp.data : [];
    const versions = Array.from(
      new Set(
        list
          .map((item) => String(item?.version || '').trim())
          .filter((v) => /^\d{2}\.0$/.test(v))
      )
    ).sort((a, b) => Number(b) - Number(a));

    return {
      latestApiVersion: versions[0] || null,
      supportedApiVersions: versions,
    };
  } catch (err) {
    const status = err?.response?.status;
    if (status === 401 || status === 403) {
      throw err;
    }
    return { latestApiVersion: null, supportedApiVersions: [] };
  }
}

/**
 * Verifies a live Salesforce access token against UserInfo and REST API root,
 * and detects the latest API version supported by the organization.
 */
export async function verifyAccessToken(rawInstanceUrl, accessToken) {
  const instanceUrl = validateSalesforceUrl(rawInstanceUrl);
  if (!accessToken || typeof accessToken !== 'string') {
    throw new AppError('Salesforce access token is required.', 400);
  }

  const headers = {
    Authorization: `Bearer ${accessToken.trim()}`,
    Accept: 'application/json',
  };

  try {
    const userInfoResp = await axios.get(
      `${instanceUrl}/services/oauth2/userinfo`,
      { headers, timeout: 45000 }
    );

    const userInfo = userInfoResp.data || {};
    const detected = await detectOrgApiVersions(instanceUrl, accessToken);
    const probeVersion = detected.latestApiVersion || env.sfApiVersion;

    // Confirm REST API access for the detected (or fallback) API version
    await axios.get(
      `${instanceUrl}/services/data/v${probeVersion}/`,
      { headers, timeout: 45000 }
    );

    return {
      instanceUrl,
      username: userInfo.preferred_username || userInfo.email || 'Unknown',
      organizationId: userInfo.organization_id || null,
      userId: userInfo.user_id || null,
      displayName: userInfo.name || null,
      email: userInfo.email || null,
      detectedApiVersion: detected.latestApiVersion,
      supportedApiVersions: detected.supportedApiVersions,
    };
  } catch (error) {
    const status = error?.response?.status;
    const detail = extractSalesforceError(
      error,
      'Failed to verify Salesforce access token.'
    );
    if (status === 401 || status === 403) {
      throw new AppError(
        `Salesforce rejected the access token (${status}): ${detail}`,
        401,
        'INVALID_SF_TOKEN'
      );
    }
    throw new AppError(
      `Unable to reach Salesforce org: ${detail}`,
      502,
      'SF_CONNECTION_FAILED'
    );
  }
}

/**
 * Exchanges an OAuth 2.0 authorization code for tokens and verifies org identity.
 */
export async function exchangeOAuthCode({ code, state }) {
  pruneExpiredStates();

  if (!code || !state) {
    throw new AppError('Missing OAuth code or state parameter.', 400);
  }

  const pending = pendingOAuthStates.get(state);
  if (!pending) {
    throw new AppError(
      'Invalid or expired OAuth state. Please restart the authorization flow.',
      400,
      'INVALID_OAUTH_STATE'
    );
  }

  pendingOAuthStates.delete(state);

  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: env.sfClientId,
    redirect_uri: env.sfCallbackUrl,
    code_verifier: pending.codeVerifier,
  });

  if (env.sfClientSecret) {
    form.set('client_secret', env.sfClientSecret);
  }

  let tokenData;
  try {
    const response = await axios.post(
      `${pending.loginBaseUrl}/services/oauth2/token`,
      form.toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 45000,
      }
    );
    tokenData = response.data;
  } catch (error) {
    throw new AppError(
      extractSalesforceError(error, 'Failed to exchange OAuth authorization code.'),
      400,
      'OAUTH_TOKEN_EXCHANGE_FAILED'
    );
  }

  const identity = await verifyAccessToken(
    tokenData.instance_url,
    tokenData.access_token
  );

  return {
    pending,
    accessToken: tokenData.access_token,
    refreshToken: tokenData.refresh_token || null,
    loginBaseUrl: pending.loginBaseUrl,
    oauthClientId: env.sfClientId,
    identity,
  };
}

/**
 * Parses an SFDX Auth URL (force://clientId:clientSecret:refreshToken@instanceHost),
 * exchanges the refresh token for a live access token, and verifies org identity.
 */
export function parseSfdxAuthUrl(rawAuthUrl) {
  if (!rawAuthUrl || typeof rawAuthUrl !== 'string') {
    throw new AppError('SFDX Auth URL is required.', 400);
  }

  let parsed;
  try {
    parsed = new URL(rawAuthUrl.trim());
  } catch {
    throw new AppError('Invalid SFDX Auth URL syntax.', 400);
  }

  if (parsed.protocol !== 'force:') {
    throw new AppError(
      'SFDX Auth URL must start with force://',
      400
    );
  }

  // URL format: force://clientId:clientSecret:refreshToken@my.salesforce.com
  // URL parser puts clientId in username, and "clientSecret:refreshToken" in password
  const clientId = decodeURIComponent(parsed.username || '');
  const passwordPart = decodeURIComponent(parsed.password || '');
  const colonIdx = passwordPart.indexOf(':');

  if (!clientId || colonIdx === -1) {
    throw new AppError(
      'Invalid SFDX Auth URL credentials format. Expected force://clientId:clientSecret:refreshToken@instanceUrl',
      400
    );
  }

  const clientSecret = passwordPart.slice(0, colonIdx);
  const refreshToken = passwordPart.slice(colonIdx + 1);

  if (!refreshToken) {
    throw new AppError('SFDX Auth URL is missing a refresh token.', 400);
  }

  const instanceUrl = validateSalesforceUrl(`https://${parsed.hostname}`);

  return {
    clientId,
    clientSecret: clientSecret || null,
    refreshToken,
    instanceUrl,
  };
}

/**
 * Exchanges a refresh token for a fresh Salesforce access token.
 */
export async function refreshAccessToken({
  tokenEndpointBase,
  refreshToken,
  clientId,
  clientSecret,
}) {
  const baseUrl = validateSalesforceUrl(tokenEndpointBase);
  if (!refreshToken) {
    throw new AppError('No refresh token available for this organization.', 400);
  }

  const effectiveClientId = clientId || env.sfClientId || 'PlatformCLI';
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: effectiveClientId,
  });

  if (clientSecret) {
    form.set('client_secret', clientSecret);
  } else if (!clientId && env.sfClientSecret) {
    form.set('client_secret', env.sfClientSecret);
  }

  try {
    const response = await axios.post(
      `${baseUrl}/services/oauth2/token`,
      form.toString(),
      {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: 45000,
      }
    );

    const data = response.data;
    return {
      accessToken: data.access_token,
      instanceUrl: validateSalesforceUrl(data.instance_url || baseUrl),
    };
  } catch (error) {
    throw new AppError(
      extractSalesforceError(error, 'Failed to refresh Salesforce access token.'),
      401,
      'TOKEN_REFRESH_FAILED'
    );
  }
}

/**
 * Best-effort token revocation on Salesforce when disconnecting/deleting an org.
 */
export async function revokeSalesforceToken(instanceUrl, token) {
  if (!instanceUrl || !token) return;

  try {
    const validOrigin = validateSalesforceUrl(instanceUrl);
    const form = new URLSearchParams({ token });
    await axios.post(`${validOrigin}/services/oauth2/revoke`, form.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 20000,
    });
  } catch {
    // Best-effort revocation; local removal/disconnect still proceeds
  }
}

/**
 * Resolves valid decrypted Salesforce credentials for a stored organization.
 * Automatically refreshes the access token if missing and a refresh token exists.
 */
export async function getValidOrgCredentials(orgId) {
  const rawOrg = await findOrganizationByIdRaw(orgId);
  if (!rawOrg) {
    throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
  }

  const instanceUrl = validateSalesforceUrl(rawOrg.instanceUrl);
  let accessToken = decryptSecret(rawOrg.encryptedAccessToken);
  const refreshToken = decryptSecret(rawOrg.encryptedRefreshToken);

  if (!accessToken && !refreshToken) {
    throw new AppError(
      `Organization "${rawOrg.name}" is disconnected. Reconnect it in Organization Management.`,
      401,
      'RECONNECT_REQUIRED'
    );
  }

  if (!accessToken && refreshToken) {
    const clientSecret = decryptSecret(rawOrg.encryptedClientSecret);
    const refreshed = await refreshAccessToken({
      tokenEndpointBase: rawOrg.loginBaseUrl || instanceUrl,
      refreshToken,
      clientId: rawOrg.oauthClientId,
      clientSecret,
    });
    accessToken = refreshed.accessToken;
    const nowIso = new Date().toISOString();
    await updateOrganizationRecord(rawOrg.id, {
      instanceUrl: refreshed.instanceUrl,
      connectionStatus: 'Connected',
      lastConnected: nowIso.slice(0, 16).replace('T', ' '),
      lastTestedAt: nowIso,
      lastError: null,
      encryptedAccessToken: encryptSecret(accessToken),
    });
  }

  let workspaceDefault = env.sfApiVersion;
  try {
    const settings = await getWorkspaceSettingsRaw();
    if (settings?.defaultApiVersion) {
      workspaceDefault = settings.defaultApiVersion;
    }
  } catch {
    // Fallback cleanly if DB isn't initialized in an isolated unit test
  }

  return {
    org: rawOrg,
    instanceUrl,
    accessToken,
    refreshToken,
    apiVersion:
      rawOrg.apiVersionOverride ||
      rawOrg.detectedApiVersion ||
      workspaceDefault ||
      env.sfApiVersion,
  };
}

/**
 * Executes a Salesforce operation with automatic access token refresh on 401/INVALID_SF_TOKEN.
 */
export async function withOrgAuthRetry(orgId, operationFn) {
  const creds = await getValidOrgCredentials(orgId);

  try {
    return await operationFn(creds);
  } catch (error) {
    if (isOperationCancelledError(error)) {
      throw error;
    }
    const isExpired =
      error?.code === 'INVALID_SF_TOKEN' || error?.statusCode === 401;

    if (!isExpired) {
      throw error;
    }

    if (!creds.refreshToken) {
      await updateOrganizationRecord(creds.org.id, {
        connectionStatus: 'Disconnected',
        lastTestedAt: new Date().toISOString(),
        lastError:
          'Salesforce session expired and no refresh token is stored. Reconnect this organization.',
      });
      throw new AppError(
        'Salesforce session expired and no refresh token is available. Reconnect this organization.',
        401,
        'RECONNECT_REQUIRED'
      );
    }

    let refreshedCreds;
    try {
      const clientSecret = decryptSecret(creds.org.encryptedClientSecret);
      const refreshed = await refreshAccessToken({
        tokenEndpointBase: creds.org.loginBaseUrl || creds.instanceUrl,
        refreshToken: creds.refreshToken,
        clientId: creds.org.oauthClientId,
        clientSecret,
      });

      const nowIso = new Date().toISOString();
      await updateOrganizationRecord(creds.org.id, {
        instanceUrl: refreshed.instanceUrl,
        connectionStatus: 'Connected',
        lastConnected: nowIso.slice(0, 16).replace('T', ' '),
        lastTestedAt: nowIso,
        lastError: null,
        encryptedAccessToken: encryptSecret(refreshed.accessToken),
      });

      refreshedCreds = {
        ...creds,
        instanceUrl: refreshed.instanceUrl,
        accessToken: refreshed.accessToken,
      };
    } catch (refreshError) {
      await updateOrganizationRecord(creds.org.id, {
        connectionStatus: 'Disconnected',
        lastTestedAt: new Date().toISOString(),
        lastError: refreshError.message || 'Salesforce session refresh failed.',
      });
      throw new AppError(
        refreshError.message ||
          'Salesforce session expired and token refresh failed. Reconnect this organization.',
        401,
        'RECONNECT_REQUIRED'
      );
    }

    // Run retried operation outside refresh try so deploy/API errors do not mark org Disconnected
    return await operationFn(refreshedCreds);
  }
}
