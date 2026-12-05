import type { AddressInfo } from 'node:net';
import { migrate, openSqliteDb, signBody, silentLogger } from '@arkhon/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { rosterMigrations } from '../src/db.js';
import { sampleEvent } from '../src/events/samples.js';
import type { RosterEvent } from '../src/events/types.js';
import { LEGACY_SIGNATURE_HEADER, LEGACY_WEBHOOK_PATH, withLegacyEnv } from '../src/legacy.js';
import { linkResultSchema } from '../src/roster/types.js';
import { RosterStore } from '../src/store.js';
import { createWebhookServer } from '../src/webhook/server.js';

const SECRET = 'test-webhook-secret-123';
const servers: { close(): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

describe('rename from Argus to Roster', () => {
  it('keeps links saved before the column rename', async () => {
    const db = await openSqliteDb(':memory:', []);
    await migrate(db, rosterMigrations.filter((m) => m.version < 4));
    await db.run(
      "INSERT INTO links (discord_user_id, argus_user_id, display_name, role, linked_at) VALUES ('d-1', 'u-1', 'Ava', 'pilot', '2026-10-01T00:00:00Z')",
    );
    await migrate(db, rosterMigrations);
    expect(await new RosterStore(db).getLink('d-1')).toMatchObject({ rosterUserId: 'u-1', displayName: 'Ava' });
  });

  it('fills unset ROSTER_* settings from legacy ARGUS_* names, never overriding a set one', () => {
    const env = withLegacyEnv({ ARGUS_API_TOKEN: 'old', ARGUS_CLIENT: 'mock', ROSTER_CLIENT: 'http', ROSTER_TIMEZONE: '' , ARGUS_TIMEZONE: 'UTC' });
    expect(env.ROSTER_API_TOKEN).toBe('old');
    expect(env.ROSTER_CLIENT).toBe('http');
    expect(env.ROSTER_TIMEZONE).toBe('UTC');
  });

  it('accepts the link response the website sent before its rename', () => {
    expect(linkResultSchema.parse({ argusUserId: 'u-1', displayName: 'Ava', role: 'pilot' })).toEqual({
      rosterUserId: 'u-1',
      displayName: 'Ava',
      role: 'pilot',
    });
  });

  it('accepts events on the legacy webhook path and signature header', async () => {
    const dispatched: RosterEvent[] = [];
    const server = createWebhookServer({
      secret: SECRET,
      logger: silentLogger,
      isReady: () => true,
      claimEvent: async () => true,
      releaseEvent: async () => {},
      dispatch: async (event) => {
        dispatched.push(event);
        return { route: 'dm', delivered: true };
      },
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const body = JSON.stringify(sampleEvent('payout.paid', { userId: 'u-1' }));
    const ok = await fetch(`${base}${LEGACY_WEBHOOK_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LEGACY_SIGNATURE_HEADER]: signBody(body, SECRET) },
      body,
    });
    expect(ok.status).toBe(200);
    expect(dispatched).toHaveLength(1);
    const bad = await fetch(`${base}${LEGACY_WEBHOOK_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [LEGACY_SIGNATURE_HEADER]: signBody(body, 'wrong-secret') },
      body,
    });
    expect(bad.status).toBe(401);
  });
});
