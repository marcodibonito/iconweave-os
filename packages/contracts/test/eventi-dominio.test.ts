import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DOMAIN_EVENT_TOPICS,
  domainEventSchema,
  EVENT_STREAM_KEEPALIVE_MS,
  EVENT_STREAM_MAX_PER_SESSION,
  EVENT_STREAM_REPLAY_MAX,
  EVENT_STREAM_SESSION_CHECK_MS,
  isDomainEventTopic,
  parseLastEventId,
} from '../src/index.js';

describe('eventi di dominio', () => {
  it("gli argomenti sono quelli del CHECK più recente (migrazione 0064, che aggiunge 'retention')", () => {
    const sql = readFileSync(new URL('../../database/drizzle/0064_conservazione.sql', import.meta.url), 'utf8');
    const check = /domain_events_topic_ck check \(topic in \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    const topics = [...(check?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(topics).toEqual([...DOMAIN_EVENT_TOPICS]);
  });

  it('i trigger usano solo argomenti ammessi', () => {
    const sql = ['0061_eventi_dominio.sql', '0062_backup.sql', '0064_conservazione.sql']
      .map((name) => readFileSync(new URL(`../../database/drizzle/${name}`, import.meta.url), 'utf8'))
      .join('\n');
    const used = [...sql.matchAll(/domain_event_emit\('([a-z_]+)', '([a-z_]+)'\)/g)];
    expect(used.length).toBeGreaterThan(10);
    for (const [, topic] of used) expect(isDomainEventTopic(topic)).toBe(true);
  });

  it('costanti del flusso', () => {
    expect(EVENT_STREAM_REPLAY_MAX).toBe(500);
    expect(EVENT_STREAM_KEEPALIVE_MS).toBe(25_000);
    expect(EVENT_STREAM_MAX_PER_SESSION).toBe(6);
    expect(EVENT_STREAM_SESSION_CHECK_MS).toBe(60_000);
  });

  it('lo schema dell\'evento non ammette campi in più', () => {
    const event = {
      id: 3,
      topic: 'approvals',
      entityType: 'approval',
      entityId: '00000000-0000-4000-8000-000000000000',
      occurredAt: '2026-11-30T10:00:00.000Z',
    };
    expect(domainEventSchema.safeParse(event).success).toBe(true);
    expect(domainEventSchema.safeParse({ ...event, entityId: null }).success).toBe(true);
    expect(domainEventSchema.safeParse({ ...event, title: 'x' }).success).toBe(false);
    expect(domainEventSchema.safeParse({ ...event, topic: 'invoices' }).success).toBe(false);
    expect(domainEventSchema.safeParse({ ...event, entityType: 'Approval' }).success).toBe(false);
  });

  it('identificativo da cui riprendere', () => {
    expect(parseLastEventId(undefined)).toBeNull();
    expect(parseLastEventId(null)).toBeNull();
    expect(parseLastEventId('  ')).toBeNull();
    expect(parseLastEventId('42')).toBe(42);
    expect(parseLastEventId(' 7 ')).toBe(7);
    expect(parseLastEventId('0')).toBe('invalid');
    expect(parseLastEventId('007')).toBe('invalid');
    expect(parseLastEventId('-1')).toBe('invalid');
    expect(parseLastEventId('1e3')).toBe('invalid');
    expect(parseLastEventId('abc')).toBe('invalid');
    expect(parseLastEventId('12345678901234567')).toBe('invalid');
    expect(parseLastEventId('9999999999999999')).toBe('invalid');
    expect(parseLastEventId('999999999999999')).toBe(999999999999999);
  });
});
