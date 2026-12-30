import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import env from './config/env.js';
import {
  getApiAuthToken,
  injectTokenIntoHtml,
  requireApiAuth,
  validateHostHeader,
} from './config/apiSecurity.js';
import apiRoutes from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { attachOperationSignal } from './utils/operationRegistry.js';

const app = express();

app.use(validateHostHeader);
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);
app.use(
  cors({
    origin: (origin, callback) => {
      if (
        !origin ||
        origin === env.clientUrl ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) {
        callback(null, true);
      } else {
        callback(new Error('Origin not allowed by CORS'));
      }
    },
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Operation-Id',
      'X-Deploy-Studio-Token',
    ],
  })
);
app.use(express.json({ limit: '50mb' }));

app.use('/api', requireApiAuth, attachOperationSignal, apiRoutes);

// Serve built React frontend in standalone / desktop mode
const clientIndexPath = path.join(env.clientDistPath, 'index.html');
if (fs.existsSync(clientIndexPath)) {
  app.use(express.static(env.clientDistPath, { index: false }));
  app.get(/^\/(?!api(?:\/|$)).*/, (_req, res, next) => {
    try {
      const rawHtml = fs.readFileSync(clientIndexPath, 'utf8');
      const isDesktop = process.env.DEPLOY_STUDIO_DESKTOP === '1';
      const html = isDesktop
        ? rawHtml
        : injectTokenIntoHtml(rawHtml, getApiAuthToken());
      res.setHeader(
        'Cache-Control',
        'no-store, no-cache, must-revalidate, private'
      );
      res.setHeader('Pragma', 'no-cache');
      res.type('html').send(html);
    } catch (err) {
      next(err);
    }
  });
}

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
