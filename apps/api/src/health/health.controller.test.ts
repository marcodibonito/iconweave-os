import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('stato del servizio', () => {
  it('il servizio risponde ok con l\'ora indicata', () => {
    const now = new Date('2026-11-13T10:00:00.000Z');
    expect(new HealthService().check(now)).toEqual({
      status: 'ok',
      service: 'api',
      time: '2026-11-13T10:00:00.000Z',
    });
  });

  it('il controller restituisce lo stato del servizio', () => {
    const body = new HealthController(new HealthService()).get();
    expect(body.status).toBe('ok');
    expect(body.service).toBe('api');
  });
});
