import crypto from 'node:crypto';
import { AppError } from '../../utils/AppError.js';
import {
  appendSecurityAuditLog,
  clearLockoutCounters,
  countRemainingRecoveryCodes,
  getCredentialRecord,
  listRecoveryCodeRecords,
  listSecurityAuditLogs,
  rotatePasswordAndRecoveryCodes,
  saveInitialPasswordAndCodes,
  updateFailureLockState,
} from './security.store.js';

export const MIN_PASSWORD_LENGTH = 10;
export const RECOVERY_CODE_COUNT = 8;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

const SCRYPT_KEYLEN = 64;
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1 };
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function hashWithSalt(secret, saltHex = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(
    String(secret),
    saltHex,
    SCRYPT_KEYLEN,
    SCRYPT_OPTIONS
  );
  return {
    salt: saltHex,
    hash: derived.toString('hex'),
  };
}

function verifySecretWithScrypt(candidate, saltHex, expectedHashHex) {
  if (!candidate || !saltHex || !expectedHashHex) return false;
  const derived = crypto.scryptSync(
    String(candidate),
    saltHex,
    SCRYPT_KEYLEN,
    SCRYPT_OPTIONS
  );
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function generateSingleRecoveryCode() {
  // 12 chars grouped as XXXX-XXXX-XXXX from unbiased alphabet bytes
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function normalizeRecoveryCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

function generateAndHashRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  const plaintextCodes = [];
  const hashedEntries = [];
  const seenNormalized = new Set();

  while (plaintextCodes.length < count) {
    const code = generateSingleRecoveryCode();
    const norm = normalizeRecoveryCode(code);
    if (seenNormalized.has(norm)) continue;
    seenNormalized.add(norm);
    const { salt, hash } = hashWithSalt(norm);
    plaintextCodes.push(code);
    hashedEntries.push({
      id: `rc-${crypto.randomUUID()}`,
      codeSalt: salt,
      codeHash: hash,
    });
  }

  return { plaintextCodes, hashedEntries };
}

function validatePasswordPair(password, confirmPassword, label = 'Password') {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(
      `${label} must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
      400,
      'INVALID_PASSWORD'
    );
  }
  if (password.length > 256) {
    throw new AppError(
      `${label} cannot exceed 256 characters.`,
      400,
      'INVALID_PASSWORD'
    );
  }
  if (password !== confirmPassword) {
    throw new AppError(
      `${label} confirmation does not match.`,
      400,
      'PASSWORD_MISMATCH'
    );
  }
}

function ensureNotLocked(cred, auditEventType = 'PASSWORD_FAILURE', actor = 'Deploy Studio User') {
  if (!cred?.lockedUntil) return;
  const lockedMs = Date.parse(cred.lockedUntil);
  if (!Number.isFinite(lockedMs)) return;

  const remainingMs = lockedMs - Date.now();
  if (remainingMs > 0) {
    const remainingMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
    appendSecurityAuditLog({
      eventType: auditEventType,
      outcome: 'Blocked',
      actor,
      details: {
        reason: 'Account locked due to 5 failed attempts',
        lockedUntil: cred.lockedUntil,
      },
    });
    throw new AppError(
      `Too many failed attempts. Locked for ${remainingMinutes} minute(s) until ${cred.lockedUntil}.`,
      423,
      'AUTH_LOCKED'
    );
  }

  // Lock window elapsed; reset counter cleanly
  clearLockoutCounters();
}

function recordFailedAuthAttempt(cred, failureEventType, actor) {
  const nowMs = Date.now();
  const prevLockMs = cred.lockedUntil ? Date.parse(cred.lockedUntil) : NaN;
  const lockExpired = !Number.isFinite(prevLockMs) || prevLockMs <= nowMs;
  const baseFailures = lockExpired && cred.lockedUntil ? 0 : cred.failedAttempts;
  const nextFailures = baseFailures + 1;
  const reachedLimit = nextFailures >= MAX_FAILED_ATTEMPTS;
  const nextLockedUntil = reachedLimit
    ? new Date(nowMs + LOCKOUT_DURATION_MS).toISOString()
    : null;
  const nowIso = new Date(nowMs).toISOString();

  updateFailureLockState({
    failedAttempts: nextFailures,
    lockedUntil: nextLockedUntil,
    lastFailedAt: nowIso,
  });

  appendSecurityAuditLog({
    eventType: failureEventType,
    outcome: 'Failure',
    actor,
    details: {
      failedAttempts: nextFailures,
      maxAttempts: MAX_FAILED_ATTEMPTS,
      lockedUntil: nextLockedUntil,
    },
  });

  if (reachedLimit) {
    appendSecurityAuditLog({
      eventType: 'ACCOUNT_LOCKED',
      outcome: 'Blocked',
      actor,
      details: {
        failedAttempts: nextFailures,
        lockedUntil: nextLockedUntil,
      },
    });
    throw new AppError(
      `Too many failed attempts (${MAX_FAILED_ATTEMPTS}/${MAX_FAILED_ATTEMPTS}). Locked for 15 minutes until ${nextLockedUntil}.`,
      423,
      'AUTH_LOCKED'
    );
  }
}

export function getDeploymentSecurityStatus() {
  const cred = getCredentialRecord();
  if (!cred) {
    return {
      hasPassword: false,
      remainingRecoveryCodes: 0,
      failedAttempts: 0,
      isLocked: false,
      lockedUntil: null,
      remainingLockSeconds: 0,
    };
  }

  const lockedMs = cred.lockedUntil ? Date.parse(cred.lockedUntil) : NaN;
  const remainingMs = Number.isFinite(lockedMs) ? Math.max(0, lockedMs - Date.now()) : 0;
  const isLocked = remainingMs > 0;

  return {
    hasPassword: true,
    remainingRecoveryCodes: countRemainingRecoveryCodes(),
    failedAttempts: isLocked || !cred.lockedUntil ? cred.failedAttempts : 0,
    isLocked,
    lockedUntil: isLocked ? cred.lockedUntil : null,
    remainingLockSeconds: Math.ceil(remainingMs / 1000),
  };
}

export function setupInitialDeploymentPassword({
  password,
  confirmPassword,
  actor = 'Deploy Studio User',
} = {}) {
  const existing = getCredentialRecord();
  if (existing) {
    throw new AppError(
      'Deployment password is already configured. Use a recovery code if you forgot it.',
      409,
      'PASSWORD_ALREADY_CONFIGURED'
    );
  }

  validatePasswordPair(password, confirmPassword, 'Deployment password');

  const { salt: passwordSalt, hash: passwordHash } = hashWithSalt(password);
  const { plaintextCodes, hashedEntries } = generateAndHashRecoveryCodes(
    RECOVERY_CODE_COUNT
  );

  saveInitialPasswordAndCodes({
    passwordSalt,
    passwordHash,
    recoveryEntries: hashedEntries,
    auditActor: actor,
  });

  return {
    configured: true,
    recoveryCodes: plaintextCodes,
    status: getDeploymentSecurityStatus(),
  };
}

export function verifyDeploymentPassword(
  candidatePassword,
  { actor = 'Deploy Studio User' } = {}
) {
  const cred = getCredentialRecord();
  if (!cred) {
    throw new AppError(
      'No deployment password is configured yet. Set a deployment password first.',
      400,
      'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
  }

  ensureNotLocked(cred, 'PASSWORD_FAILURE', actor);

  if (typeof candidatePassword !== 'string' || !candidatePassword) {
    recordFailedAuthAttempt(cred, 'PASSWORD_FAILURE', actor);
    throw new AppError(
      'Invalid deployment password.',
      401,
      'INVALID_DEPLOYMENT_PASSWORD'
    );
  }

  const matched = verifySecretWithScrypt(
    candidatePassword,
    cred.passwordSalt,
    cred.passwordHash
  );

  if (!matched) {
    recordFailedAuthAttempt(cred, 'PASSWORD_FAILURE', actor);
    const updated = getCredentialRecord();
    const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - (updated?.failedAttempts || 0));
    throw new AppError(
      `Invalid deployment password (${remaining} attempt(s) remaining before 15-minute lock).`,
      401,
      'INVALID_DEPLOYMENT_PASSWORD'
    );
  }

  clearLockoutCounters();
  return true;
}

/**
 * Enforces deployment password on every real deployment (standard, quick, destructive).
 * If no password exists yet, allows inline setup ONLY when setupPassword & confirmSetupPassword are supplied;
 * otherwise rejects with DEPLOY_PASSWORD_SETUP_REQUIRED.
 */
export function requireDeploymentPasswordOrSetup(
  body = {},
  { actor = 'Deploy Studio User' } = {}
) {
  const cred = getCredentialRecord();
  if (!cred) {
    if (body.setupPassword !== undefined || body.confirmSetupPassword !== undefined) {
      const setupResult = setupInitialDeploymentPassword({
        password: body.setupPassword,
        confirmPassword: body.confirmSetupPassword,
        actor,
      });
      return {
        setupPerformed: true,
        recoveryCodes: setupResult.recoveryCodes,
      };
    }

    throw new AppError(
      'A deployment password must be created (min 10 characters, entered twice) before executing a real deployment.',
      400,
      'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
  }

  verifyDeploymentPassword(body.deploymentPassword, { actor });
  return {
    setupPerformed: false,
    recoveryCodes: null,
  };
}

export function recoverPasswordWithCode({
  recoveryCode,
  newPassword,
  confirmPassword,
  actor = 'Deploy Studio User',
} = {}) {
  const cred = getCredentialRecord();
  if (!cred) {
    throw new AppError(
      'No deployment password exists to recover.',
      400,
      'DEPLOY_PASSWORD_SETUP_REQUIRED'
    );
  }

  ensureNotLocked(cred, 'RECOVERY_CODE_FAILURE', actor);
  validatePasswordPair(newPassword, confirmPassword, 'New deployment password');

  const normalizedCandidate = normalizeRecoveryCode(recoveryCode);
  const codes = listRecoveryCodeRecords({ unusedOnly: true });

  let matchedRecord = null;
  if (normalizedCandidate) {
    for (const rec of codes) {
      if (
        verifySecretWithScrypt(normalizedCandidate, rec.codeSalt, rec.codeHash)
      ) {
        matchedRecord = rec;
        break;
      }
    }
  }

  if (!matchedRecord) {
    recordFailedAuthAttempt(cred, 'RECOVERY_CODE_FAILURE', actor);
    const updated = getCredentialRecord();
    const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - (updated?.failedAttempts || 0));
    throw new AppError(
      `Invalid or expired recovery code (${remaining} attempt(s) remaining before 15-minute lock).`,
      401,
      'INVALID_RECOVERY_CODE'
    );
  }

  const { salt: passwordSalt, hash: passwordHash } = hashWithSalt(newPassword);
  const { plaintextCodes, hashedEntries } = generateAndHashRecoveryCodes(
    RECOVERY_CODE_COUNT
  );

  rotatePasswordAndRecoveryCodes({
    passwordSalt,
    passwordHash,
    recoveryEntries: hashedEntries,
    consumedCodeId: matchedRecord.id,
    auditActor: actor,
  });

  return {
    recovered: true,
    recoveryCodes: plaintextCodes,
    status: getDeploymentSecurityStatus(),
  };
}

export function getSecurityAuditHistory({ limit = 100 } = {}) {
  return listSecurityAuditLogs({ limit });
}
