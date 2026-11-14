import type { AuditEventResponse } from '@iconweave/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ManualProof, OverduePill, ReconciliationHistory, VerificationPill } from './reconciliation';

// La prova scritta dal proprietario e quella dei fornitori sono dati: markup e indirizzi restano testo, mai HTML né
// collegamenti attivi.
const render = (node: ReactElement): string => renderToStaticMarkup(node);

const HOSTILE = '<a href="https://truffa.example/login">Clicca</a> <script>alert(1)</script> https://calendar.google.com/x www.truffa.example';

const manual = {
  outcome: 'occurred' as const,
  checked: HOSTILE,
  remoteReference: '<img src=x onerror=alert(2)>',
  duplicatePrevention: null,
  decidedBy: '00000000-0000-4000-8000-000000000001',
  decidedAt: '2026-11-14T08:00:00.000Z',
};

const event = (fields: Partial<AuditEventResponse>): AuditEventResponse => ({
  id: crypto.randomUUID(),
  kind: 'reconciliation',
  actorKind: 'system',
  actorUserId: null,
  agentKey: null,
  operationType: 'calendar.event.create',
  riskLevel: 'L1',
  outcome: null,
  ruleCode: null,
  payloadHash: null,
  policyVersion: null,
  logicalActionId: null,
  ledgerId: null,
  approvalId: null,
  reason: null,
  details: {},
  createdAt: '2026-11-14T08:00:00.000Z',
  ...fields,
});

describe('prova della chiusura a mano come testo semplice', () => {
  it('nessun elemento creato dal testo, nessun collegamento', () => {
    const html = render(<ManualProof manual={manual} />);
    for (const tag of ['<a', '<script', '<img']) expect(html, tag).not.toContain(tag);
    expect(html).not.toMatch(/href="/);
    expect(html).toContain('&lt;a href=&quot;https://truffa.example/login&quot;&gt;Clicca&lt;/a&gt;');
    expect(html).toContain('https://calendar.google.com/x www.truffa.example');
    expect(html).toContain('&lt;img src=x onerror=alert(2)&gt;');
    expect(html).toContain('Avvenuto (completata)');
  });

  it('«non avvenuto»: come si evita un secondo effetto, nessun riferimento', () => {
    const html = render(<ManualProof manual={{ ...manual, outcome: 'not_occurred', remoteReference: null, duplicatePrevention: '<b>Nuova azione</b>' }} />);
    expect(html).toContain('&lt;b&gt;Nuova azione&lt;/b&gt;');
    expect(html).not.toContain('<b>');
    expect(html).toContain('Non avvenuto (fallita)');
  });
});

describe('storia dell\'esito incerto', () => {
  it('parole, motivo e prova come testo', () => {
    const html = render(
      <ReconciliationHistory
        history={[
          event({ kind: 'action_result', details: { status: 'UNKNOWN' } }),
          event({ kind: 'reconciliation_requested', actorKind: 'owner', reason: 'Verifica chiesta' }),
          event({ details: { verification: 'inconclusive', evidence: { searched: HOSTILE } }, reason: '<i>motivo</i>' }),
          event({ kind: 'reconciliation_manual', actorKind: 'owner', reason: HOSTILE, details: { outcome: 'occurred', evidence: manual } }),
        ]}
      />,
    );
    for (const tag of ['<a ', '<script', '<img', '<i>']) expect(html, tag).not.toContain(tag);
    expect(html).not.toMatch(/href="/);
    expect(html).toContain('Verifica presso il fornitore: non concluso.');
    expect(html).toContain('Chiusa a mano dal proprietario: avvenuto (completata).');
    expect(html).toContain('&lt;i&gt;motivo&lt;/i&gt;');
  });

  it('senza eventi lo dice', () => {
    expect(render(<ReconciliationHistory history={[]} />)).toContain('mai stata incerta');
  });
});

describe('segnali', () => {
  it('da oltre 24 ore e ultima verifica solo quando ci sono', () => {
    expect(render(<OverduePill reconciliation={{ overdue: true }} />)).toContain('Da oltre 24 ore');
    expect(render(<OverduePill reconciliation={{ overdue: false }} />)).toBe('');
    expect(render(<VerificationPill reconciliation={{ lastVerification: { outcome: 'unsupported', at: null } }} />)).toContain('Non verificabile');
    expect(render(<VerificationPill reconciliation={{ lastVerification: null }} />)).toBe('');
  });
});
