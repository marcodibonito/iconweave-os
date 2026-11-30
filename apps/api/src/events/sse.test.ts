import { describe, expect, it } from 'vitest';
import { SSE_KEEPALIVE, sseDomainEvent, sseReady, sseReset, sseRetry, toDomainEventResponse } from './sse.js';

const row = {
  id: 42,
  organizationId: '11111111-1111-4111-8111-111111111111',
  topic: 'approvals' as const,
  entityType: 'approval',
  entityId: '22222222-2222-4222-8222-222222222222',
  occurredAt: '2026-11-30T10:00:00.000Z',
};

describe('righe del protocollo SSE', () => {
  it('evento di dominio con id, nome e JSON su una riga, senza l\'azienda', () => {
    const text = sseDomainEvent(row);
    expect(text).toBe(
      'id: 42\nevent: domain\ndata: {"id":42,"topic":"approvals","entityType":"approval","entityId":"22222222-2222-4222-8222-222222222222","occurredAt":"2026-11-30T10:00:00.000Z"}\n\n',
    );
    expect(text).not.toContain(row.organizationId);
    expect(toDomainEventResponse(row)).not.toHaveProperty('organizationId');
  });

  it('pronto e reset portano l\'identificativo; con 0 lo azzerano', () => {
    expect(sseReady(7)).toBe('id: 7\nevent: ready\ndata: {}\n\n');
    expect(sseReady(0)).toBe('id:\nevent: ready\ndata: {}\n\n');
    expect(sseReset(9)).toBe('id: 9\nevent: reset\ndata: {}\n\n');
    expect(sseReset(0)).toBe('id:\nevent: reset\ndata: {}\n\n');
  });

  it('attesa di riconnessione e mantenimento', () => {
    expect(sseRetry(5000)).toBe('retry: 5000\n\n');
    expect(sseRetry(-3)).toBe('retry: 0\n\n');
    expect(SSE_KEEPALIVE).toBe(': keepalive\n\n');
  });
});
