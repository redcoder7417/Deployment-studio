import axios from 'axios';
import env from '../config/env.js';
import { AppError } from '../utils/AppError.js';

const defaultAdminHttpClient = axios.create({ proxy: false });

function mapAdminError(err, fallbackMsg = 'Authentication service error.') {
  const status = err?.response?.status;
  const data = err?.response?.data;
  if (status && data?.message) {
    return new AppError(data.message, status, data.code || 'AUTH_ERROR');
  }
  return new AppError(
    `${fallbackMsg} (${err.message || 'Admin Auth Server unreachable'})`,
    503,
    'AUTH_SERVER_UNAVAILABLE'
  );
}

export async function loginAppUser(username, password, httpClient = defaultAdminHttpClient) {
  try {
    const res = await httpClient.post(
      `${env.adminAuthUrl}/api/auth/login`,
      { username, password },
      { timeout: 10000 }
    );
    return res.data?.data;
  } catch (err) {
    throw mapAdminError(err, 'Failed to authenticate user');
  }
}

export async function verifyUserToken(token, httpClient = defaultAdminHttpClient) {
  try {
    const res = await httpClient.post(
      `${env.adminAuthUrl}/api/internal/verify-token`,
      { token },
      {
        headers: { 'x-internal-secret': env.internalServiceSecret },
        timeout: 8000,
      }
    );
    return res.data?.data?.user || null;
  } catch (err) {
    if (err?.response?.status === 401 || err?.response?.status === 403) {
      return null;
    }
    throw mapAdminError(err, 'Failed to verify user session');
  }
}

export async function checkUserDeploymentCredit(userId, httpClient = defaultAdminHttpClient) {
  try {
    const res = await httpClient.post(
      `${env.adminAuthUrl}/api/internal/credits/check`,
      { userId },
      {
        headers: { 'x-internal-secret': env.internalServiceSecret },
        timeout: 8000,
      }
    );
    return res.data?.data || { allowed: false, reason: 'INSUFFICIENT_CREDITS' };
  } catch (err) {
    throw mapAdminError(err, 'Failed to verify deployment credit eligibility');
  }
}

export async function deductDeploymentCredit(
  { userId, jobId, deploymentName, targetOrgName },
  httpClient = defaultAdminHttpClient
) {
  try {
    const res = await httpClient.post(
      `${env.adminAuthUrl}/api/internal/credits/deduct`,
      { userId, jobId, deploymentName, targetOrgName },
      {
        headers: { 'x-internal-secret': env.internalServiceSecret },
        timeout: 8000,
      }
    );
    return res.data?.data || { deducted: true };
  } catch (err) {
    throw mapAdminError(err, 'Failed to deduct deployment credit');
  }
}

export async function syncUserDataToAdminServer(
  { userId, entityType, entityId, title, payload },
  httpClient = defaultAdminHttpClient
) {
  if (!userId || userId === 'test-user' || !env.authRequired) {
    return { synced: false, skipped: true };
  }
  try {
    const res = await httpClient.post(
      `${env.adminAuthUrl}/api/internal/user-data`,
      { userId, entityType, entityId, title, payload },
      {
        headers: { 'x-internal-secret': env.internalServiceSecret },
        timeout: 6000,
      }
    );
    return res.data?.data || { synced: true };
  } catch {
    // Non-fatal sync so primary DevOps workspace remains responsive
    return { synced: false };
  }
}
