import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(serverRoot, '.env') });

const dataDir =
  process.env.DEPLOY_STUDIO_DATA_DIR ||
  process.env.DATA_DIR ||
  path.join(serverRoot, 'data');

export const DEFAULT_SF_API_VERSION = '65.0';

const env = {
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  hasExplicitClientUrl: Boolean(process.env.CLIENT_URL),
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  clientDistPath:
    process.env.CLIENT_DIST_PATH || path.resolve(serverRoot, '../client/dist'),
  installDir:
    process.env.DEPLOY_STUDIO_INSTALL_DIR || path.resolve(serverRoot, '..'),
  archiveDir: process.env.DEPLOY_STUDIO_ARCHIVE_DIR || '',
  encryptionKey: process.env.ENCRYPTION_KEY || '',
  sfClientId: process.env.SF_CLIENT_ID || '',
  sfClientSecret: process.env.SF_CLIENT_SECRET || '',
  sfCallbackUrl:
    process.env.SF_CALLBACK_URL ||
    'http://localhost:5000/api/organizations/oauth/callback',
  sfApiVersion: process.env.SF_API_VERSION || DEFAULT_SF_API_VERSION,
  deployPollInitialMs: Math.max(Number(process.env.DEPLOY_POLL_INITIAL_MS) || 2000, 10),
  deployPollMaxIntervalMs: Math.max(
    Number(process.env.DEPLOY_POLL_MAX_INTERVAL_MS) || 15000,
    10
  ),
  deployMaxDurationMs: Math.max(
    Number(process.env.DEPLOY_MAX_DURATION_MS) || 60 * 60 * 1000,
    1000
  ),
  retrievePollInitialMs: Math.max(
    Number(process.env.RETRIEVE_POLL_INITIAL_MS) || 1500,
    10
  ),
  retrievePollMaxIntervalMs: Math.max(
    Number(process.env.RETRIEVE_POLL_MAX_INTERVAL_MS) || 10000,
    10
  ),
  retrieveMaxDurationMs: Math.max(
    Number(process.env.RETRIEVE_MAX_DURATION_MS) || 30 * 60 * 1000,
    1000
  ),
  retrieveMaxZipFiles: Math.min(
    Math.max(Number(process.env.RETRIEVE_MAX_ZIP_FILES) || 2000, 1),
    10000
  ),
  retrieveMaxZipBytes: Math.min(
    Math.max(
      Number(process.env.RETRIEVE_MAX_ZIP_BYTES) || 75 * 1024 * 1024,
      1024
    ),
    200 * 1024 * 1024
  ),
  dataFilePath: path.join(dataDir, 'organizations.json'),
  dbFilePath: path.join(dataDir, 'deploy-studio.db'),
};

export function isOAuthConfigured() {
  return Boolean(env.sfClientId && env.sfCallbackUrl);
}

export default env;
