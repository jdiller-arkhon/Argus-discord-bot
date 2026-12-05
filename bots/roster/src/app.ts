import { createTicketFlow, type Logger, TicketStore } from '@arkhon/shared';
import { DateTime } from 'luxon';
import { createRosterClient } from './roster/index.js';
import { createCertaLinkLookup } from './certa-links.js';
import type { RosterConfig } from './config.js';
import type { RosterContext } from './context.js';
import { openRosterDatabase } from './db.js';
import { ROSTER_COLOR } from './embeds.js';
import { loadFaq } from './faq.js';
import { createSettingsSource } from './settings.js';
import { RosterStore } from './store.js';

/** Wires config, storage, the Roster client, the FAQ, and the shared ticket flow into one context. */
export async function createContext(config: RosterConfig, logger: Logger): Promise<RosterContext> {
  const db = await openRosterDatabase({ path: config.env.ROSTER_DB_PATH, d1BridgeUrl: config.env.D1_BRIDGE_URL });
  const tickets = config.tickets
    ? createTicketFlow({
        product: 'roster',
        productLabel: 'Roster',
        prefix: 'roster-ticket',
        store: new TicketStore(db),
        logger,
        supportChannelId: config.tickets.supportChannelId,
        staffRoleId: config.tickets.staffRoleId,
        mode: config.tickets.mode,
        categoryId: config.tickets.categoryId,
        archiveChannelId: config.tickets.archiveChannelId,
        referenceLabel: 'Roster job ID (optional)',
        color: ROSTER_COLOR,
      })
    : null;

  const roster = createRosterClient(config, db);
  return {
    config,
    store: new RosterStore(db),
    roster,
    settings: createSettingsSource(roster, logger),
    faq: loadFaq(config.faqPath),
    certaLinks: createCertaLinkLookup(config.env.CERTA_DB_PATH, logger),
    tickets,
    logger,
    now: () => DateTime.now().setZone(config.timezone),
  };
}
