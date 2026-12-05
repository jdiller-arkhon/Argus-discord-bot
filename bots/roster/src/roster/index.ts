import type { SqlDb } from '@arkhon/shared';
import type { RosterConfig } from '../config.js';
import type { RosterClient } from './client.js';
import { HttpRosterClient } from './http-client.js';
import { MockRosterClient } from './mock-client.js';

export * from './client.js';
export * from './types.js';
export { HttpRosterClient } from './http-client.js';
export { MockRosterClient } from './mock-client.js';

/**
 * Picks the Roster client implementation from `ROSTER_CLIENT`. In mock mode,
 * `ROSTER_STATUS_URL` still applies, so `/roster status` and #roster-status can
 * follow the real platform's health probe before the bot API exists.
 */
export function createRosterClient(config: RosterConfig, db: SqlDb): RosterClient {
  const statusUrl = config.env.ROSTER_STATUS_URL;
  if (config.env.ROSTER_CLIENT === 'mock') {
    const mock = new MockRosterClient(db, { timezone: config.timezone });
    if (!statusUrl) return mock;
    // The token is never sent to the status URL, so none is configured here.
    const status = new HttpRosterClient({ baseUrl: statusUrl, token: '', statusUrl });
    return withStatusFrom(mock, status);
  }
  // Presence is guaranteed by the config schema when ROSTER_CLIENT=http.
  return new HttpRosterClient({
    baseUrl: config.env.ROSTER_API_BASE_URL!,
    token: config.env.ROSTER_API_TOKEN!,
    statusUrl,
  });
}

/** Uses `statusSource` for service status and `client` for everything else. */
export function withStatusFrom(client: RosterClient, statusSource: Pick<RosterClient, 'getServiceStatus'>): RosterClient {
  return {
    redeemLinkCode: (code, discordUserId) => client.redeemLinkCode(code, discordUserId),
    getServiceStatus: () => statusSource.getServiceStatus(),
    listJobs: (userId, scope) => client.listJobs(userId, scope),
    getJob: (userId, jobId) => client.getJob(userId, jobId),
    listOpenMissions: (userId) => client.listOpenMissions(userId),
    acceptMission: (userId, missionId) => client.acceptMission(userId, missionId),
    getEarnings: (userId) => client.getEarnings(userId),
    getCredentials: (userId) => client.getCredentials(userId),
    getBotSettings: (userId) => client.getBotSettings(userId),
    updateBotSettings: (userId, settings) => client.updateBotSettings(userId, settings),
    getToday: (userId) => client.getToday(userId),
    getStats: (userId) => client.getStats(userId),
    getDuty: (userId) => client.getDuty(userId),
    setDuty: (userId, onDuty) => client.setDuty(userId, onDuty),
    postJobStep: (userId, jobId, step, note) => client.postJobStep(userId, jobId, step, note),
    unlinkAccount: (userId) => client.unlinkAccount(userId),
  };
}
