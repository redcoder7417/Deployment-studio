import env from './config/env.js';
import app from './app.js';
import { hasConfiguredMasterKey } from './services/cryptoService.js';

if (!hasConfiguredMasterKey()) {
  console.error(
    '[Deploy Studio Security Error] ENCRYPTION_KEY is required in standalone web mode.'
  );
  console.error(
    'Generate a 64-character hex key and add it to server/.env:\n  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
  );
  process.exit(1);
}

app.listen(env.port, () => {
  console.log(
    `Deploy Studio API server listening on http://localhost:${env.port}/api`
  );
});
