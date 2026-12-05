/**
 * How the Roster bot runs on Cloudflare. Pure data and helpers, no Workers APIs, so it is
 * unit-tested with the rest of the repo. Shaped like the Ops bot's deploy/cloudflare/src/bots.ts.
 */
import { D1_BRIDGE_URL } from '../../../packages/shared/src/d1-bridge.js';
import { LEGACY_WEBHOOK_PATH, withLegacyEnv } from '../../../bots/roster/src/legacy.js';

/** One instance: two gateway connections would answer everything twice. */
export const INSTANCE_NAME = 'primary';

/** Port of the bot's webhook server inside the container. */
export const BOT_PORT = 8080;

/** Public paths the Worker forwards to the bot (bots/roster/src/webhook/server.ts). */
export const BOT_PATHS = ['/healthz', '/webhooks/roster', LEGACY_WEBHOOK_PATH] as const;

/**
 * Settings copied from Worker secrets into the container: every .env.example key except those the
 * deployment fixes (database, webhook listener) or that need a shared disk (CERTA_DB_PATH).
 * A test keeps this in sync with .env.example.
 */
export const ENV_KEYS = [
  'LOG_LEVEL',
  'DISCORD_TOKEN',
  'DISCORD_APPLICATION_ID',
  'DISCORD_GUILD_ID',
  'ROSTER_CLIENT',
  'ROSTER_API_BASE_URL',
  'ROSTER_API_TOKEN',
  'ROSTER_STATUS_URL',
  'ROSTER_APP_URL',
  'ROSTER_TIMEZONE',
  'ROSTER_WEBHOOK_SECRET',
  'ROSTER_EVENT_ROUTES',
  'ROSTER_STATUS_CHANNEL_ID',
  'ROSTER_STATUS_ROLE_ID',
  'ROSTER_STATUS_POLL_SECONDS',
  'ROSTER_STATUS_CONFIRMATIONS',
  'ROSTER_SUPPORT_CHANNEL_ID',
  'ROSTER_STAFF_ROLE_ID',
  'ROSTER_TICKET_MODE',
  'ROSTER_TICKET_CATEGORY_ID',
  'ROSTER_TICKET_ARCHIVE_CHANNEL_ID',
  'ROSTER_SUPPORT_URL',
  'ROSTER_FAQ_PATH',
] as const;

/** Production values used when the setting is not set on the Worker. */
export const DEFAULTS: Record<string, string> = {
  // The Roster application in the Discord developer portal. Public, not a secret.
  DISCORD_APPLICATION_ID: '1560080288967823510',
  ROSTER_CLIENT: 'http',
  ROSTER_API_BASE_URL: 'https://arkhonindustries.com/api/bot',
  ROSTER_STATUS_URL: 'https://arkhonindustries.com/api/health',
};

/**
 * Settings the bot cannot run without here. The webhook secret is required because the webhook
 * server is also the container's /healthz, which the Worker uses to start and watch it.
 */
export const REQUIRED = ['DISCORD_TOKEN', 'DISCORD_APPLICATION_ID', 'ROSTER_API_TOKEN', 'ROSTER_WEBHOOK_SECRET'] as const;

export function isBotPath(pathname: string): boolean {
  return (BOT_PATHS as readonly string[]).includes(pathname);
}

/** The container's environment: set Worker values, then defaults, then fixed values. */
export function containerEnv(workerEnv: Record<string, unknown>): Record<string, string> {
  const env = withLegacyEnv(workerEnv);
  const out: Record<string, string> = { ...DEFAULTS };
  for (const key of ENV_KEYS) {
    const value = env[key];
    if (typeof value === 'string' && value.trim() !== '') out[key] = value;
  }
  out.NODE_ENV = 'production';
  out.ROSTER_WEBHOOK_HOST = '0.0.0.0';
  out.ROSTER_WEBHOOK_PORT = String(BOT_PORT);
  out.D1_BRIDGE_URL = D1_BRIDGE_URL;
  return out;
}

export function missingRequired(env: Record<string, string>): string[] {
  return REQUIRED.filter((key) => !env[key]);
}

/** Fingerprint of a container environment, to restart the bot when the Worker's settings change. */
export async function envFingerprint(env: Record<string, string>): Promise<string> {
  const canonical = JSON.stringify(Object.keys(env).sort().map((key) => [key, env[key]]));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Worker secrets to upload from GitHub secrets/variables: known keys with values, later sources win. */
export function workerSecrets(...sources: Record<string, unknown>[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of sources) {
    const source = withLegacyEnv(raw);
    for (const key of ENV_KEYS) {
      const value = source[key];
      if (typeof value === 'string' && value.trim() !== '') out[key] = value;
    }
  }
  return out;
}
