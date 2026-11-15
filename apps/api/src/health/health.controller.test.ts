import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

const up = { ping: () => Promise.resolve() };
const down = { ping: () => Promise.reject(Object.assign(new Error('rifiutata'), { code: 'ECONNREFUSED' })) };

function availability() {
  const calls: string[] = [];
  return { calls, reachable: () => void calls.push('reachable') };
}

describe('stato del servizio', () => {
  it('database raggiungibile ⇒ ok con l\'ora indicata e database up', async () => {
    const now = new Date('2026-11-13T10:00:00.000Z');
    const seen = availability();
    expect(await new HealthService(up, seen).check(now)).toEqual({
      status: 'ok',
      service: 'api',
      time: '2026-11-13T10:00:00.000Z',
      database: 'up',
    });
    expect(seen.calls).toEqual(['reachable']);
  });

  it('database non raggiungibile ⇒ l\'API resta ok, il database è down, nessuna ripresa', async () => {
    const seen = availability();
    const body = await new HealthService(down, seen).check();
    expect(body).toMatchObject({ status: 'ok', service: 'api', database: 'down' });
    expect(seen.calls).toEqual([]);
  });

  it('il controller restituisce lo stato del servizio', async () => {
    const body = await new HealthController(new HealthService(up, availability())).get();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('api');
    expect(body.database).toBe('up');
  });
});
