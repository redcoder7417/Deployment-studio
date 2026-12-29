import crypto from 'node:crypto';

let runtimeApiToken =
  process.env.DEPLOY_STUDIO_API_TOKEN || crypto.randomBytes(32).toString('hex');

export function getApiAuthToken() {
  return runtimeApiToken;
}

export function setApiAuthToken(token) {
  if (token === null || token === undefined || token === '') {
    runtimeApiToken = null;
    return;
  }
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('API auth token must be at least 32 characters.');
  }
  runtimeApiToken = token;
}

export function resetRandomApiAuthToken() {
  runtimeApiToken = crypto.randomBytes(32).toString('hex');
  return runtimeApiToken;
}

export function verifyApiAuthToken(candidate) {
  if (!runtimeApiToken || typeof candidate !== 'string' || !candidate) {
    return false;
  }
  const expectedBuf = Buffer.from(runtimeApiToken, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

const ALLOWED_HOST_REGEX = /^(localhost|127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/i;

export function isAllowedHostHeader(hostHeader) {
  if (!hostHeader || typeof hostHeader !== 'string') {
    return false;
  }
  const trimmed = hostHeader.trim();
  const match = ALLOWED_HOST_REGEX.exec(trimmed);
  if (!match) {
    return false;
  }
  if (match[2] !== undefined) {
    const portNum = Number(match[2]);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return false;
    }
  }
  return true;
}

export function validateHostHeader(req, res, next) {
  const hostHeader = req.headers?.host;
  if (!isAllowedHostHeader(hostHeader)) {
    res.status(403).json({
      success: false,
      code: 'FORBIDDEN_HOST',
      message: 'Forbidden Host header.',
    });
    return;
  }
  next();
}

export function extractRequestApiToken(req) {
  const headerToken = req.headers?.['x-deploy-studio-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  return '';
}

export function requireApiAuth(req, res, next) {
  // Salesforce OAuth browser redirect hits /api/organizations/oauth/callback without custom headers;
  // it is protected by Host validation and its single-use PKCE state parameter.
  if (req.method === 'GET' && req.path === '/organizations/oauth/callback') {
    next();
    return;
  }

  const candidate = extractRequestApiToken(req);
  if (!verifyApiAuthToken(candidate)) {
    res.status(401).json({
      success: false,
      code: 'API_UNAUTHORIZED',
      message: 'Missing or invalid Deploy Studio API authentication token.',
    });
    return;
  }

  next();
}

function escapeHtmlAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function injectTokenIntoHtml(html, token) {
  if (!token || typeof html !== 'string') return html;
  const metaTag = `<meta name="ds-api-token" content="${escapeHtmlAttr(token)}" />`;
  if (/<\/head>/i.test(html)) {
    return html.replace(/<\/head>/i, `    ${metaTag}\n  </head>`);
  }
  return `${metaTag}\n${html}`;
}
