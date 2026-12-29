function isLocalAppOriginUrl(rawUrl, allowedPort) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  const hostname = parsed.hostname.toLowerCase();
  if (hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]') {
    return false;
  }
  const effectivePort = parsed.port ? Number(parsed.port) : 80;
  return effectivePort === Number(allowedPort);
}

function isSafeExternalHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  return Boolean(parsed.hostname);
}

module.exports = {
  isLocalAppOriginUrl,
  isSafeExternalHttpsUrl,
};
