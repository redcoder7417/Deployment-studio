import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import env from '../config/env.js';

let writeQueue = Promise.resolve();

async function ensureStoreFile() {
  const dir = path.dirname(env.dataFilePath);
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.access(env.dataFilePath);
  } catch {
    await fs.writeFile(env.dataFilePath, '[]', 'utf8');
  }
}

async function readAllRaw() {
  await ensureStoreFile();
  const content = await fs.readFile(env.dataFilePath, 'utf8');
  try {
    const parsed = JSON.parse(content);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAllRaw(records) {
  const nextWrite = writeQueue.then(async () => {
    await ensureStoreFile();
    const tempPath = `${env.dataFilePath}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(records, null, 2), 'utf8');
    await fs.rename(tempPath, env.dataFilePath);
  });

  writeQueue = nextWrite.catch(() => {});
  return nextWrite;
}

/**
 * Strips encrypted secrets before sending organization records to API consumers.
 */
export function sanitizeOrganization(org) {
  if (!org) return null;
  return {
    id: org.id,
    name: org.name,
    alias: org.alias,
    environmentType: org.environmentType,
    username: org.username,
    organizationId: org.organizationId || null,
    instanceUrl: org.instanceUrl,
    connectionMethod: org.connectionMethod,
    connectionStatus: org.connectionStatus,
    lastConnected: org.lastConnected,
    lastTestedAt: org.lastTestedAt || null,
    lastError: org.lastError || null,
    detectedApiVersion: org.detectedApiVersion || null,
    supportedApiVersions: Array.isArray(org.supportedApiVersions)
      ? org.supportedApiVersions
      : [],
    apiVersionOverride: org.apiVersionOverride || null,
    effectiveApiVersion:
      org.apiVersionOverride || org.detectedApiVersion || null,
    hasRefreshToken: Boolean(org.encryptedRefreshToken),
    createdAt: org.createdAt,
    updatedAt: org.updatedAt,
  };
}

export async function listOrganizations() {
  const records = await readAllRaw();
  return records.map(sanitizeOrganization);
}

export async function findOrganizationByIdRaw(id) {
  const records = await readAllRaw();
  return records.find((org) => org.id === id) || null;
}

export async function findOrganizationByAliasRaw(alias) {
  const records = await readAllRaw();
  const target = alias.trim().toLowerCase();
  return records.find((org) => org.alias.toLowerCase() === target) || null;
}

export async function createOrganizationRecord(payload) {
  const records = await readAllRaw();
  const now = new Date().toISOString();

  const record = {
    id: `org-${crypto.randomUUID()}`,
    name: payload.name,
    alias: payload.alias,
    environmentType: payload.environmentType,
    username: payload.username,
    organizationId: payload.organizationId || null,
    instanceUrl: payload.instanceUrl,
    loginBaseUrl: payload.loginBaseUrl || payload.instanceUrl,
    connectionMethod: payload.connectionMethod,
    connectionStatus: payload.connectionStatus || 'Connected',
    lastConnected: now.slice(0, 16).replace('T', ' '),
    lastTestedAt: now,
    lastError: null,
    detectedApiVersion: payload.detectedApiVersion || null,
    supportedApiVersions: Array.isArray(payload.supportedApiVersions)
      ? payload.supportedApiVersions
      : [],
    apiVersionOverride: payload.apiVersionOverride || null,
    oauthClientId: payload.oauthClientId || null,
    encryptedClientSecret: payload.encryptedClientSecret || null,
    encryptedAccessToken: payload.encryptedAccessToken || null,
    encryptedRefreshToken: payload.encryptedRefreshToken || null,
    createdAt: now,
    updatedAt: now,
  };

  records.unshift(record);
  await writeAllRaw(records);
  return sanitizeOrganization(record);
}

export async function updateOrganizationRecord(id, updater) {
  const records = await readAllRaw();
  const index = records.findIndex((org) => org.id === id);
  if (index === -1) return null;

  const current = records[index];
  const updates = typeof updater === 'function' ? updater(current) : updater;
  const updated = {
    ...current,
    ...updates,
    updatedAt: new Date().toISOString(),
  };

  records[index] = updated;
  await writeAllRaw(records);
  return sanitizeOrganization(updated);
}

export async function deleteOrganizationRecord(id) {
  const records = await readAllRaw();
  const existing = records.find((org) => org.id === id);
  if (!existing) return null;

  const filtered = records.filter((org) => org.id !== id);
  await writeAllRaw(filtered);
  return existing;
}
