import { type DomainEventResponse, domainEventSchema } from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { activeSession, type Harness, startHarness } from '../testing/crm-harness.js';

// Flusso degli eventi in tempo reale (puntata 63) via HTTP su PostgreSQL reale: 401 senza sessione, solo gli eventi della
// propria azienda, ripresa con Last-Event-ID (intestazione o parametro) e `reset` oltre la ripresa o con un
// identificativo non valido, chiusura dopo «Esci», tetto dei flussi per sessione (429). Gli eventi nascono dai trigger
// del database (arresto di emergenza, `organization_controls`), come in produzione.

let h: Harness;

beforeAll(async () => {
  h = await startHarness({ eventStream: { keepaliveMs: 150, sessionCheckMs: 150, maxPerSession: 2, retryMs: 1000 } });
});

afterAll(async () => {
  await h?.close();
});

interface Frame {
  id?: string;
  event?: string;
  data?: string;
  retry?: string;
  comment?: string;
}

/** Legge un flusso SSE riga per riga (protocollo WHATWG: blocchi separati da una riga vuota). */
async function openStream(options: { session?: string | null; lastEventId?: string; query?: string } = {}) {
  const controller = new AbortController();
  const headers: Record<string, string> = {};
  const session = options.session === undefined ? h.sessionA : options.session;
  if (session !== null) headers.cookie = `iw_session=${session}`;
  if (options.lastEventId !== undefined) headers['last-event-id'] = options.lastEventId;
  const response = await fetch(`${h.baseUrl}/api/v1/events/stream${options.query ?? ''}`, { headers, signal: controller.signal });
  const frames: Frame[] = [];
  let ended = false;
  let buffer = '';
  const pump = (async () => {
    if (!response.body || response.status !== 200) {
      ended = true;
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const frame: Frame = {};
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) frame.comment = line.slice(1).trim();
            else {
              const index = line.indexOf(':');
              const field = index === -1 ? line : line.slice(0, index);
              const value = index === -1 ? '' : line.slice(index + 1).replace(/^ /, '');
              (frame as Record<string, string>)[field] = value;
            }
          }
          frames.push(frame);
        }
      }
    } catch {
      // flusso interrotto dalla prova
    } finally {
      ended = true;
    }
  })();
  const waitFor = async (check: () => boolean, ms = 4000) => {
    const start = Date.now();
    while (!check()) {
      if (Date.now() - start > ms) throw new Error(`attesa scaduta: ${JSON.stringify(frames)}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const domain = () =>
    frames.filter((f) => f.event === 'domain').map((f) => domainEventSchema.parse(JSON.parse(f.data ?? '')) as DomainEventResponse);
  return {
    response,
    frames,
    domain,
    waitFor,
    get ended() {
      return ended;
    },
    close: async () => {
      controller.abort();
      await pump;
    },
  };
}

async function setStop(organizationId: string, userId: string, active: boolean) {
  await h.db.execute(sql`
    insert into organization_controls (organization_id, emergency_stop_active, last_change_reason, changed_by)
    values (${organizationId}, ${active}, 'prova', ${userId})
    on conflict (organization_id) do update
      set emergency_stop_active = excluded.emergency_stop_active, changed_at = now()`);
}

let toggle = false;
const touchA = () => setStop(h.organizationA, h.userA, (toggle = !toggle));
const touchB = () => setStop(h.organizationB, h.userB, (toggle = !toggle));

async function lastIdOf(organizationId: string): Promise<number> {
  const rows = await h.db.execute<{ id: string | null }>(
    sql`select max(id)::text as id from domain_events where organization_id = ${organizationId}`,
  );
  return Number(rows[0]?.id ?? 0);
}

describe('flusso degli eventi', () => {
  it('senza sessione ⇒ 401, nessun flusso', async () => {
    const stream = await openStream({ session: null });
    expect(stream.response.status).toBe(401);
    await stream.close();
    const other = await openStream({ session: 'x'.repeat(43) });
    expect(other.response.status).toBe(401);
    await other.close();
  });

  it('intestazioni, attesa di riconnessione, pronto con l\'identificativo, poi gli eventi della sola azienda', async () => {
    await touchA();
    const before = await lastIdOf(h.organizationA);
    const stream = await openStream();
    try {
      expect(stream.response.status).toBe(200);
      expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
      expect(stream.response.headers.get('cache-control')).toBe('no-cache, no-transform');
      expect(stream.response.headers.get('x-accel-buffering')).toBe('no');
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'ready'));
      expect(stream.frames[0]).toEqual({ retry: '1000' });
      expect(stream.frames.find((f) => f.event === 'ready')?.id).toBe(String(before));

      await touchB();
      await touchA();
      await stream.waitFor(() => stream.domain().length === 1);
      // l'evento dell'altra azienda è nato prima ma non arriva
      await touchA();
      await stream.waitFor(() => stream.domain().length === 2);
      const events = stream.domain();
      expect(events.every((e) => e.topic === 'company' && e.entityType === 'emergency_stop' && e.entityId === null)).toBe(true);
      expect(events[1]!.id).toBeGreaterThan(events[0]!.id);
      expect(stream.frames.filter((f) => f.event === 'domain').map((f) => f.id)).toEqual(events.map((e) => String(e.id)));
      expect(events[0]!.id).toBeGreaterThan(before);
      // nessun campo dell'azienda o di contenuto
      for (const frame of stream.frames.filter((f) => f.event === 'domain')) {
        expect(Object.keys(JSON.parse(frame.data ?? '{}')).sort()).toEqual(['entityId', 'entityType', 'id', 'occurredAt', 'topic']);
      }
    } finally {
      await stream.close();
    }
  });

  it('commento di mantenimento a intervalli', async () => {
    const stream = await openStream();
    try {
      await stream.waitFor(() => stream.frames.some((f) => f.comment === 'keepalive'));
    } finally {
      await stream.close();
    }
  });

  it('ripresa con Last-Event-ID: solo gli eventi persi della propria azienda', async () => {
    const from = await lastIdOf(h.organizationA);
    await touchA();
    await touchB();
    await touchA();
    const stream = await openStream({ lastEventId: String(from) });
    try {
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'ready'));
      const replayed = stream.domain();
      expect(replayed).toHaveLength(2);
      expect(replayed.every((e) => e.id > from)).toBe(true);
      const last = await lastIdOf(h.organizationA);
      expect(stream.frames.find((f) => f.event === 'ready')?.id).toBe(String(last));
    } finally {
      await stream.close();
    }
  });

  it('ripresa anche con ?lastEventId=', async () => {
    const from = await lastIdOf(h.organizationA);
    await touchA();
    const stream = await openStream({ query: `?lastEventId=${from}` });
    try {
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'ready'));
      expect(stream.domain()).toHaveLength(1);
    } finally {
      await stream.close();
    }
  });

  it('identificativo non valido o mai dato ⇒ reset con l\'ultimo identificativo dell\'azienda', async () => {
    for (const lastEventId of ['abc', '0', '999999999']) {
      const stream = await openStream({ lastEventId });
      try {
        await stream.waitFor(() => stream.frames.some((f) => f.event === 'reset'));
        expect(stream.frames.find((f) => f.event === 'reset')?.id).toBe(String(await lastIdOf(h.organizationA)));
        expect(stream.domain()).toEqual([]);
      } finally {
        await stream.close();
      }
    }
  });

  it('più di 500 eventi persi ⇒ reset, nessuna ripresa parziale', async () => {
    const from = await lastIdOf(h.organizationA);
    await h.db.execute(sql`insert into domain_events (organization_id, topic, entity_type)
      select ${h.organizationA}, 'tasks', 'prova' from generate_series(1, 501)`);
    const stream = await openStream({ lastEventId: String(from) });
    try {
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'reset'));
      expect(stream.domain()).toEqual([]);
    } finally {
      await stream.close();
    }
    // 500 esatti si riprendono
    const from2 = await lastIdOf(h.organizationA);
    await h.db.execute(sql`insert into domain_events (organization_id, topic, entity_type)
      select ${h.organizationA}, 'tasks', 'prova' from generate_series(1, 500)`);
    const again = await openStream({ lastEventId: String(from2) });
    try {
      await again.waitFor(() => again.frames.some((f) => f.event === 'ready'));
      expect(again.domain()).toHaveLength(500);
      expect(again.frames.some((f) => f.event === 'reset')).toBe(false);
    } finally {
      await again.close();
    }
  });

  it('i 500 eventi di un\'altra azienda non contano per la ripresa', async () => {
    const from = await lastIdOf(h.organizationA);
    await h.db.execute(sql`insert into domain_events (organization_id, topic, entity_type)
      select ${h.organizationB}, 'tasks', 'prova' from generate_series(1, 600)`);
    await touchA();
    const stream = await openStream({ lastEventId: String(from) });
    try {
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'ready'));
      expect(stream.domain()).toHaveLength(1);
    } finally {
      await stream.close();
    }
  });

  it('tetto dei flussi per sessione ⇒ 429 EVENT_STREAM_LIMIT; chiuso uno, se ne apre un altro', async () => {
    const session = await activeSession(h.db, h.organizationA, h.userA);
    const first = await openStream({ session });
    const second = await openStream({ session });
    try {
      expect(first.response.status).toBe(200);
      expect(second.response.status).toBe(200);
      const third = await openStream({ session });
      expect(third.response.status).toBe(429);
      expect(await third.response.json()).toMatchObject({ statusCode: 429, code: 'EVENT_STREAM_LIMIT' });
      await third.close();
      // un'altra sessione non è toccata
      const otherSession = await openStream();
      expect(otherSession.response.status).toBe(200);
      await otherSession.close();
      await first.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const fourth = await openStream({ session });
      expect(fourth.response.status).toBe(200);
      await fourth.close();
    } finally {
      await first.close();
      await second.close();
    }
  });

  it('«Esci» chiude il flusso al ricontrollo della sessione', async () => {
    const session = await activeSession(h.db, h.organizationA, h.userA);
    const stream = await openStream({ session });
    try {
      expect(stream.response.status).toBe(200);
      await stream.waitFor(() => stream.frames.some((f) => f.event === 'ready'));
      const logout = await h.api('/auth/logout', { method: 'POST', session });
      expect(logout.status).toBe(200);
      await stream.waitFor(() => stream.ended);
      const reopen = await openStream({ session });
      expect(reopen.response.status).toBe(401);
      await reopen.close();
    } finally {
      await stream.close();
    }
  });
});
