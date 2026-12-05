import { ConfigError, signBody } from '@arkhon/shared';
import { DateTime } from 'luxon';
import { MockRosterClient } from '../roster/mock-client.js';
import { SERVICE_STATES, type ServiceState } from '../roster/types.js';
import { loadRosterConfig } from '../config.js';
import { openRosterDatabase } from '../db.js';
import { sampleEvent } from '../events/samples.js';
import { EVENT_TYPES, isEventType } from '../events/types.js';
import { RosterStore } from '../store.js';
import { SIGNATURE_HEADER, WEBHOOK_PATH } from '../webhook/server.js';

const USAGE = `Local development helpers (reads ../../.env):

  pnpm roster:event <type> [--discord <discordUserId>] [--state <state>]
      Signs a sample Roster event with ROSTER_WEBHOOK_SECRET and POSTs it to the
      running bot. --discord makes it a personal event for that linked user.
      Types: ${EVENT_TYPES.join(', ')}

  pnpm roster:mock-status <${SERVICE_STATES.join('|')}> [summary...]
      ROSTER_CLIENT=mock only: sets what the mock status endpoint reports. The
      bot's poller announces it after ROSTER_STATUS_CONFIRMATIONS polls.`;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

async function sendEvent(args: string[]): Promise<void> {
  const [type] = args;
  if (!isEventType(type)) throw new Error(`Unknown event type "${type ?? ''}".\n\n${USAGE}`);
  const config = loadRosterConfig();
  const secret = config.env.ROSTER_WEBHOOK_SECRET;
  if (!secret) throw new Error('Set ROSTER_WEBHOOK_SECRET in .env first.');

  let userId: string | null = null;
  const discordId = option(args, 'discord');
  if (discordId) {
    const db = await openRosterDatabase({ path: config.env.ROSTER_DB_PATH, d1BridgeUrl: config.env.D1_BRIDGE_URL });
    const link = await new RosterStore(db).getLink(discordId);
    await db.close();
    if (!link) throw new Error(`Discord user ${discordId} is not linked. Run /roster link first.`);
    userId = link.rosterUserId;
  }
  const state = option(args, 'state');
  if (state !== undefined && !(SERVICE_STATES as readonly string[]).includes(state)) {
    throw new Error(`--state must be one of ${SERVICE_STATES.join(', ')}`);
  }

  const body = JSON.stringify(sampleEvent(type, { userId, state: state as ServiceState | undefined }));
  const host = config.env.ROSTER_WEBHOOK_HOST === '0.0.0.0' ? '127.0.0.1' : config.env.ROSTER_WEBHOOK_HOST;
  const url = `http://${host}:${config.env.ROSTER_WEBHOOK_PORT}${WEBHOOK_PATH}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [SIGNATURE_HEADER]: signBody(body, secret) },
    body,
  });
  process.stdout.write(`${response.status} ${await response.text()}\n`);
}

async function setMockStatus(args: string[]): Promise<void> {
  const [state, ...summary] = args;
  if (!state || !(SERVICE_STATES as readonly string[]).includes(state)) {
    throw new Error(`State must be one of ${SERVICE_STATES.join(', ')}.\n\n${USAGE}`);
  }
  const config = loadRosterConfig();
  if (config.env.ROSTER_CLIENT !== 'mock') throw new Error('mock-status only works with ROSTER_CLIENT=mock.');
  const db = await openRosterDatabase({ path: config.env.ROSTER_DB_PATH, d1BridgeUrl: config.env.D1_BRIDGE_URL });
  await new MockRosterClient(db, { timezone: config.timezone, now: () => DateTime.now().setZone(config.timezone) }).setServiceStatus(
    state as ServiceState,
    summary.length > 0 ? summary.join(' ') : null,
  );
  await db.close();
  process.stdout.write(`Mock Roster status set to ${state}.\n`);
}

const [command, ...rest] = process.argv.slice(2);
try {
  if (command === 'event') await sendEvent(rest);
  else if (command === 'status') await setMockStatus(rest);
  else process.stdout.write(`${USAGE}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof ConfigError || error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
