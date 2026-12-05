import type { ScheduledJob } from '@arkhon/shared';
import type { RosterContext } from './context.js';

/** Webhook IDs are kept this long to catch late Roster retries. */
export const PROCESSED_EVENT_RETENTION_DAYS = 30;

export function createJobs(context: RosterContext): ScheduledJob[] {
  return [
    {
      name: 'prune-processed-events',
      schedule: { kind: 'daily', time: '03:30' },
      run: async () => {
        const removed = await context.store.pruneProcessedEvents(PROCESSED_EVENT_RETENTION_DAYS);
        context.logger.info('Pruned processed Roster events', { removed });
      },
    },
  ];
}
