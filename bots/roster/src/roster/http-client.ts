import { randomUUID } from 'node:crypto';
import { type FetchFn, HttpError, HttpNetworkError, HttpTimeoutError, requestJson } from '@arkhon/shared';
import { z } from 'zod';
import {
  type RosterClient,
  RosterAuthError,
  RosterError,
  RosterInvalidLinkCodeError,
  RosterNotFoundError,
  RosterRejectedError,
  RosterResponseError,
  RosterUnavailableError,
  RosterUserNotFoundError,
} from './client.js';
import {
  type AcceptMissionResult,
  acceptMissionResultSchema,
  type BotSettings,
  botSettingsSchema,
  dutySchema,
  type FieldStepResult,
  fieldStepResultSchema,
  type JobStep,
  type PilotStats,
  pilotStatsSchema,
  type TodaySummary,
  todaySummarySchema,
  type CredentialSummary,
  credentialSummarySchema,
  type Earnings,
  earningsSchema,
  healthResponseSchema,
  type JobDetail,
  jobDetailSchema,
  jobListSchema,
  type JobScope,
  type JobSummary,
  type LinkResult,
  linkResultSchema,
  type MissionBoard,
  missionBoardSchema,
  type ServiceStatus,
  serviceStatusSchema,
} from './types.js';

export interface HttpRosterClientOptions {
  baseUrl: string;
  token: string;
  /**
   * Optional separate status endpoint. It may return a full ServiceStatus or
   * the platform's existing `GET /api/health` body (`{ ok, db }`). The API
   * token is never sent to it.
   */
  statusUrl?: string;
  timeoutMs?: number;
  attempts?: number;
  backoffMs?: number;
  fetchFn?: FetchFn;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

/** What a 404 means for a given call. */
type NotFoundMeaning = 'user' | 'link-code' | 'resource';

/**
 * Roster REST client. Every request uses a bearer token, a 10s per-attempt
 * timeout, and up to 3 attempts with exponential backoff (500ms, 1s) on
 * 5xx/timeouts. POSTs carry an `Idempotency-Key` so retries cannot accept a
 * mission twice. Responses are validated with zod.
 */
export class HttpRosterClient implements RosterClient {
  private readonly baseUrl: string;
  private readonly now: () => Date;

  constructor(private readonly options: HttpRosterClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.now = options.now ?? (() => new Date());
  }

  async redeemLinkCode(code: string, discordUserId: string): Promise<LinkResult> {
    return this.call(linkResultSchema, 'POST', '/v1/discord/link-codes/redeem', {
      body: { code, discordUserId },
      notFound: 'link-code',
    });
  }

  async getServiceStatus(): Promise<ServiceStatus> {
    if (!this.options.statusUrl) {
      return this.call(serviceStatusSchema, 'GET', '/v1/status', {});
    }
    return this.fetchStatusUrl(this.options.statusUrl);
  }

  async listJobs(rosterUserId: string, scope: JobScope): Promise<JobSummary[]> {
    const result = await this.call(jobListSchema, 'GET', `${userPath(rosterUserId)}/jobs?scope=${scope}`, { notFound: 'user' });
    return result.jobs;
  }

  async getJob(rosterUserId: string, jobId: number): Promise<JobDetail> {
    return this.call(jobDetailSchema, 'GET', `${userPath(rosterUserId)}/jobs/${jobId}`, { notFound: 'resource' });
  }

  async listOpenMissions(rosterUserId: string): Promise<MissionBoard> {
    return this.call(missionBoardSchema, 'GET', `${userPath(rosterUserId)}/missions/open`, { notFound: 'user' });
  }

  async acceptMission(rosterUserId: string, missionId: number): Promise<AcceptMissionResult> {
    return this.call(acceptMissionResultSchema, 'POST', `${userPath(rosterUserId)}/missions/${missionId}/accept`, {
      body: {},
      notFound: 'resource',
    });
  }

  async getEarnings(rosterUserId: string): Promise<Earnings> {
    return this.call(earningsSchema, 'GET', `${userPath(rosterUserId)}/earnings`, { notFound: 'user' });
  }

  async getCredentials(rosterUserId: string): Promise<CredentialSummary> {
    return this.call(credentialSummarySchema, 'GET', `${userPath(rosterUserId)}/credentials`, { notFound: 'user' });
  }

  async getBotSettings(rosterUserId: string): Promise<BotSettings> {
    return this.call(botSettingsSchema, 'GET', `${userPath(rosterUserId)}/settings`, { notFound: 'user' });
  }

  async updateBotSettings(rosterUserId: string, settings: BotSettings): Promise<BotSettings> {
    return this.call(botSettingsSchema, 'PUT', `${userPath(rosterUserId)}/settings`, { body: settings, notFound: 'user' });
  }

  async getToday(rosterUserId: string): Promise<TodaySummary> {
    return this.call(todaySummarySchema, 'GET', `${userPath(rosterUserId)}/today`, { notFound: 'user' });
  }

  async getStats(rosterUserId: string): Promise<PilotStats> {
    return this.call(pilotStatsSchema, 'GET', `${userPath(rosterUserId)}/stats`, { notFound: 'user' });
  }

  async getDuty(rosterUserId: string): Promise<boolean> {
    return (await this.call(dutySchema, 'GET', `${userPath(rosterUserId)}/duty`, { notFound: 'user' })).onDuty;
  }

  async setDuty(rosterUserId: string, onDuty: boolean): Promise<boolean> {
    return (await this.call(dutySchema, 'PUT', `${userPath(rosterUserId)}/duty`, { body: { onDuty }, notFound: 'user' })).onDuty;
  }

  async postJobStep(rosterUserId: string, jobId: number, step: JobStep, note: string | null): Promise<FieldStepResult> {
    return this.call(fieldStepResultSchema, 'POST', `${userPath(rosterUserId)}/jobs/${jobId}/steps`, {
      body: { step, note },
      notFound: 'resource',
    });
  }

  async unlinkAccount(rosterUserId: string): Promise<void> {
    await this.call(z.object({ unlinked: z.boolean() }), 'DELETE', `${userPath(rosterUserId)}/link`, { notFound: 'user' });
  }

  /**
   * A status endpoint that is down *is* the status: 5xx and timeouts after
   * retries are reported as an outage rather than thrown.
   */
  private async fetchStatusUrl(url: string): Promise<ServiceStatus> {
    let raw: unknown;
    try {
      raw = await requestJson(url, this.requestOptions({}));
    } catch (error) {
      if (
        (error instanceof HttpError && error.status >= 500) ||
        error instanceof HttpTimeoutError ||
        error instanceof HttpNetworkError
      ) {
        return {
          state: 'outage',
          summary: 'Roster is not responding to health checks.',
          components: [],
          updatedAt: this.now().toISOString(),
        };
      }
      throw translateError(error, undefined);
    }

    const full = serviceStatusSchema.safeParse(raw);
    if (full.success) return full.data;
    const health = healthResponseSchema.safeParse(raw);
    if (health.success) {
      return {
        state: health.data.ok ? 'operational' : 'outage',
        summary: health.data.ok ? null : 'Roster reports it cannot reach its database.',
        components: health.data.db ? [{ name: 'Database', state: health.data.db === 'ok' ? 'operational' : 'outage' }] : [],
        updatedAt: this.now().toISOString(),
      };
    }
    throw new RosterResponseError(`Unexpected response from the Roster status endpoint: ${full.error.message}`);
  }

  private requestOptions(extra: { method?: string; headers?: Record<string, string>; json?: unknown }) {
    return {
      ...extra,
      timeoutMs: this.options.timeoutMs ?? 10_000,
      attempts: this.options.attempts ?? 3,
      backoffMs: this.options.backoffMs ?? 500,
      fetchFn: this.options.fetchFn,
      sleep: this.options.sleep,
    };
  }

  private async call<S extends z.ZodTypeAny>(
    schema: S,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    opts: { body?: unknown; notFound?: NotFoundMeaning },
  ): Promise<z.infer<S>> {
    const headers: Record<string, string> = { authorization: `Bearer ${this.options.token}` };
    if (method === 'POST') headers['idempotency-key'] = randomUUID();

    let raw: unknown;
    try {
      raw = await requestJson(`${this.baseUrl}${path}`, this.requestOptions({ method, headers, json: opts.body }));
    } catch (error) {
      throw translateError(error, opts.notFound);
    }

    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new RosterResponseError(`Unexpected response from Roster ${method} ${path.split('?')[0]}: ${parsed.error.message}`);
    }
    return parsed.data;
  }
}

function userPath(rosterUserId: string): string {
  return `/v1/users/${encodeURIComponent(rosterUserId)}`;
}

/** Error bodies are `{ code?: string, message?: string }`. */
function errorBody(body: string): { code?: string; message?: string } {
  try {
    const parsed = JSON.parse(body) as { code?: unknown; message?: unknown; error?: unknown };
    return {
      code: typeof parsed.code === 'string' ? parsed.code : undefined,
      message:
        typeof parsed.message === 'string' ? parsed.message : typeof parsed.error === 'string' ? parsed.error : undefined,
    };
  } catch {
    return {};
  }
}

export function translateError(error: unknown, notFound: NotFoundMeaning | undefined): RosterError {
  if (error instanceof HttpError) {
    const { code, message } = errorBody(error.body);
    if (error.status === 401) return new RosterAuthError('Roster rejected the bot API token');
    if (error.status === 403) {
      // A permission refusal for this user (e.g. a client asking for pilot data)
      // carries code "not_allowed"; anything else is a bad bot token.
      return code === 'not_allowed'
        ? new RosterRejectedError('Roster refused the request', message)
        : new RosterAuthError('Roster rejected the bot API token');
    }
    if (error.status === 404 || error.status === 410) {
      if (notFound === 'link-code') return new RosterInvalidLinkCodeError(message ?? 'Link code is invalid, expired, or already used');
      if (notFound === 'user' || code === 'user_not_found') return new RosterUserNotFoundError(message ?? 'Roster user not found');
      if (notFound === 'resource') return new RosterNotFoundError(message ?? 'Not found');
    }
    if (error.status === 400 || error.status === 409 || error.status === 422) {
      return new RosterRejectedError('Roster rejected the request', message);
    }
    if (error.status >= 500) return new RosterUnavailableError(`Roster returned HTTP ${error.status} after retries`);
    return new RosterError(`Roster returned HTTP ${error.status}`);
  }
  if (error instanceof HttpTimeoutError || error instanceof HttpNetworkError) {
    return new RosterUnavailableError(error.message);
  }
  if (error instanceof SyntaxError) return new RosterResponseError('Roster returned a non-JSON response');
  return new RosterError(error instanceof Error ? error.message : String(error));
}
