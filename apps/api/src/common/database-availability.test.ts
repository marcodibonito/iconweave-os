import { describe, expect, it } from 'vitest';
import { DATABASE_LOG_INTERVAL_MS, DatabaseAvailability } from './database-availability.js';

// Registro del database non raggiungibile: una riga al primo errore, poi al massimo una ogni 30 s con il conteggio,
// una riga quando torna. Si sostituiscono solo l'orologio e il registro.

function setup() {
  let now = Date.parse('2026-11-15T08:00:00.000Z');
  const lines: Array<{ level: 'warn' | 'log'; message: string }> = [];
  const availability = new DatabaseAvailability(
    { warn: (message) => void lines.push({ level: 'warn', message }), log: (message) => void lines.push({ level: 'log', message }) },
    { now: () => new Date(now) },
  );
  return { availability, lines, advance: (ms: number) => void (now += ms) };
}

describe('righe del registro con il database non raggiungibile', () => {
  it('prima richiesta respinta ⇒ una riga con causa e indirizzo', () => {
    const { availability, lines } = setup();
    availability.rejected('ECONNREFUSED', 'POST /api/v1/auth/login');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'warn' });
    expect(lines[0]?.message).toContain('ECONNREFUSED');
    expect(lines[0]?.message).toContain('POST /api/v1/auth/login');
    expect(availability.unavailable).toBe(true);
  });

  it('dieci richieste in fila ⇒ una riga sola; dopo 30 s una riga con il conteggio', () => {
    const { availability, lines, advance } = setup();
    for (let i = 0; i < 10; i++) {
      availability.rejected('ECONNREFUSED', 'GET /api/v1/me');
      advance(1000);
    }
    expect(lines).toHaveLength(1);
    advance(DATABASE_LOG_INTERVAL_MS - 10_000);
    availability.rejected('ECONNREFUSED', 'GET /api/v1/clients');
    expect(lines).toHaveLength(2);
    expect(lines[1]?.message).toMatch(/da 30 s/);
    expect(lines[1]?.message).toMatch(/10 richieste respinte con 503 negli ultimi 30 s; ultima GET \/api\/v1\/clients/);
    availability.rejected('ECONNREFUSED', 'GET /api/v1/me');
    expect(lines).toHaveLength(2);
  });

  it('ritorno del database ⇒ una riga di ripresa con la durata, poi silenzio', () => {
    const { availability, lines, advance } = setup();
    availability.rejected('CONNECTION_CLOSED', 'GET /api/v1/me');
    availability.rejected('CONNECTION_CLOSED', 'GET /api/v1/me');
    advance(42_000);
    availability.reachable();
    expect(lines).toHaveLength(2);
    expect(lines[1]).toEqual({ level: 'log', message: 'Database di nuovo raggiungibile dopo 42 s: 2 richieste respinte con 503 in tutto.' });
    availability.reachable();
    expect(lines).toHaveLength(2);
    expect(availability.unavailable).toBe(false);
    // una nuova caduta riparte con la prima riga
    availability.rejected('ECONNREFUSED', 'GET /api/v1/me');
    expect(lines).toHaveLength(3);
    advance(5000);
    availability.reachable();
    expect(lines[3]?.message).toBe('Database di nuovo raggiungibile dopo 5 s: 1 richiesta respinta con 503 in tutto.');
  });

  it('conferma della ripresa con una lettura: riuscita ⇒ riga; fallita ⇒ nulla; una lettura alla volta', async () => {
    const { availability, lines } = setup();
    let probes = 0;
    await availability.confirm(() => (probes++, Promise.resolve()));
    expect(probes).toBe(0); // raggiungibile: nessuna lettura
    availability.rejected('ECONNREFUSED', 'GET /api/v1/me');
    await availability.confirm(() => (probes++, Promise.reject(new Error('ancora giù'))));
    expect(lines).toHaveLength(1);
    const both = [availability.confirm(() => (probes++, Promise.resolve())), availability.confirm(() => (probes++, Promise.resolve()))];
    await Promise.all(both);
    expect(probes).toBe(2);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.level).toBe('log');
  });
});
