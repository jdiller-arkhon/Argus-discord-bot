import type {
  AcceptMissionResult,
  BotSettings,
  FieldStepResult,
  JobStep,
  PilotStats,
  TodaySummary,
  CredentialSummary,
  Earnings,
  JobDetail,
  JobScope,
  JobSummary,
  LinkResult,
  MissionBoard,
  ServiceStatus,
} from './types.js';

/**
 * Everything the bot needs from the Roster platform. Commands depend only on
 * this interface; see HttpRosterClient (production) and MockRosterClient (local).
 */
export interface RosterClient {
  /** Redeems a one-time code generated in Roster (Settings → Discord). */
  redeemLinkCode(code: string, discordUserId: string): Promise<LinkResult>;
  getServiceStatus(): Promise<ServiceStatus>;
  /** Jobs the user booked (client) or was assigned (pilot). */
  listJobs(rosterUserId: string, scope: JobScope): Promise<JobSummary[]>;
  getJob(rosterUserId: string, jobId: number): Promise<JobDetail>;
  /** Open missions the pilot can see right now (respects standing-tier visibility delays). */
  listOpenMissions(rosterUserId: string): Promise<MissionBoard>;
  /** Claims an open mission for the pilot. The only write; the bot confirms with a button first. */
  acceptMission(rosterUserId: string, missionId: number): Promise<AcceptMissionResult>;
  getEarnings(rosterUserId: string): Promise<Earnings>;
  getCredentials(rosterUserId: string): Promise<CredentialSummary>;
  /** The user's bot settings (alert types, mission alert filters, quiet hours). */
  getBotSettings(rosterUserId: string): Promise<BotSettings>;
  /** Replaces the user's bot settings; returns what Roster stored. */
  updateBotSettings(rosterUserId: string, settings: BotSettings): Promise<BotSettings>;
  /** Today's jobs and what needs attention, in the user's time zone (also the daily digest). */
  getToday(rosterUserId: string): Promise<TodaySummary>;
  /** Pilot performance: work done, earnings, rating, reviews, next standing tier. */
  getStats(rosterUserId: string): Promise<PilotStats>;
  getDuty(rosterUserId: string): Promise<boolean>;
  /** Goes on or off duty. A write; the bot confirms with a button first. */
  setDuty(rosterUserId: string, onDuty: boolean): Promise<boolean>;
  /** Records a live field step on the pilot's job. A write; confirmed first. */
  postJobStep(rosterUserId: string, jobId: number, step: JobStep, note: string | null): Promise<FieldStepResult>;
  /** Removes the Discord link on Roster, so it stops sending this user's events. */
  unlinkAccount(rosterUserId: string): Promise<void>;
}

export class RosterError extends Error {
  override name = 'RosterError';
}

/** The link code is unknown, expired, or already used. */
export class RosterInvalidLinkCodeError extends RosterError {
  override name = 'RosterInvalidLinkCodeError';
}

/** The Roster user no longer exists (e.g. account deleted after linking). */
export class RosterUserNotFoundError extends RosterError {
  override name = 'RosterUserNotFoundError';
}

/** A job or mission does not exist or is not visible to this user. */
export class RosterNotFoundError extends RosterError {
  override name = 'RosterNotFoundError';
}

/** The backend refused the request (HTTP 400/403/409/422), e.g. a mission already taken. */
export class RosterRejectedError extends RosterError {
  override name = 'RosterRejectedError';
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
  }
}

/** The bot's API token was rejected (HTTP 401). */
export class RosterAuthError extends RosterError {
  override name = 'RosterAuthError';
}

/** Timeout, network error, or 5xx after all retries. */
export class RosterUnavailableError extends RosterError {
  override name = 'RosterUnavailableError';
}

/** The backend responded with a body that does not match the expected schema. */
export class RosterResponseError extends RosterError {
  override name = 'RosterResponseError';
}
