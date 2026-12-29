import fs from 'node:fs';
import path from 'node:path';
import env, { isOAuthConfigured } from '../config/env.js';
import { AppError } from '../utils/AppError.js';
import { validateApiVersion } from '../modules/packages/package.validator.js';
import {
  decryptSecret,
  encryptSecret,
} from '../services/cryptoService.js';
import {
  createOrganizationRecord,
  deleteOrganizationRecord,
  findOrganizationByAliasRaw,
  findOrganizationByIdRaw,
  listOrganizations,
  updateOrganizationRecord,
} from '../services/organizationStore.js';
import {
  createOAuthAuthorization,
  exchangeOAuthCode,
  parseSfdxAuthUrl,
  refreshAccessToken,
  revokeSalesforceToken,
  verifyAccessToken,
} from '../services/salesforceAuthService.js';

const VALID_ENV_TYPES = new Set(['Development', 'Sandbox', 'Production']);
const ALIAS_REGEX = /^[a-zA-Z0-9_-]+$/;

function validateOrgMetadata({ name, alias, environmentType }) {
  if (!name || typeof name !== 'string' || !name.trim()) {
    throw new AppError('Organization Name is required.', 400);
  }
  if (!alias || typeof alias !== 'string' || !alias.trim()) {
    throw new AppError('Org Alias is required.', 400);
  }
  if (!ALIAS_REGEX.test(alias.trim())) {
    throw new AppError(
      'Org Alias may only contain letters, numbers, hyphens, and underscores.',
      400
    );
  }
  if (!VALID_ENV_TYPES.has(environmentType)) {
    throw new AppError(
      'Environment Type must be Development, Sandbox, or Production.',
      400
    );
  }
}

async function ensureUniqueAlias(alias, excludeId = null) {
  const existing = await findOrganizationByAliasRaw(alias);
  if (existing && existing.id !== excludeId) {
    throw new AppError(
      `An organization with alias "${alias.trim()}" already exists.`,
      409,
      'DUPLICATE_ALIAS'
    );
  }
}

export async function getAllOrganizations(req, res, next) {
  try {
    const organizations = await listOrganizations();
    res.json({
      success: true,
      organizations,
      oauthConfigured: isOAuthConfigured(),
    });
  } catch (error) {
    next(error);
  }
}

export async function getOrganizationById(req, res, next) {
  try {
    const organizations = await listOrganizations();
    const org = organizations.find((item) => item.id === req.params.id);
    if (!org) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }
    res.json({ success: true, organization: org });
  } catch (error) {
    next(error);
  }
}

export async function initOAuthConnection(req, res, next) {
  try {
    const { name, alias, environmentType, customDomain } = req.body || {};
    validateOrgMetadata({ name, alias, environmentType });
    await ensureUniqueAlias(alias);

    const auth = createOAuthAuthorization({
      name,
      alias,
      environmentType,
      customDomain,
    });

    res.json({
      success: true,
      ...auth,
    });
  } catch (error) {
    next(error);
  }
}

export async function handleOAuthCallback(req, res) {
  const { code, state, error, error_description: errorDescription } = req.query;

  const redirectWithStatus = (params) => {
    const qs = new URLSearchParams(params).toString();
    const hasBundledClient = fs.existsSync(
      path.join(env.clientDistPath, 'index.html')
    );
    if (!env.hasExplicitClientUrl && hasBundledClient) {
      return res.redirect(`/organizations?${qs}`);
    }
    return res.redirect(`${env.clientUrl}/organizations?${qs}`);
  };

  if (error) {
    return redirectWithStatus({
      oauth: 'error',
      message: errorDescription || error,
    });
  }

  try {
    const result = await exchangeOAuthCode({
      code: typeof code === 'string' ? code : '',
      state: typeof state === 'string' ? state : '',
    });

    await ensureUniqueAlias(result.pending.alias);

    const created = await createOrganizationRecord({
      name: result.pending.name,
      alias: result.pending.alias,
      environmentType: result.pending.environmentType,
      username: result.identity.username,
      organizationId: result.identity.organizationId,
      instanceUrl: result.identity.instanceUrl,
      loginBaseUrl: result.loginBaseUrl,
      connectionMethod: 'OAuth 2.0 Web Flow',
      connectionStatus: 'Connected',
      detectedApiVersion: result.identity.detectedApiVersion || null,
      supportedApiVersions: result.identity.supportedApiVersions || [],
      oauthClientId: result.oauthClientId,
      encryptedAccessToken: encryptSecret(result.accessToken),
      encryptedRefreshToken: encryptSecret(result.refreshToken),
    });

    return redirectWithStatus({
      oauth: 'success',
      orgId: created.id,
      alias: created.alias,
    });
  } catch (err) {
    return redirectWithStatus({
      oauth: 'error',
      message: err.message || 'Salesforce OAuth connection failed.',
    });
  }
}

export async function connectWithAccessToken(req, res, next) {
  try {
    const { name, alias, environmentType, instanceUrl, accessToken } =
      req.body || {};

    validateOrgMetadata({ name, alias, environmentType });
    await ensureUniqueAlias(alias);

    const identity = await verifyAccessToken(instanceUrl, accessToken);

    const organization = await createOrganizationRecord({
      name: name.trim(),
      alias: alias.trim(),
      environmentType,
      username: identity.username,
      organizationId: identity.organizationId,
      instanceUrl: identity.instanceUrl,
      loginBaseUrl: identity.instanceUrl,
      connectionMethod: 'Access Token',
      connectionStatus: 'Connected',
      detectedApiVersion: identity.detectedApiVersion || null,
      supportedApiVersions: identity.supportedApiVersions || [],
      encryptedAccessToken: encryptSecret(accessToken.trim()),
      encryptedRefreshToken: null,
    });

    res.status(201).json({
      success: true,
      organization,
    });
  } catch (error) {
    next(error);
  }
}

export async function connectWithSfdxUrl(req, res, next) {
  try {
    const { name, alias, environmentType, authUrl } = req.body || {};

    validateOrgMetadata({ name, alias, environmentType });
    await ensureUniqueAlias(alias);

    const parsed = parseSfdxAuthUrl(authUrl);

    const refreshed = await refreshAccessToken({
      tokenEndpointBase: parsed.instanceUrl,
      refreshToken: parsed.refreshToken,
      clientId: parsed.clientId,
      clientSecret: parsed.clientSecret,
    });

    const identity = await verifyAccessToken(
      refreshed.instanceUrl,
      refreshed.accessToken
    );

    const organization = await createOrganizationRecord({
      name: name.trim(),
      alias: alias.trim(),
      environmentType,
      username: identity.username,
      organizationId: identity.organizationId,
      instanceUrl: identity.instanceUrl,
      loginBaseUrl: parsed.instanceUrl,
      connectionMethod: 'SFDX Auth URL',
      connectionStatus: 'Connected',
      detectedApiVersion: identity.detectedApiVersion || null,
      supportedApiVersions: identity.supportedApiVersions || [],
      oauthClientId: parsed.clientId,
      encryptedClientSecret: encryptSecret(parsed.clientSecret),
      encryptedAccessToken: encryptSecret(refreshed.accessToken),
      encryptedRefreshToken: encryptSecret(parsed.refreshToken),
    });

    res.status(201).json({
      success: true,
      organization,
    });
  } catch (error) {
    next(error);
  }
}

export async function testOrganizationConnection(req, res, next) {
  try {
    const rawOrg = await findOrganizationByIdRaw(req.params.id);
    if (!rawOrg) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }

    const nowIso = new Date().toISOString();
    const nowDisplay = nowIso.slice(0, 16).replace('T', ' ');

    let accessToken = decryptSecret(rawOrg.encryptedAccessToken);
    const refreshToken = decryptSecret(rawOrg.encryptedRefreshToken);

    if (!accessToken && !refreshToken) {
      const updated = await updateOrganizationRecord(rawOrg.id, {
        connectionStatus: 'Disconnected',
        lastTestedAt: nowIso,
        lastError: 'No stored credentials. Reconnect this organization.',
      });
      return res.json({
        success: true,
        connected: false,
        organization: updated,
        message: 'No stored credentials available for this organization.',
      });
    }

    try {
      const identity = await verifyAccessToken(rawOrg.instanceUrl, accessToken);
      const updated = await updateOrganizationRecord(rawOrg.id, {
        connectionStatus: 'Connected',
        username: identity.username,
        organizationId: identity.organizationId || rawOrg.organizationId,
        detectedApiVersion:
          identity.detectedApiVersion || rawOrg.detectedApiVersion || null,
        supportedApiVersions:
          identity.supportedApiVersions?.length > 0
            ? identity.supportedApiVersions
            : rawOrg.supportedApiVersions || [],
        lastConnected: nowDisplay,
        lastTestedAt: nowIso,
        lastError: null,
      });

      return res.json({
        success: true,
        connected: true,
        refreshed: false,
        organization: updated,
      });
    } catch (verifyErr) {
      // Attempt automatic refresh if token expired and refresh token exists
      if (verifyErr.code === 'INVALID_SF_TOKEN' && refreshToken) {
        try {
          const clientSecret = decryptSecret(rawOrg.encryptedClientSecret);
          const refreshed = await refreshAccessToken({
            tokenEndpointBase: rawOrg.loginBaseUrl || rawOrg.instanceUrl,
            refreshToken,
            clientId: rawOrg.oauthClientId,
            clientSecret,
          });
          const identity = await verifyAccessToken(
            refreshed.instanceUrl,
            refreshed.accessToken
          );

          const updated = await updateOrganizationRecord(rawOrg.id, {
            instanceUrl: refreshed.instanceUrl,
            username: identity.username,
            organizationId: identity.organizationId || rawOrg.organizationId,
            detectedApiVersion:
              identity.detectedApiVersion || rawOrg.detectedApiVersion || null,
            supportedApiVersions:
              identity.supportedApiVersions?.length > 0
                ? identity.supportedApiVersions
                : rawOrg.supportedApiVersions || [],
            connectionStatus: 'Connected',
            lastConnected: nowDisplay,
            lastTestedAt: nowIso,
            lastError: null,
            encryptedAccessToken: encryptSecret(refreshed.accessToken),
          });

          return res.json({
            success: true,
            connected: true,
            refreshed: true,
            organization: updated,
          });
        } catch (refreshErr) {
          const updated = await updateOrganizationRecord(rawOrg.id, {
            connectionStatus: 'Disconnected',
            lastTestedAt: nowIso,
            lastError: refreshErr.message,
          });
          return res.json({
            success: true,
            connected: false,
            organization: updated,
            message: refreshErr.message,
          });
        }
      }

      const updated = await updateOrganizationRecord(rawOrg.id, {
        connectionStatus: 'Disconnected',
        lastTestedAt: nowIso,
        lastError: verifyErr.message,
      });

      return res.json({
        success: true,
        connected: false,
        organization: updated,
        message: verifyErr.message,
      });
    }
  } catch (error) {
    next(error);
  }
}

export async function refreshOrganizationToken(req, res, next) {
  try {
    const rawOrg = await findOrganizationByIdRaw(req.params.id);
    if (!rawOrg) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }

    const refreshToken = decryptSecret(rawOrg.encryptedRefreshToken);
    if (!refreshToken) {
      throw new AppError(
        'This organization does not have a refresh token. Reconnect via OAuth 2.0 or SFDX Auth URL.',
        400,
        'NO_REFRESH_TOKEN'
      );
    }

    const clientSecret = decryptSecret(rawOrg.encryptedClientSecret);
    const refreshed = await refreshAccessToken({
      tokenEndpointBase: rawOrg.loginBaseUrl || rawOrg.instanceUrl,
      refreshToken,
      clientId: rawOrg.oauthClientId,
      clientSecret,
    });

    const identity = await verifyAccessToken(
      refreshed.instanceUrl,
      refreshed.accessToken
    );

    const nowIso = new Date().toISOString();
    const updated = await updateOrganizationRecord(rawOrg.id, {
      instanceUrl: refreshed.instanceUrl,
      username: identity.username,
      organizationId: identity.organizationId || rawOrg.organizationId,
      detectedApiVersion:
        identity.detectedApiVersion || rawOrg.detectedApiVersion || null,
      supportedApiVersions:
        identity.supportedApiVersions?.length > 0
          ? identity.supportedApiVersions
          : rawOrg.supportedApiVersions || [],
      connectionStatus: 'Connected',
      lastConnected: nowIso.slice(0, 16).replace('T', ' '),
      lastTestedAt: nowIso,
      lastError: null,
      encryptedAccessToken: encryptSecret(refreshed.accessToken),
    });

    res.json({
      success: true,
      organization: updated,
    });
  } catch (error) {
    next(error);
  }
}

export async function disconnectOrganization(req, res, next) {
  try {
    const rawOrg = await findOrganizationByIdRaw(req.params.id);
    if (!rawOrg) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }

    const tokenToRevoke =
      decryptSecret(rawOrg.encryptedRefreshToken) ||
      decryptSecret(rawOrg.encryptedAccessToken);

    await revokeSalesforceToken(rawOrg.instanceUrl, tokenToRevoke);

    const updated = await updateOrganizationRecord(rawOrg.id, {
      connectionStatus: 'Disconnected',
      encryptedAccessToken: null,
      encryptedRefreshToken: null,
      encryptedClientSecret: null,
      lastError: 'Manually disconnected by user.',
    });

    res.json({
      success: true,
      organization: updated,
    });
  } catch (error) {
    next(error);
  }
}

export async function updateOrganization(req, res, next) {
  try {
    const rawOrg = await findOrganizationByIdRaw(req.params.id);
    if (!rawOrg) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }

    const nextName = req.body?.name ?? rawOrg.name;
    const nextAlias = req.body?.alias ?? rawOrg.alias;
    const nextEnvType = req.body?.environmentType ?? rawOrg.environmentType;

    validateOrgMetadata({
      name: nextName,
      alias: nextAlias,
      environmentType: nextEnvType,
    });
    await ensureUniqueAlias(nextAlias, rawOrg.id);

    let nextOverride = rawOrg.apiVersionOverride || null;
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'apiVersionOverride')) {
      const rawOv = req.body.apiVersionOverride;
      if (rawOv === null || rawOv === '' || rawOv === undefined) {
        nextOverride = null;
      } else {
        nextOverride = validateApiVersion(rawOv);
      }
    }

    const updated = await updateOrganizationRecord(rawOrg.id, {
      name: nextName.trim(),
      alias: nextAlias.trim(),
      environmentType: nextEnvType,
      apiVersionOverride: nextOverride,
    });

    res.json({
      success: true,
      organization: updated,
    });
  } catch (error) {
    next(error);
  }
}

export async function removeOrganization(req, res, next) {
  try {
    const rawOrg = await findOrganizationByIdRaw(req.params.id);
    if (!rawOrg) {
      throw new AppError('Organization not found.', 404, 'ORG_NOT_FOUND');
    }

    const tokenToRevoke =
      decryptSecret(rawOrg.encryptedRefreshToken) ||
      decryptSecret(rawOrg.encryptedAccessToken);
    await revokeSalesforceToken(rawOrg.instanceUrl, tokenToRevoke);

    await deleteOrganizationRecord(rawOrg.id);
    res.json({
      success: true,
      deletedId: rawOrg.id,
    });
  } catch (error) {
    next(error);
  }
}
