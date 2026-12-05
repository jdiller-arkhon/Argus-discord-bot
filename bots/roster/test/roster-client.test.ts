import { describe, expect, it } from 'vitest';
import {
  RosterAuthError,
  RosterInvalidLinkCodeError,
  RosterNotFoundError,
  RosterRejectedError,
  RosterResponseError,
  RosterUnavailableError,
  RosterUserNotFoundError,
} from '../src/roster/client.js';
import { HttpRosterClient } from '../src/roster/http-client.js';
import { createRosterClient, withStatusFrom } from '../src/roster/index.js';
import { MockRosterClient } from '../src/roster/mock-client.js';
import { openRosterDatabase } from '../src/db.js';
import { NOW, testConfig, USER } from './fixtures.js';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: (() => Response | Promise<Response>)[]) {
  const calls: Call[] = [];
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next();
  }) as typeof fetch;
  return { fn, calls };
}

const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function client(responses: (() => Response | Promise<Response>)[], options: { statusUrl?: string; timeoutMs?: number } = {}) {
  const fake = fakeFetch(responses);
  const sleeps: number[] = [];
  const roster = new HttpRosterClient({
    baseUrl: 'https://roster.example.com/api/',
    token: 'secret-token',
    fetchFn: fake.fn,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    now: () => new Date('2026-10-10T18:00:00Z'),
    ...options,
  });
  return { roster, calls: fake.calls, sleeps };
}

const header = (call: Call, name: string) => (call.init.headers as Record<string, string>)[name];

const jobSummary = {
  id: 1042,
  title: 'Roof inspection',
  serviceType: 'Roof Inspection',
  status: 'in_progress',
  paymentStatus: 'paid',
  scheduledFor: '2026-10-10',
  timeWindow: 'morning',
  amountCents: 37_500,
  locality: 'Boulder, CO',
  viewerRole: 'client',
  counterpartName: 'Ava R.',
  latestStep: 'on_site',
};

describe('HttpRosterClient', () => {
  it('redeems link codes with a bearer token and an idempotency key', async () => {
    const { roster, calls } = client([json(200, { rosterUserId: 'u_1', displayName: 'Ava', role: 'pilot', email: 'x@y.z' })]);
    expect(await roster.redeemLinkCode('ABC-123', USER)).toEqual({ rosterUserId: 'u_1', displayName: 'Ava', role: 'pilot' });
    const [call] = calls;
    expect(call!.url).toBe('https://roster.example.com/api/v1/discord/link-codes/redeem');
    expect(call!.init.method).toBe('POST');
    expect(header(call!, 'authorization')).toBe('Bearer secret-token');
    expect(header(call!, 'idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(String(call!.init.body))).toEqual({ code: 'ABC-123', discordUserId: USER });
  });

  it('strips unknown keys, such as exact addresses, from responses', async () => {
    const { roster, calls } = client([json(200, { jobs: [{ ...jobSummary, address: '1420 Pine St' }] })]);
    const [job] = await roster.listJobs('u/1', 'active');
    expect(job).toEqual(jobSummary);
    expect(job).not.toHaveProperty('address');
    expect(calls[0]!.url).toBe('https://roster.example.com/api/v1/users/u%2F1/jobs?scope=active');
    expect(header(calls[0]!, 'idempotency-key')).toBeUndefined();
  });

  it('retries 5xx with exponential backoff, three attempts in total', async () => {
    const { roster, calls, sleeps } = client([json(502, {}), json(503, {}), json(200, { jobs: [] })]);
    expect(await roster.listJobs('u_1', 'recent')).toEqual([]);
    expect(calls).toHaveLength(3);
    expect(sleeps).toEqual([500, 1000]);
  });

  it('gives up after three 5xx responses', async () => {
    const { roster, calls } = client([json(500, {}), json(500, {}), json(500, {})]);
    await expect(roster.getEarnings('u_1')).rejects.toBeInstanceOf(RosterUnavailableError);
    expect(calls).toHaveLength(3);
  });

  it('times out each attempt and retries', async () => {
    let attempts = 0;
    const roster = new HttpRosterClient({
      baseUrl: 'https://roster.example.com',
      token: 't',
      timeoutMs: 20,
      sleep: async () => {},
      // Never responds; only the per-attempt timeout's abort signal ends it.
      fetchFn: ((_url: string, init: RequestInit) => {
        attempts++;
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        });
      }) as unknown as typeof fetch,
    });
    await expect(roster.getCredentials('u_1')).rejects.toBeInstanceOf(RosterUnavailableError);
    expect(attempts).toBe(3);
  });

  it('does not retry 4xx and maps them to typed errors', async () => {
    const fail = async (status: number, body: unknown, call: (c: HttpRosterClient) => Promise<unknown>) => {
      const { roster, calls } = client([json(status, body)]);
      const error = await call(roster).catch((e: unknown) => e);
      expect(calls).toHaveLength(1);
      return error;
    };
    expect(await fail(404, {}, (c) => c.redeemLinkCode('ABCDEF', USER))).toBeInstanceOf(RosterInvalidLinkCodeError);
    expect(await fail(410, {}, (c) => c.redeemLinkCode('ABCDEF', USER))).toBeInstanceOf(RosterInvalidLinkCodeError);
    expect(await fail(404, {}, (c) => c.getEarnings('u_1'))).toBeInstanceOf(RosterUserNotFoundError);
    expect(await fail(404, {}, (c) => c.getJob('u_1', 5))).toBeInstanceOf(RosterNotFoundError);
    expect(await fail(404, { code: 'user_not_found' }, (c) => c.getJob('u_1', 5))).toBeInstanceOf(RosterUserNotFoundError);
    expect(await fail(401, {}, (c) => c.getEarnings('u_1'))).toBeInstanceOf(RosterAuthError);
    expect(await fail(403, {}, (c) => c.getEarnings('u_1'))).toBeInstanceOf(RosterAuthError);
    const forbidden = await fail(403, { code: 'not_allowed', message: 'Pilots only.' }, (c) => c.getEarnings('u_1'));
    expect(forbidden).toBeInstanceOf(RosterRejectedError);
    expect((forbidden as RosterRejectedError).detail).toBe('Pilots only.');
    const taken = await fail(409, { message: 'Another pilot accepted this mission first.' }, (c) => c.acceptMission('u_1', 9));
    expect(taken).toBeInstanceOf(RosterRejectedError);
    expect((taken as RosterRejectedError).detail).toBe('Another pilot accepted this mission first.');
  });

  it('rejects responses that do not match the schema', async () => {
    const { roster } = client([json(200, { jobs: [{ ...jobSummary, status: 'flying' }] })]);
    await expect(roster.listJobs('u_1', 'active')).rejects.toBeInstanceOf(RosterResponseError);
    const { roster: textClient } = client([() => new Response('<html>oops</html>', { status: 200 })]);
    await expect(textClient.getEarnings('u_1')).rejects.toBeInstanceOf(RosterResponseError);
  });

  it('reads and writes bot settings', async () => {
    const settings = {
      timezone: 'America/Denver',
      disabledAlerts: ['job.step'],
      missionAlerts: { minPayoutCents: 20_000, maxDistanceMi: null, serviceTypes: ['roof'] },
      quietHours: { enabled: true, start: '22:00', end: '07:00', allowUrgent: true },
      digest: { enabled: true, hour: 7, skipEmpty: true },
    };
    const { roster, calls } = client([json(200, settings), json(200, settings)]);
    expect(await roster.getBotSettings('u_1')).toEqual(settings);
    expect(calls[0]!.url).toBe('https://roster.example.com/api/v1/users/u_1/settings');
    expect(await roster.updateBotSettings('u_1', settings as never)).toEqual(settings);
    expect(calls[1]!.init.method).toBe('PUT');
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual(settings);

    const bad = client([json(422, { code: 'invalid_settings', message: 'quietHours.start: Use a 24-hour time like 22:00.' })]);
    const error = await bad.roster.updateBotSettings('u_1', settings as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RosterRejectedError);
  });

  it('calls the pilot tool endpoints', async () => {
    const today = { date: '2026-10-10', timezone: 'America/Denver', todayJobs: [], upcomingJobs: 0, awaitingReview: 0, pilot: null };
    const { roster, calls } = client([
      json(200, today),
      json(200, { onDuty: false }),
      json(200, { onDuty: true }),
      json(200, { jobId: 42, step: 'on_site', at: '2026-10-10T15:00:00.000Z' }),
      json(200, { unlinked: true }),
    ]);
    expect(await roster.getToday('u_1')).toEqual(today);
    expect(await roster.getDuty('u_1')).toBe(false);
    expect(await roster.setDuty('u_1', true)).toBe(true);
    expect(await roster.postJobStep('u_1', 42, 'on_site', 'Gate code worked')).toMatchObject({ step: 'on_site' });
    await roster.unlinkAccount('u_1');
    expect(calls.map((c) => `${c.init.method} ${c.url.replace('https://roster.example.com/api/v1/users/u_1', '')}`)).toEqual([
      'GET /today',
      'GET /duty',
      'PUT /duty',
      'POST /jobs/42/steps',
      'DELETE /link',
    ]);
    expect(JSON.parse(String(calls[3]!.init.body))).toEqual({ step: 'on_site', note: 'Gate code worked' });

    const notYours = client([json(404, { code: 'not_found', message: "That job isn't yours." })]);
    await expect(notYours.roster.postJobStep('u_1', 7, 'on_site', null)).rejects.toBeInstanceOf(RosterNotFoundError);
  });

  it('reads /v1/status by default', async () => {
    const body = { state: 'degraded', summary: 'Slow uploads', components: [], updatedAt: '2026-10-10T17:00:00Z' };
    const { roster, calls } = client([json(200, body)]);
    expect(await roster.getServiceStatus()).toEqual(body);
    expect(calls[0]!.url).toBe('https://roster.example.com/api/v1/status');
  });

  it("maps the platform's existing /api/health probe, without sending the API token", async () => {
    const statusUrl = 'https://arkhonindustries.com/api/health';
    const { roster, calls } = client([json(200, { ok: true, db: 'ok' })], { statusUrl });
    expect(await roster.getServiceStatus()).toMatchObject({
      state: 'operational',
      components: [{ name: 'Database', state: 'operational' }],
    });
    expect(calls[0]!.url).toBe(statusUrl);
    expect(header(calls[0]!, 'authorization')).toBeUndefined();

    const down = client([json(503, { ok: false, db: 'error' }), json(503, { ok: false }), json(503, { ok: false })], { statusUrl });
    expect(await down.roster.getServiceStatus()).toMatchObject({ state: 'outage', updatedAt: '2026-10-10T18:00:00.000Z' });
  });
});

describe('MockRosterClient', () => {
  const setup = async () => {
    const db = await openRosterDatabase({ path: ':memory:' });
    return new MockRosterClient(db, { timezone: 'America/Denver', now: () => NOW });
  };

  it('links by code prefix, once per code, keeping data across relinks', async () => {
    const mock = await setup();
    expect(await mock.redeemLinkCode('client-1', USER)).toEqual({ rosterUserId: `mock-client-${USER}`, displayName: 'Client 5678', role: 'client' });
    await expect(mock.redeemLinkCode('CLIENT-1', USER)).rejects.toBeInstanceOf(RosterInvalidLinkCodeError);
    const before = await mock.listJobs(`mock-client-${USER}`, 'active');
    await mock.redeemLinkCode('CLIENT-2', USER);
    expect(await mock.listJobs(`mock-client-${USER}`, 'active')).toEqual(before);
    expect((await mock.redeemLinkCode('ANYTHING', USER)).role).toBe('pilot');
    expect((await mock.redeemLinkCode('ADMIN-1', USER)).role).toBe('admin');
  });

  it('seeds clients with jobs in every interesting state', async () => {
    const mock = await setup();
    const { rosterUserId } = await mock.redeemLinkCode('CLIENT-1', USER);
    const active = await mock.listJobs(rosterUserId, 'active');
    expect(active.map((j) => j.status)).toEqual(['review', 'in_progress', 'pending']);
    expect(active.find((j) => j.status === 'in_progress')?.latestStep).toBe('in_flight');
    expect((await mock.listJobs(rosterUserId, 'recent')).map((j) => j.status)).toEqual(['completed']);
    await expect(mock.getEarnings(rosterUserId)).rejects.toBeInstanceOf(RosterRejectedError);
  });

  it('lets exactly one pilot win a mission', async () => {
    const mock = await setup();
    const a = (await mock.redeemLinkCode('PILOT-A', USER)).rosterUserId;
    const b = (await mock.redeemLinkCode('PILOT-B', '999999999999999999')).rosterUserId;
    const board = await mock.listOpenMissions(a);
    expect(board).toMatchObject({ canAccept: true, tier: 'established' });
    expect(board.missions).toHaveLength(4);
    const missionId = board.missions[0]!.id;
    const accepted = await mock.acceptMission(a, missionId);
    expect(accepted).toMatchObject({ missionId, title: board.missions[0]!.title });
    await expect(mock.acceptMission(b, missionId)).rejects.toBeInstanceOf(RosterRejectedError);
    expect((await mock.getJob(a, accepted.jobId)).viewerRole).toBe('pilot');
    await expect(mock.getJob(b, accepted.jobId)).rejects.toBeInstanceOf(RosterNotFoundError);
    await expect(mock.acceptMission(a, 9999)).rejects.toBeInstanceOf(RosterNotFoundError);
  });

  it('refuses missions to unverified pilots and refills an empty board', async () => {
    const mock = await setup();
    const pilot = (await mock.redeemLinkCode('PILOT-A', USER)).rosterUserId;
    const board = await mock.listOpenMissions(pilot);
    for (const m of board.missions) await mock.acceptMission(pilot, m.id);
    expect((await mock.listOpenMissions(pilot)).missions).toHaveLength(4);
    await mock.setPilotVerification(pilot, 'verified', true);
    expect((await mock.listOpenMissions(pilot)).canAccept).toBe(false);
    await expect(mock.acceptMission(pilot, (await mock.listOpenMissions(pilot)).missions[0]!.id)).rejects.toBeInstanceOf(
      RosterRejectedError,
    );
  });

  it('reports pilot credentials and a settable service status', async () => {
    const mock = await setup();
    const pilot = (await mock.redeemLinkCode('PILOT-A', USER)).rosterUserId;
    const creds = await mock.getCredentials(pilot);
    expect(creds.credentials.map((c) => c.kind).sort()).toEqual(['drone_reg', 'faa_part107', 'id', 'insurance']);
    expect(creds.credentials.find((c) => c.kind === 'insurance')?.expiresAt).toBe('2026-11-04');
    expect((await mock.getServiceStatus()).state).toBe('operational');
    await mock.setServiceStatus('outage', 'Database unreachable');
    expect(await mock.getServiceStatus()).toMatchObject({ state: 'outage', summary: 'Database unreachable' });
    await expect(mock.getEarnings('mock-pilot-nobody')).rejects.toBeInstanceOf(RosterUserNotFoundError);
  });
});

describe('createRosterClient', () => {
  it('uses the mock, or the mock plus a real status source when ROSTER_STATUS_URL is set', async () => {
    const db = await openRosterDatabase({ path: ':memory:' });
    expect(createRosterClient(testConfig(), db)).toBeInstanceOf(MockRosterClient);
    const combined = createRosterClient(testConfig({ ROSTER_STATUS_URL: 'https://arkhonindustries.com/api/health' }), db);
    expect(combined).not.toBeInstanceOf(MockRosterClient);
    expect((await combined.redeemLinkCode('PILOT-1', USER)).role).toBe('pilot');
    expect(createRosterClient(testConfig({ ROSTER_CLIENT: 'http', ROSTER_API_BASE_URL: 'https://a.test', ROSTER_API_TOKEN: 't' }), db)).toBeInstanceOf(
      HttpRosterClient,
    );
  });

  it('routes only status calls to the status source', async () => {
    const mock = new MockRosterClient(await openRosterDatabase({ path: ':memory:' }), { timezone: 'America/Denver', now: () => NOW });
    const outage = { state: 'outage' as const, summary: null, components: [], updatedAt: '2026-10-10T18:00:00Z' };
    const client = withStatusFrom(mock, { getServiceStatus: async () => outage });
    expect(await client.getServiceStatus()).toBe(outage);
    const { rosterUserId } = await client.redeemLinkCode('CLIENT-1', USER);
    expect(await client.listJobs(rosterUserId, 'active')).toHaveLength(3);
  });
});
