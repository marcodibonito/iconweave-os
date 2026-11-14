import { describe, expect, it } from 'vitest';
import { approvalRequeueSchema, AUDIT_KINDS } from '../src/index.js';

describe('rilancio dell\'esecuzione di un consenso', () => {
  it('solo la versione letta: niente azienda, autore, stato o scadenza dal corpo', () => {
    expect(approvalRequeueSchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    for (const body of [
      {},
      { expectedVersion: 0 },
      { expectedVersion: 1.5 },
      { expectedVersion: '2' },
      { expectedVersion: 2, organizationId: '00000000-0000-4000-8000-000000000001' },
      { expectedVersion: 2, status: 'APPROVED' },
      { expectedVersion: 2, expiresAt: '2026-11-20T00:00:00.000Z' },
    ]) {
      expect(approvalRequeueSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("il rilancio ha il suo tipo di evento nell'audit", () => {
    expect(AUDIT_KINDS).toContain('approval_requeued');
  });
});
