/**
 * Compatibility with the platform's former name, Argus. Everything that still accepts an old
 * name lives here, so the whole shim is one file to delete once the website, the GitHub
 * secrets and every local .env use the Roster names.
 *
 * - The website (Arkhon-Industries) may still post events to the old path with the old header,
 *   and return `argusUserId` from link-code redemption, until its rename deploys.
 * - Settings saved as ARGUS_* (GitHub secrets, Worker secrets, .env files) keep working:
 *   each fills the matching ROSTER_* name when that one is unset.
 */
export const LEGACY_WEBHOOK_PATH = '/webhooks/argus';
export const LEGACY_SIGNATURE_HEADER = 'x-argus-signature';
export const LEGACY_LINK_USER_ID_KEY = 'argusUserId';

const LEGACY_ENV_PREFIX = 'ARGUS_';
const ENV_PREFIX = 'ROSTER_';

/** Returns a copy of `source` where every unset ROSTER_X is filled from a legacy ARGUS_X. */
export function withLegacyEnv<T>(source: Record<string, T | undefined>): Record<string, T | undefined> {
  const out: Record<string, T | undefined> = { ...source };
  for (const [key, value] of Object.entries(source)) {
    if (!key.startsWith(LEGACY_ENV_PREFIX)) continue;
    const name = ENV_PREFIX + key.slice(LEGACY_ENV_PREFIX.length);
    const current = out[name];
    if (current === undefined || (typeof current === 'string' && current.trim() === '')) out[name] = value;
  }
  return out;
}
