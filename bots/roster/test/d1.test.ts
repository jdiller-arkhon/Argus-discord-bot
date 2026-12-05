import { describe, expect, it } from 'vitest';
import { bridged } from '../../../packages/shared/test/d1-fake.js';
import { MockRosterClient } from '../src/roster/mock-client.js';
import { rosterMigrations } from '../src/db.js';
import { RosterStore } from '../src/store.js';
import { migrate } from '@arkhon/shared';
import { NOW, USER } from './fixtures.js';

// The bot on Cloudflare: every migration and query goes through the D1 bridge.
describe('Roster on D1', () => {
  it('applies every migration and serves the store and mock client', async () => {
    const { db } = bridged();
    expect(await migrate(db, rosterMigrations)).toEqual(rosterMigrations.map((m) => m.version));

    const store = new RosterStore(db);
    await store.upsertLink({ discordUserId: USER, rosterUserId: 'roster-1', displayName: 'Ava', role: 'pilot' });
    expect(await store.getLink(USER)).toMatchObject({ rosterUserId: 'roster-1', role: 'pilot' });
    expect(await store.claimEvent('evt_1', 'payout.paid')).toBe(true);
    expect(await store.claimEvent('evt_1', 'payout.paid')).toBe(false);

    const mock = new MockRosterClient(db, { timezone: 'America/Denver', now: () => NOW });
    const linked = await mock.redeemLinkCode('PILOT-1', USER);
    expect(linked.role).toBe('pilot');
    expect((await mock.listJobs(linked.rosterUserId, 'active')).length).toBeGreaterThan(0);
    const board = await mock.listOpenMissions(linked.rosterUserId);
    const accepted = await mock.acceptMission(linked.rosterUserId, board.missions[0]!.id);
    expect(accepted.jobId).toBeGreaterThan(0);
  });
});
