import type { NotificationConnectionResponse, NotificationResponse } from '@iconweave/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectionFacts, ConnectionSteps, NoticesTable, TelegramLimits, TestPanel } from './notifications';

const NOW = new Date('2026-11-16T22:00:00.000Z');

const connection = (fields: Partial<NotificationConnectionResponse> = {}): NotificationConnectionResponse => ({
  resource: 'telegram:proprietario',
  agentKey: 'notifier',
  configured: 'yes',
  linkConfigured: true,
  declaredAt: '2026-11-16T08:00:00.000Z',
  activeSince: '2026-11-16T08:00:00.000Z',
  permission: { operationType: 'telegram.notification.send', allowed: true, ruleCode: 'ALLOWED', reason: 'ok' },
  reconfigureRequired: false,
  reconfigureCode: null,
  reconfigureAt: null,
  lastSentAt: '2026-11-16T09:00:00.000Z',
  emergencyStopActive: false,
  ...fields,
});

const notice = (fields: Partial<NotificationResponse> = {}): NotificationResponse => ({
  id: '0b9f3a52-6c1d-4e2f-9a7b-1c2d3e4f5a6b',
  kind: 'approval_pending',
  group: 'approvals',
  status: 'pending',
  delivery: 'due',
  linkPath: '/approvazioni',
  maturedAt: '2026-11-16T21:30:00.000Z',
  dueAt: '2026-11-17T06:00:00.000Z',
  finishedAt: null,
  attempts: 0,
  blockedCode: null,
  lastErrorCode: null,
  requestedBy: null,
  digest: null,
  budget: null,
  report: null,
  message: null,
  ...fields,
});

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

describe('pagina delle notifiche', () => {
  it('dice che cosa Telegram non fa', () => {
    const html = renderToStaticMarkup(<TelegramLimits />);
    expect(html).toContain('non si approva e non si comanda');
    expect(html).toContain('Il bot non legge');
  });

  it('non configurato: i passi con BotFather, pnpm telegram:setup e il riavvio del worker', () => {
    const html = renderToStaticMarkup(<ConnectionSteps connection={connection({ configured: 'no', linkConfigured: false })} />);
    expect(html).toContain('BotFather');
    expect(html).toContain('pnpm telegram:setup');
    expect(html).toContain('Riavvia il worker');
    expect(html).toContain('PUBLIC_WEB_URL');
    expect(html).toContain('solo da questo computer');
  });

  it('permesso mancante: operazione, livello e risorsa da concedere, con il rimando agli agenti', () => {
    const denied = { operationType: 'telegram.notification.send', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'x' };
    const html = renderToStaticMarkup(<ConnectionSteps connection={connection({ permission: denied })} />);
    expect(html).toContain('telegram.notification.send');
    expect(html).toContain('livello L0');
    expect(html).toContain('telegram:proprietario');
    expect(hrefs(html)).toContain('/impostazioni/agenti');
  });

  it('da riconfigurare: il passo in evidenza, lo sblocco del bot se bloccato', () => {
    const html = renderToStaticMarkup(<ConnectionSteps connection={connection({ reconfigureRequired: true, reconfigureCode: 'BOT_BLOCKED' })} />);
    expect(html).toContain('ntf-step-alert');
    expect(html).toContain('sbloccalo');
    expect(html).toContain('pnpm telegram:setup');
  });

  it('arresto di emergenza: le notifiche partono comunque', () => {
    const html = renderToStaticMarkup(<ConnectionFacts connection={connection({ emergencyStopActive: true })} />);
    expect(html).toContain('Arresto di emergenza attivo');
    expect(html).toContain('partono comunque');
  });

  it('prova spenta con il motivo, accesa quando può funzionare', () => {
    const denied = { operationType: 'telegram.notification.send', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'x' };
    const off = renderToStaticMarkup(<TestPanel connection={connection({ permission: denied })} latestTest={null} now={NOW} />);
    expect(off).toMatch(/<button[^>]*disabled/);
    expect(off).toContain('non ha il permesso');
    const on = renderToStaticMarkup(<TestPanel connection={connection()} latestTest={null} now={NOW} />);
    expect(on).toContain('type="submit"');
    const waiting = renderToStaticMarkup(<TestPanel connection={connection()} latestTest={notice({ kind: 'test', group: null })} now={NOW} />);
    expect(waiting).toContain('aspetta il suo esito');
    expect(waiting).toContain('si aggiorna da sola');
  });

  it('elenco: rimando alla pagina dell’avviso e, per un esito incerto, alla riga del registro', () => {
    const uncertain = notice({
      id: '11111111-2222-4333-8444-000000000001',
      status: 'uncertain',
      delivery: 'uncertain',
      kind: 'action_uncertain',
      linkPath: '/impostazioni/registro',
      message: { id: 'm', status: 'uncertain', ledgerId: '11111111-2222-4333-8444-555555555555', errorCode: null, ruleCode: null, noticeCount: 2, createdAt: '2026-11-16T21:31:00.000Z', finishedAt: null },
    });
    const digest = notice({
      id: '11111111-2222-4333-8444-000000000002',
      kind: 'digest',
      group: 'digest',
      status: 'sent',
      delivery: 'sent',
      linkPath: '/scadenze',
      digest: { dueToday: 1, overdue: 2, approvalsPending: 0, uncertainActions: 1, signals: null, connections: null },
    });
    const html = renderToStaticMarkup(<NoticesTable rows={[uncertain, digest]} now={NOW} caption="Avvisi" />);
    expect(hrefs(html)).toEqual(['/impostazioni/registro', '/impostazioni/registro/11111111-2222-4333-8444-555555555555', '/scadenze']);
    expect(html).toContain('non verrà reinviato');
    expect(html).toContain('In un messaggio con 2 avvisi');
    expect(html).toContain('non calcolati');
    expect(html).toContain('gov-row-overdue');
  });
});
