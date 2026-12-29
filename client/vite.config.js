import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const devTokenFile = path.resolve(__dirname, '../server/data/.dev-api-token.json');

function injectDevApiTokenPlugin() {
  return {
    name: 'deploy-studio-dev-api-token',
    apply: 'serve',
    transformIndexHtml(html) {
      try {
        if (!fs.existsSync(devTokenFile)) return html;
        const parsed = JSON.parse(fs.readFileSync(devTokenFile, 'utf8'));
        if (!parsed?.token) return html;
        const safe = String(parsed.token).replace(/"/g, '&quot;');
        return html.replace(
          /<\/head>/i,
          `    <meta name="ds-api-token" content="${safe}" />\n  </head>`
        );
      } catch {
        return html;
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), injectDevApiTokenPlugin()],
  server: {
    port: 5173,
  },
});
