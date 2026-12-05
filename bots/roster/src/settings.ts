import { type Logger, TtlCache } from '@arkhon/shared';
import type { RosterClient } from './roster/client.js';
import { type BotSettings, DEFAULT_BOT_SETTINGS } from './roster/types.js';

/** How long a user's settings are reused before asking Roster again. */
export const SETTINGS_TTL_MS = 60_000;

export interface SettingsSource {
  /** The user's settings; the defaults if Roster cannot be reached, so alerts still flow. */
  get(rosterUserId: string): Promise<BotSettings>;
  /** Saves through Roster and refreshes the cached copy. */
  update(rosterUserId: string, settings: BotSettings): Promise<BotSettings>;
}

/**
 * Bot settings live on Roster (pilot portal → Discord bot, or `/roster alerts`).
 * Event delivery reads them per event, so they are cached briefly to avoid an
 * API call per DM; a change made on the website applies within a minute.
 */
export function createSettingsSource(roster: RosterClient, logger: Logger, ttlMs = SETTINGS_TTL_MS): SettingsSource {
  const cache = new TtlCache<BotSettings>(ttlMs);
  return {
    async get(rosterUserId) {
      try {
        return await cache.getOrLoad(rosterUserId, () => roster.getBotSettings(rosterUserId));
      } catch (error) {
        logger.warn('Could not load bot settings from Roster; using defaults', { rosterUserId, error });
        return DEFAULT_BOT_SETTINGS;
      }
    },
    async update(rosterUserId, settings) {
      const saved = await roster.updateBotSettings(rosterUserId, settings);
      cache.set(rosterUserId, saved);
      return saved;
    },
  };
}
