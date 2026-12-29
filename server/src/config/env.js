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

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  hasExplicitClientUrl: Boolean(process.env.CLIENT_URL),
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  clientDistPath:
    process.env.CLIENT_DIST_PATH || path.resolve(serverRoot, '../client/dist'),
  encryptionKey: process.env.ENCRYPTION_KEY || '',
  sfClientId: process.env.SF_CLIENT_ID || '',
  sfClientSecret: process.env.SF_CLIENT_SECRET || '',
  sfCallbackUrl:
    process.env.SF_CALLBACK_URL ||
    'http://localhost:5000/api/organizations/oauth/callback',
  sfApiVersion: process.env.SF_API_VERSION || '62.0',
  adminAuthUrl: (process.env.ADMIN_AUTH_URL || 'http://localhost:6100').replace(/\/+$/, ''),
  internalServiceSecret:
    process.env.INTERNAL_SERVICE_SECRET || 'ds-internal-dev-secret-change-me',
  authRequired: process.env.AUTH_REQUIRED === 'true',
  dataFilePath: path.join(dataDir, 'organizations.json'),
  dbFilePath: path.join(dataDir, 'deploy-studio.db'),
};

export function isOAuthConfigured() {
  return Boolean(env.sfClientId && env.sfCallbackUrl);
}

export default env;
