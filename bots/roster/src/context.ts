import { type Logger, type TicketFlow, UserFacingError } from '@arkhon/shared';
import type { DateTime } from 'luxon';
import {
  type RosterClient,
  RosterAuthError,
  RosterInvalidLinkCodeError,
  RosterNotFoundError,
  RosterRejectedError,
  RosterResponseError,
  RosterUnavailableError,
  RosterUserNotFoundError,
} from './roster/index.js';
import type { CertaLinkLookup } from './certa-links.js';
import type { RosterConfig } from './config.js';
import type { Faq } from './faq.js';
import type { SettingsSource } from './settings.js';
import type { RosterStore, Link } from './store.js';

export interface RosterContext {
  config: RosterConfig;
  store: RosterStore;
  roster: RosterClient;
  /** The user's bot settings, stored on Roster (pilot portal → Discord bot). */
  settings: SettingsSource;
  faq: Faq;
  certaLinks: CertaLinkLookup;
  /** Null when ROSTER_SUPPORT_CHANNEL_ID / ROSTER_STAFF_ROLE_ID are not set. */
  tickets: TicketFlow | null;
  logger: Logger;
  /** Current time in the bot's configured time zone. */
  now: () => DateTime;
}

export const NOT_LINKED_MESSAGE =
  "Your Discord account isn't linked to Roster yet. In Roster, open **Settings → Discord** to get a one-time code, " +
  'then run `/roster link code:<code>`.';

export const PILOT_ONLY_MESSAGE =
  'That command is for Roster pilots. Your linked account is a client account; try `/roster jobs` instead.';

/** Returns the caller's link or throws a friendly "not linked" error. */
export async function requireLink(context: RosterContext, discordUserId: string): Promise<Link> {
  const link = await context.store.getLink(discordUserId);
  if (!link) throw new UserFacingError(NOT_LINKED_MESSAGE);
  return link;
}

/** Like {@link requireLink}, but only for pilot accounts. */
export async function requirePilot(context: RosterContext, discordUserId: string): Promise<Link> {
  const link = await requireLink(context, discordUserId);
  if (link.role !== 'pilot') throw new UserFacingError(PILOT_ONLY_MESSAGE);
  return link;
}

/**
 * Runs a Roster API call and converts its typed errors into messages the user
 * can act on. Unexpected failures are logged and rethrown as-is.
 */
export async function callRoster<T>(
  context: RosterContext,
  action: string,
  call: () => Promise<T>,
  /** The caller's Discord ID: a link Roster no longer knows is removed here too. */
  discordUserId?: string,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof RosterUserNotFoundError && discordUserId) {
      // Unlinked on the website (or the account was retired): forget the
      // stale link so the user is not stuck with a broken one.
      await context.store.deleteLink(discordUserId);
      context.logger.info('Removed stale Roster link', { discordUserId, action });
      throw new UserFacingError(
        'Your Discord link was removed on Roster, so it has been removed here too. Link again with `/roster link code:<code>`.',
      );
    }
    if (error instanceof RosterInvalidLinkCodeError) {
      throw new UserFacingError(
        "That link code isn't valid. Codes are single-use and expire; generate a new one in Roster and try again.",
      );
    }
    if (error instanceof RosterUserNotFoundError) {
      throw new UserFacingError('Your linked Roster account could not be found. Run `/roster unlink`, then link again with a new code.');
    }
    if (error instanceof RosterNotFoundError) {
      throw new UserFacingError("Roster couldn't find that, or it isn't on your account.");
    }
    if (error instanceof RosterRejectedError) {
      throw new UserFacingError(error.detail ?? 'Roster declined that request.');
    }
    if (error instanceof RosterUnavailableError) {
      context.logger.warn('Roster unavailable', { action, error });
      throw new UserFacingError('Roster is not responding right now. Please try again in a few minutes.');
    }
    if (error instanceof RosterAuthError || error instanceof RosterResponseError) {
      context.logger.error('Roster integration error', { action, error });
      throw new UserFacingError('The Roster integration is misconfigured. An admin has been notified in the bot logs.');
    }
    throw error;
  }
}
