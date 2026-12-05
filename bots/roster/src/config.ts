import { fileURLToPath } from 'node:url';
import { csvList, loadEnv, snowflake } from '@arkhon/shared';
import { withLegacyEnv } from './legacy.js';
import { IANAZone } from 'luxon';
import { z } from 'zod';
import { type RosterEventType, isEventType } from './events/types.js';

/** `type=channelId` pairs, e.g. `mission.posted=1234...,job.status_changed=5678...`. */
const eventRoutes = csvList.transform((pairs, ctx) => {
  const routes: Partial<Record<RosterEventType, string>> = {};
  for (const pair of pairs) {
    const [type, channelId, extra] = pair.split('=').map((part) => part.trim());
    if (extra !== undefined || !type || !channelId) {
      ctx.addIssue({ code: 'custom', message: `"${pair}" must look like event.type=channelId` });
      continue;
    }
    if (!isEventType(type) || type === 'service.status_changed') {
      ctx.addIssue({ code: 'custom', message: `"${type}" is not a routable Roster event type` });
      continue;
    }
    if (!snowflake.safeParse(channelId).success) {
      ctx.addIssue({ code: 'custom', message: `"${channelId}" is not a Discord channel ID` });
      continue;
    }
    routes[type] = channelId;
  }
  return routes;
});

const port = z.coerce.number().int().min(0).max(65_535);

export const rosterEnvSchema = z
  .object({
    DISCORD_TOKEN: z.string().min(1),
    DISCORD_APPLICATION_ID: snowflake,
    /** When set, commands are registered to this guild only (instant updates). */
    DISCORD_GUILD_ID: snowflake.optional(),

    ROSTER_CLIENT: z.enum(['http', 'mock']).default('http'),
    ROSTER_API_BASE_URL: z.string().url().optional(),
    ROSTER_API_TOKEN: z.string().min(1).optional(),
    /** Optional separate status endpoint (full status JSON, or the platform's `/api/health`). */
    ROSTER_STATUS_URL: z.string().url().optional(),
    /** Base URL of the Roster web app, for "open in Roster" links. */
    ROSTER_APP_URL: z.string().url().default('https://arkhonindustries.com/app'),
    ROSTER_DB_PATH: z.string().default('./data/roster.sqlite'),
    /** Cloudflare only, set by the Worker: use D1 through the Worker instead of ROSTER_DB_PATH. */
    D1_BRIDGE_URL: z.string().url().optional(),
    ROSTER_TIMEZONE: z
      .string()
      .default('America/Denver')
      .refine((zone) => IANAZone.isValidZone(zone), 'expected an IANA time zone, e.g. America/Denver'),

    /** Shared secret for `X-Roster-Signature`. The webhook server is off when unset. */
    ROSTER_WEBHOOK_SECRET: z.string().min(16, 'must be at least 16 characters').optional(),
    ROSTER_WEBHOOK_HOST: z.string().default('0.0.0.0'),
    ROSTER_WEBHOOK_PORT: port.default(8080),
    ROSTER_EVENT_ROUTES: eventRoutes.default(''),

    ROSTER_STATUS_CHANNEL_ID: snowflake.optional(),
    /** Role pinged only when the status becomes degraded or outage. */
    ROSTER_STATUS_ROLE_ID: snowflake.optional(),
    /** Seconds between status polls; 0 turns polling off (webhook updates still post). */
    ROSTER_STATUS_POLL_SECONDS: z.coerce.number().int().min(0).default(60),
    /** Consecutive polls that must agree before a change is announced. */
    ROSTER_STATUS_CONFIRMATIONS: z.coerce.number().int().min(1).max(10).default(2),

    ROSTER_SUPPORT_CHANNEL_ID: snowflake.optional(),
    ROSTER_STAFF_ROLE_ID: snowflake.optional(),
    ROSTER_TICKET_MODE: z.enum(['thread', 'channel']).default('thread'),
    ROSTER_TICKET_CATEGORY_ID: snowflake.optional(),
    ROSTER_TICKET_ARCHIVE_CHANNEL_ID: snowflake.optional(),
    /** Shown in `/roster help` when Discord tickets are not configured. */
    ROSTER_SUPPORT_URL: z.string().url().default('https://arkhonindustries.com/contact'),
    /** JSON FAQ file; defaults to bots/roster/faq.json. */
    ROSTER_FAQ_PATH: z.string().optional(),

    /** Certa bot's SQLite file, opened read-only to tell users they are linked to both. */
    CERTA_DB_PATH: z.string().optional(),

    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  })
  .superRefine((env, ctx) => {
    if (env.ROSTER_CLIENT === 'http') {
      if (!env.ROSTER_API_BASE_URL) {
        ctx.addIssue({ code: 'custom', path: ['ROSTER_API_BASE_URL'], message: 'required when ROSTER_CLIENT=http' });
      }
      if (!env.ROSTER_API_TOKEN) {
        ctx.addIssue({ code: 'custom', path: ['ROSTER_API_TOKEN'], message: 'required when ROSTER_CLIENT=http' });
      }
    }
    if (Boolean(env.ROSTER_SUPPORT_CHANNEL_ID) !== Boolean(env.ROSTER_STAFF_ROLE_ID)) {
      const missing = env.ROSTER_SUPPORT_CHANNEL_ID ? 'ROSTER_STAFF_ROLE_ID' : 'ROSTER_SUPPORT_CHANNEL_ID';
      ctx.addIssue({ code: 'custom', path: [missing], message: 'set ROSTER_SUPPORT_CHANNEL_ID and ROSTER_STAFF_ROLE_ID together' });
    }
  });

export type RosterEnv = z.infer<typeof rosterEnvSchema>;

export interface TicketSettings {
  supportChannelId: string;
  staffRoleId: string;
  mode: 'thread' | 'channel';
  categoryId?: string;
  archiveChannelId?: string;
}

export interface RosterConfig {
  env: RosterEnv;
  timezone: string;
  faqPath: string;
  /** Null when Discord support tickets are not configured. */
  tickets: TicketSettings | null;
}

export const DEFAULT_FAQ_PATH = fileURLToPath(new URL('../faq.json', import.meta.url));

export function loadRosterConfig(source: Record<string, string | undefined> = process.env): RosterConfig {
  const env = loadEnv(rosterEnvSchema, withLegacyEnv(source));
  return {
    env,
    timezone: env.ROSTER_TIMEZONE,
    faqPath: env.ROSTER_FAQ_PATH ?? DEFAULT_FAQ_PATH,
    tickets:
      env.ROSTER_SUPPORT_CHANNEL_ID && env.ROSTER_STAFF_ROLE_ID
        ? {
            supportChannelId: env.ROSTER_SUPPORT_CHANNEL_ID,
            staffRoleId: env.ROSTER_STAFF_ROLE_ID,
            mode: env.ROSTER_TICKET_MODE,
            categoryId: env.ROSTER_TICKET_CATEGORY_ID,
            archiveChannelId: env.ROSTER_TICKET_ARCHIVE_CHANNEL_ID,
          }
        : null,
  };
}
