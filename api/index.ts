import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server.js';
import type { AuthProvider } from '../src/server/auth.js';
import { assertSafeEnvironmentConfig, type ServerConfig } from '../src/server/config.js';

export interface CreateVercelAppOptions {
  config?: ServerConfig;
  authProvider?: AuthProvider;
}

/**
 * Builds the Express application for Vercel Node.js Functions while enforcing
 * staging-only environment guards and server-side authentication configuration.
 */
export function createVercelApp(options?: CreateVercelAppOptions) {
  const config = options?.config ?? assertSafeEnvironmentConfig();
  if (config.appEnv === 'production') {
    throw new Error(
      'Staging safety guard blocked Vercel startup: APP_ENV cannot be production in the staging deployment.',
    );
  }
  return createApp({
    config,
    registerFallbacks: true,
    authProvider: options?.authProvider,
  });
}

let cachedApp: ReturnType<typeof createApp> | null = null;

function getCachedVercelApp() {
  if (!cachedApp) {
    cachedApp = createVercelApp();
  }
  return cachedApp;
}

/**
 * Vercel serverless entry point delegating /api/* requests to the shared Express app.
 * Lazily validates environment safety guards on cold start without exposing secrets.
 */
export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    const app = getCachedVercelApp();
    app(req, res);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server initialization error.';
    console.error('Vercel API initialization failed:', message);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(
        JSON.stringify({
          error: 'Server configuration error.',
          code: 'SERVER_CONFIG_ERROR',
        }),
      );
    }
  }
}
