import fs from 'node:fs';
import path from 'node:path';
import env from './config/env.js';
import { getApiAuthToken } from './config/apiSecurity.js';
import app from './app.js';
import { hasConfiguredMasterKey } from './services/cryptoService.js';
import { resumePendingDeploymentJobs } from './modules/deployments/deployment.service.js';

if (!hasConfiguredMasterKey()) {
  console.error(
    '[Deploy Studio Security Error] ENCRYPTION_KEY is required in standalone web mode.'
  );
  console.error(
    'Generate a 64-character hex key and add it to server/.env:\n  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  );
  process.exit(1);
}

const devTokenFilePath = path.join(path.dirname(env.dbFilePath), '.dev-api-token.json');

function cleanupDevTokenFile() {
  try {
    if (fs.existsSync(devTokenFilePath)) {
      fs.unlinkSync(devTokenFilePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

app.listen(env.port, env.host, () => {
  if (env.nodeEnv !== 'production') {
    try {
      fs.mkdirSync(path.dirname(devTokenFilePath), { recursive: true });
      fs.writeFileSync(
        devTokenFilePath,
        JSON.stringify({
          host: env.host,
          port: env.port,
          token: getApiAuthToken(),
          pid: process.pid,
        }),
        { encoding: 'utf8', mode: 0o600 }
      );
    } catch {
      // Non-fatal in read-only environments
    }
  }
  console.log(
    `Deploy Studio API server listening on http://${env.host}:${env.port}/api`
  );
  resumePendingDeploymentJobs().catch((err) => {
    console.warn('[Deploy Studio] Startup job resume skipped:', err?.message || err);
  });
});

process.once('SIGINT', () => {
  cleanupDevTokenFile();
  process.exit(0);
});
process.once('SIGTERM', () => {
  cleanupDevTokenFile();
  process.exit(0);
});
process.once('exit', cleanupDevTokenFile);
