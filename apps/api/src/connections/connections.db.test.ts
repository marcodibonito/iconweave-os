import { type ConnectionsResponse, connectionsResponseSchema } from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Collegamenti da rinnovare via HTTP (puntata 97), su PostgreSQL reale: sessione richiesta, azienda dalla sessione, forma
// chiusa, nessun messaggio né identificativo, nessuna scrittura.

let h: Harness;
let api: Api;

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
});
afterAll(async () => {
  await h?.close();
});

const read = async (session?: string) => {
  const reply = await api<ConnectionsResponse>('/connections', session ? { session } : {});
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return connectionsResponseSchema.parse(reply.body);
};
async function calendarRun(code: string | null): Promise<string> {
  const [row] = await h.db.execute<{ id: string }>(sql`insert into calendar_sync_runs (organization_id, trigger) values (${h.organizationA}, 'schedule') returning id`);
  const id = row?.id as string;
  await h.db.execute(sql`update calendar_sync_runs set status = 'running', started_at = now() where id = ${id}`);
  await h.db.execute(
    code === null
      ? sql`update calendar_sync_runs set status = 'completed', finished_at = now(), deadlines_examined = 2 where id = ${id}`
      : sql`update calendar_sync_runs set status = 'failed', finished_at = now(), outcome_code = ${code}, message = 'Messaggio riservato' where id = ${id}`,
  );
  await new Promise((resolve) => setTimeout(resolve, 5));
  return id;
}

describe('GET /connections', () => {
  it('senza sessione ⇒ 401', async () => {
    expect((await api('/connections', { session: null })).status).toBe(401);
  });

  it('non noto, da rinnovare, tornato; solo della propria azienda, senza messaggi', async () => {
    const empty = await read();
    expect(empty.toRenew).toBe(0);
    expect(empty.connections.map((row) => [row.connection, row.state])).toEqual([
      ['calendar', 'unknown'], ['mail', 'unknown'], ['fatture_in_cloud', 'unknown'], ['mail_send', 'unknown'], ['fic_write', 'unknown'],
    ]);
    await calendarRun(null);
    const first = await calendarRun('UNAUTHORIZED');
    await calendarRun('NETWORK');
    await calendarRun('FORBIDDEN');
    const broken = await read();
    expect(broken.toRenew).toBe(1);
    const [calendar] = broken.connections;
    expect(calendar).toMatchObject({ state: 'to_renew', attempts: 2, lastCode: 'FORBIDDEN' });
    expect(Date.parse(calendar?.lastWorkedAt as string)).toBeLessThanOrEqual(Date.parse(calendar?.since as string));
    expect(Date.parse(calendar?.since as string)).toBeLessThan(Date.parse(calendar?.lastRefusedAt as string));
    const text = JSON.stringify(broken);
    for (const secret of ['Messaggio riservato', first]) expect(text).not.toContain(secret);
    expect((await read(h.sessionB)).toRenew).toBe(0);
    await calendarRun(null);
    expect((await read()).connections[0]).toMatchObject({ state: 'working', since: null, lastRefusedAt: null, attempts: 0, lastCode: null });
  });
});

describe('età dei dati letti', () => {
  /** Una lettura riuscita finita a quell'istante, per l'azienda B (che nelle prove sopra non ha esecuzioni). */
  async function mailRead(purpose: 'leads' | 'f24', finishedAt: Date, status: 'completed' | 'failed' = 'completed'): Promise<void> {
    const at = sql`${finishedAt.toISOString()}::timestamptz`;
    const [row] = await h.db.execute<{ id: string }>(sql`insert into mail_runs (organization_id, purpose, trigger, requested_at)
      values (${h.organizationB}, ${purpose}, 'schedule', ${at}) returning id`);
    await h.db.execute(sql`update mail_runs set status = 'running', started_at = ${at}, window_from = ${at} - interval '1 day', window_to = ${at}, scan_before = ${at}
      where id = ${row?.id}`);
    await h.db.execute(
      status === 'completed'
        ? sql`update mail_runs set status = 'completed', finished_at = ${at} where id = ${row?.id}`
        : sql`update mail_runs set status = 'failed', outcome_code = 'NETWORK', message = 'Messaggio riservato', finished_at = ${at} where id = ${row?.id}`,
    );
  }

  it('mai letta, recente, vecchia oltre 48 ore; una lettura non riuscita non conta; l’altra azienda non vede nulla', async () => {
    const before = await read(h.sessionB);
    expect(before.reads.map((row) => [row.read, row.state])).toEqual([['fatture_in_cloud', 'never'], ['mail_leads', 'never'], ['mail_f24', 'never'], ['calendar', 'never']]);
    const now = Date.parse(before.now);
    const old = new Date(now - 49 * 3_600_000);
    await mailRead('leads', old);
    await mailRead('f24', new Date(now - 47 * 3_600_000));
    await mailRead('leads', new Date(now - 60_000), 'failed');
    const after = await read(h.sessionB);
    expect(after.reads[1]).toEqual({ read: 'mail_leads', state: 'stale', lastSucceededAt: old.toISOString(), days: expect.any(Number) });
    expect(after.reads[1]?.days).toBeGreaterThanOrEqual(2);
    expect(after.reads[2]).toMatchObject({ state: 'fresh' });
    expect(after.reads[0]).toEqual({ read: 'fatture_in_cloud', state: 'never', lastSucceededAt: null, days: null });
    expect(JSON.stringify(after)).not.toContain('riservato');
    const other = await read();
    expect(other.reads.slice(0, 3).every((row) => row.state === 'never')).toBe(true);
    expect(other.reads[3]).toMatchObject({ read: 'calendar', state: 'fresh' });
  });
});
