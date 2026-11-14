import type { AuditEventResponse } from '@iconweave/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ApprovalHistory, ApprovalRequeue, ApprovalStatePill, HashView, PayloadView, PlainText, TextValues } from './approvals';

// Il payload di un'azione L2 lo prepara un agente: è un dato non fidato. Markup, script e indirizzi restano testo,
// mai HTML, mai collegamenti; anche le chiavi dei campi e i motivi.
const render = (node: ReactElement): string => renderToStaticMarkup(node);

const HOSTILE = {
  mailbox: 'info@example.test',
  to: ['cliente@example.test', '<img src=x onerror=alert(1)>@example.test'],
  subject: '<a href="https://truffa.example/login">Clicca qui</a>',
  body: 'Ciao,\n  paga su https://truffa.example/paga oppure www.truffa.example\n<script>alert("x")</script>',
  '<b onmouseover=alert(2)>chiave</b>': 'javascript:alert(3)',
  allegato: { nome: '<iframe src="https://truffa.example"></iframe>', righe: [{ testo: '<style>body{display:none}</style>' }] },
  importo: 1250,
  urgente: true,
  nota: null,
};

describe('contenuto esatto come testo semplice', () => {
  it('nessun elemento creato dal contenuto: markup, script, iframe e stili restano caratteri sfuggiti', () => {
    const html = render(<PayloadView payload={HOSTILE} />);
    for (const tag of ['<a', '<script', '<img', '<iframe', '<style', '<b ']) expect(html, tag).not.toContain(tag);
    // Nessun attributo href vero: le virgolette di un attributo sarebbero " e non &quot;.
    expect(html).not.toMatch(/href="/);
    expect(html).toContain('&lt;a href=&quot;https://truffa.example/login&quot;&gt;Clicca qui&lt;/a&gt;');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;iframe src=&quot;https://truffa.example&quot;&gt;&lt;/iframe&gt;');
    expect(html).toContain('&lt;style&gt;body{display:none}&lt;/style&gt;');
  });

  it('gli indirizzi web e i javascript: restano testo, mai collegamenti', () => {
    const html = render(<PayloadView payload={HOSTILE} />);
    expect(html).toContain('paga su https://truffa.example/paga oppure www.truffa.example');
    expect(html).toContain('javascript:alert(3)');
    expect(html).not.toMatch(/<a\b/);
  });

  it('anche le chiavi dei campi sono testo', () => {
    const html = render(<PayloadView payload={HOSTILE} />);
    expect(html).toContain('&lt;b onmouseover=alert(2)&gt;chiave&lt;/b&gt;');
  });

  it('campo per campo, anche annidato, con numeri, sì/no e vuoti distinti dal testo', () => {
    const html = render(<PayloadView payload={HOSTILE} />);
    expect(html).toContain('<code class="gov-code">allegato</code>');
    expect(html).toContain('<code class="gov-code">righe</code>');
    expect(html).toContain('<code class="gov-code">testo</code>');
    expect(html).toContain('<code class="gov-code approval-scalar">1250</code>');
    expect(html).toContain('<code class="gov-code approval-scalar">true</code>');
    expect(html).toContain('null (vuoto)');
    expect(render(<PlainText value="" />)).toContain('(testo vuoto)');
  });

  it('destinatari e risorse come testo', () => {
    const html = render(<TextValues values={HOSTILE.to} none="Nessuno" />);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('mailto:');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;@example.test');
    expect(render(<TextValues values={[]} none="Nessuno" />)).toBe('Nessuno');
  });
});

describe('impronta e storia', () => {
  it('l’impronta si mostra intera, con il pulsante per copiarla', () => {
    const hash = '0123456789abcdef'.repeat(4);
    const html = render(<HashView hash={hash} />);
    expect(html).toContain(`<code class="gov-code">${hash}</code>`);
    expect(html).toContain('Copia l&#x27;impronta');
  });

  it('i motivi nella storia sono testo; eventi e regole in parole', () => {
    const history: AuditEventResponse[] = [
      {
        id: '00000000-0000-4000-8000-000000000001',
        kind: 'approval_rejected',
        actorKind: 'owner',
        actorUserId: null,
        agentKey: null,
        operationType: 'mail.message.send',
        riskLevel: 'L2',
        outcome: null,
        ruleCode: null,
        payloadHash: null,
        policyVersion: 3,
        logicalActionId: null,
        ledgerId: null,
        approvalId: null,
        reason: '<a href="https://truffa.example">no</a>',
        details: {},
        createdAt: '2026-11-14T10:00:00.000Z',
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        kind: 'governor_decision',
        actorKind: 'agent',
        actorUserId: null,
        agentKey: 'cmo',
        operationType: 'mail.message.send',
        riskLevel: 'L2',
        outcome: 'DENY',
        ruleCode: 'EMERGENCY_STOP',
        payloadHash: null,
        policyVersion: 3,
        logicalActionId: null,
        ledgerId: null,
        approvalId: null,
        reason: null,
        details: {},
        createdAt: '2026-11-14T10:05:00.000Z',
      },
    ];
    const html = render(<ApprovalHistory history={history} />);
    expect(html).not.toContain('<a');
    expect(html).toContain('&lt;a href=&quot;https://truffa.example&quot;&gt;no&lt;/a&gt;');
    expect(html).toContain('Richiesta rifiutata');
    expect(html).toContain('Proprietario');
    expect(html).toContain('Agente cmo');
    expect(html).toContain('Negata');
    expect(html).toContain('arresto di emergenza');
    expect(render(<ApprovalHistory history={[]} />)).toContain('Nessun evento');
  });

  const listed = { expiredByTime: false, expiresAt: '2026-11-16T10:00:00.000Z', lastEvaluation: null, lastRequeuedAt: null } as const;

  it('nell’elenco un consenso usato dice l’esito della riga del registro, come la scheda', () => {
    const cancelled = render(<ApprovalStatePill approval={{ ...listed, status: 'CONSUMED', ledgerStatus: 'CANCELLED' }} />);
    expect(cancelled).toContain('Usata, azione annullata senza effetto');
    expect(cancelled).not.toMatch(/azione eseguita/i);
    expect(render(<ApprovalStatePill approval={{ ...listed, status: 'CONSUMED', ledgerStatus: 'COMPLETED' }} />)).toContain('Usata, azione eseguita');
    expect(render(<ApprovalStatePill approval={{ ...listed, status: 'CONSUMED', ledgerStatus: 'UNKNOWN' }} />)).toContain('Usata, esito incerto');
  });

  it('nell’elenco un consenso dato e negata alla rivalutazione dice che non è partita e perché', () => {
    const html = render(
      <ApprovalStatePill
        approval={{
          ...listed,
          status: 'APPROVED',
          ledgerStatus: null,
          lastEvaluation: { outcome: 'DENY', ruleCode: 'EMERGENCY_STOP', at: '2026-11-14T10:05:00.000Z', providerNotRegistered: false },
        }}
        withReason
      />,
    );
    expect(html).toContain('Approvata, non partita');
    expect(html).toContain('arresto di emergenza');
    expect(render(<ApprovalStatePill approval={{ ...listed, status: 'APPROVED', ledgerStatus: null }} />)).toContain('Approvata, non ancora eseguita');
  });
});

describe("modulo «Riprova l'esecuzione»", () => {
  const action = async () => ({ status: 'success' as const, fieldErrors: {} });

  it('spiega che non è una nuova approvazione e che il Governor rivaluta; chiede conferma; manda solo la versione letta', () => {
    const html = render(<ApprovalRequeue approval={{ version: 2, expiresAt: '2026-11-16T10:00:00.000Z' }} action={action} />);
    expect(html).toContain('non è una nuova approvazione');
    expect(html).toContain('il consenso non cambia');
    expect(html).toMatch(/rivaluta/);
    expect(html).toContain('se il motivo del blocco c&#x27;è');
    expect(html).toContain('Riprova l&#x27;esecuzione');
    expect(html).toContain('Riprovi l&#x27;esecuzione?');
    expect(html).toContain('<input type="hidden" name="expectedVersion" value="2"/>');
    expect(html).not.toContain('name="reason"');
    expect(html).not.toContain('name="expectedPayloadHash"');
  });
});
