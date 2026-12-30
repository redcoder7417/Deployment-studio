import crypto from 'node:crypto';
import { getDatabase } from '../../config/database.js';

const CREDENTIAL_ID = 'deployment_auth';

export function getCredentialRecord() {
  const db = getDatabase();
  const row = db
    .prepare('SELECT * FROM security_credentials WHERE id = ?')
    .get(CREDENTIAL_ID);
  if (!row) return null;
  return {
    id: row.id,
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    failedAttempts: Number(row.failed_attempts || 0),
    lockedUntil: row.locked_until || null,
    lastFailedAt: row.last_failed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listRecoveryCodeRecords({ unusedOnly = true } = {}) {
  const db = getDatabase();
  const sql = unusedOnly
    ? 'SELECT * FROM security_recovery_codes WHERE used_at IS NULL ORDER BY created_at ASC'
    : 'SELECT * FROM security_recovery_codes ORDER BY created_at ASC';
  return db.prepare(sql).all().map((row) => ({
    id: row.id,
    codeSalt: row.code_salt,
    codeHash: row.code_hash,
    usedAt: row.used_at || null,
    createdAt: row.created_at,
  }));
}

export function countRemainingRecoveryCodes() {
  const db = getDatabase();
  const row = db
    .prepare('SELECT COUNT(*) AS cnt FROM security_recovery_codes WHERE used_at IS NULL')
    .get();
  return Number(row?.cnt || 0);
}

export function saveInitialPasswordAndCodes({
  passwordSalt,
  passwordHash,
  recoveryEntries,
  auditActor = 'Deploy Studio User',
}) {
  const db = getDatabase();
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO security_credentials (
        id, password_salt, password_hash, failed_attempts, locked_until, last_failed_at, created_at, updated_at
      ) VALUES (?, ?, ?, 0, NULL, NULL, ?, ?)`
    ).run(CREDENTIAL_ID, passwordSalt, passwordHash, now, now);

    db.prepare('DELETE FROM security_recovery_codes').run();
    const insertCode = db.prepare(
      `INSERT INTO security_recovery_codes (id, code_salt, code_hash, used_at, created_at)
       VALUES (?, ?, ?, NULL, ?)`
    );
    for (const entry of recoveryEntries) {
      insertCode.run(entry.id, entry.codeSalt, entry.codeHash, now);
    }

    db.prepare(
      `INSERT INTO security_audit_log (id, event_type, outcome, actor, details_json, created_at)
       VALUES (?, 'PASSWORD_SETUP', 'Success', ?, ?, ?)`
    ).run(
      `aud-${crypto.randomUUID()}`,
      auditActor,
      JSON.stringify({ recoveryCodesIssued: recoveryEntries.length }),
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function updateFailureLockState({ failedAttempts, lockedUntil, lastFailedAt }) {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE security_credentials
     SET failed_attempts = ?, locked_until = ?, last_failed_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(failedAttempts, lockedUntil, lastFailedAt, now, CREDENTIAL_ID);
}

export function clearLockoutCounters() {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE security_credentials
     SET failed_attempts = 0, locked_until = NULL, updated_at = ?
     WHERE id = ?`
  ).run(now, CREDENTIAL_ID);
}

export function rotatePasswordAndRecoveryCodes({
  passwordSalt,
  passwordHash,
  recoveryEntries,
  consumedCodeId,
  auditActor = 'Deploy Studio User',
}) {
  const db = getDatabase();
  const now = new Date().toISOString();

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE security_credentials
       SET password_salt = ?, password_hash = ?, failed_attempts = 0, locked_until = NULL, updated_at = ?
       WHERE id = ?`
    ).run(passwordSalt, passwordHash, now, CREDENTIAL_ID);

    // Permanently invalidate all old recovery codes and issue 8 fresh ones
    db.prepare('DELETE FROM security_recovery_codes').run();
    const insertCode = db.prepare(
      `INSERT INTO security_recovery_codes (id, code_salt, code_hash, used_at, created_at)
       VALUES (?, ?, ?, NULL, ?)`
    );
    for (const entry of recoveryEntries) {
      insertCode.run(entry.id, entry.codeSalt, entry.codeHash, now);
    }

    db.prepare(
      `INSERT INTO security_audit_log (id, event_type, outcome, actor, details_json, created_at)
       VALUES (?, 'PASSWORD_RECOVERY', 'Success', ?, ?, ?)`
    ).run(
      `aud-${crypto.randomUUID()}`,
      auditActor,
      JSON.stringify({
        consumedCodeId,
        newRecoveryCodesIssued: recoveryEntries.length,
      }),
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function appendSecurityAuditLog({
  eventType,
  outcome = 'Success',
  actor = 'Deploy Studio User',
  details = null,
}) {
  const db = getDatabase();
  const now = new Date().toISOString();
  const id = `aud-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO security_audit_log (id, event_type, outcome, actor, details_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, eventType, outcome, actor, details ? JSON.stringify(details) : null, now);
  return {
    id,
    eventType,
    outcome,
    actor,
    details,
    createdAt: now,
  };
}

export function listSecurityAuditLogs({ limit = 100 } = {}) {
  const db = getDatabase();
  const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
  return db
    .prepare('SELECT * FROM security_audit_log ORDER BY created_at DESC LIMIT ?')
    .all(cap)
    .map((row) => {
      let details = null;
      if (row.details_json) {
        try {
          details = JSON.parse(row.details_json);
        } catch {
          details = null;
        }
      }
      return {
        id: row.id,
        eventType: row.event_type,
        outcome: row.outcome,
        actor: row.actor,
        details,
        createdAt: row.created_at,
      };
    });
}
