import {
  EVENT_STREAM_KEEPALIVE_MS,
  EVENT_STREAM_MAX_PER_SESSION,
  EVENT_STREAM_RETRY_MS,
  EVENT_STREAM_SESSION_CHECK_MS,
} from '@iconweave/contracts';

export const EVENT_STREAM_SETTINGS = Symbol('EVENT_STREAM_SETTINGS');

/** Tempi e tetto del flusso degli eventi. In produzione i valori dei contratti; le prove accorciano i tempi. */
export interface EventStreamSettings {
  keepaliveMs: number;
  sessionCheckMs: number;
  maxPerSession: number;
  retryMs: number;
}

export function eventStreamSettings(overrides: Partial<EventStreamSettings> = {}): EventStreamSettings {
  return {
    keepaliveMs: overrides.keepaliveMs ?? EVENT_STREAM_KEEPALIVE_MS,
    sessionCheckMs: overrides.sessionCheckMs ?? EVENT_STREAM_SESSION_CHECK_MS,
    maxPerSession: overrides.maxPerSession ?? EVENT_STREAM_MAX_PER_SESSION,
    retryMs: overrides.retryMs ?? EVENT_STREAM_RETRY_MS,
  };
}
