import { EMPTY_JOB_VIEW, reduceJobEvent } from '../src/lib/jobState.js';

/** What a tab knows after these events: [[name, payload]]. */
export const play = (events, view = EMPTY_JOB_VIEW) =>
  events.reduce((seen, [name, payload]) => reduceJobEvent(seen, name, payload), view);
