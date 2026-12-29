import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import env from '../src/config/env.js';
import { closeDatabase } from '../src/config/database.js';
import {
  getApiAuthToken,
  injectTokenIntoHtml,
  isAllowedHostHeader,
  verifyApiAuthToken,
} from '../src/config/apiSecurity.js';
import app from '../src/app.js';

test('Phase 1.1: server defaults to 127.0.0.1 binding and Host header allowlist rejects foreign hosts', () => {
  assert.equal(env.host, '127.0.0.1');

  assert.equal(isAllowedHostHeader('127.0.0.1:5000'), true);
  assert.equal(isAllowedHostHeader('localhost:5173'), true);
  assert.equal(isAllowedHostHeader('localhost'), true);
  assert.equal(isAllowedHostHeader('[::1]:5000'), true);

  assert.equal(isAllowedHostHeader(''), false);
  assert.equal(isAllowedHostHeader(null), false);
  assert.equal(isAllowedHostHeader('evil.example.com:5000'), false);
  assert.equal(isAllowedHostHeader('192.168.1.25:5000'), false);
  assert.equal(isAllowedHostHeader('localhost.evil.com:5000'), false);
  assert.equal(isAllowedHostHeader('127.0.0.1:99999'), false);

  const token = getApiAuthToken();
  assert.ok(typeof token === 'string' && token.length >= 64);
  assert.equal(verifyApiAuthToken(token), true);
  assert.equal(verifyApiAuthToken('wrong-token'), false);
  assert.equal(verifyApiAuthToken(''), false);
});

test('Phase 1.1: API enforces per-launch token, rejects foreign Host headers, and leaves OAuth callback reachable via state', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ds-sec-api-'));
  const origOrgs = env.dataFilePath;
  const origDb = env.dbFilePath;
  const origKey = env.encryptionKey;
  env.dataFilePath = path.join(tempDir, 'organizations.json');
  env.dbFilePath = path.join(tempDir, 'deploy-studio.db');
  env.encryptionKey =
    env.encryptionKey ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  closeDatabase();

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // 1. Request without token is rejected with 401
    const unauthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    assert.equal(unauthBody.code, 'API_UNAUTHORIZED');

    // 2. Request with wrong token is rejected with 401
    const wrongRes = await fetch(`http://127.0.0.1:${port}/api/organizations`, {
      headers: { 'X-Deploy-Studio-Token': 'invalid-token-value' },
    });
    assert.equal(wrongRes.status, 401);

    // 3. Request with valid X-Deploy-Studio-Token succeeds
    const token = getApiAuthToken();
    const okRes = await fetch(`http://127.0.0.1:${port}/api/health`, {
      headers: { 'X-Deploy-Studio-Token': token },
    });
    assert.equal(okRes.status, 200);

    // 4. Request with valid Bearer token succeeds
    const bearerRes = await fetch(`http://127.0.0.1:${port}/api/organizations`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(bearerRes.status, 200);

    // 5. Foreign Host header is rejected with 403 even with valid token
    const foreignHostResp = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          path: '/api/health',
          method: 'GET',
          headers: {
            Host: `attacker.example.com:${port}`,
            'X-Deploy-Studio-Token': token,
          },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            resolve({ status: res.statusCode, body: JSON.parse(body) });
          });
        }
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(foreignHostResp.status, 403);
    assert.equal(foreignHostResp.body.code, 'FORBIDDEN_HOST');

    // 6. OAuth callback stays reachable without API token and validates state
    const oauthRes = await fetch(
      `http://127.0.0.1:${port}/api/organizations/oauth/callback?code=abc&state=forged-state`,
      { redirect: 'manual' }
    );
    assert.equal(oauthRes.status, 302);
    const location = oauthRes.headers.get('location') || '';
    assert.match(location, /oauth=error/);
    assert.match(location, /Invalid\+or\+expired\+OAuth\+state/);

    // 7. HTML token meta injection helper
    const injected = injectTokenIntoHtml(
      '<html><head><title>App</title></head><body></body></html>',
      token
    );
    assert.ok(injected.includes(`<meta name="ds-api-token" content="${token}" />`));
  } finally {
    server.close();
    closeDatabase();
    env.dataFilePath = origOrgs;
    env.dbFilePath = origDb;
    env.encryptionKey = origKey;
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
