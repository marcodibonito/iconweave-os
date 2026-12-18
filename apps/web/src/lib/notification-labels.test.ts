import {
  NOTIFICATION_DELIVERY_STATES,
  NOTIFICATION_GROUP_VALUES,
  NOTIFICATION_KIND_VALUES,
  NOTIFICATION_STATUSES,
  type NotificationConnectionResponse,
  type NotificationResponse,
  type NotificationSummaryResponse,
} from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
// Solo nella prova: le pagine a cui portano i messaggi, dal registro vero delle regole.
import { DIGEST_SIGNALS_LINK_PATH, NOTIFICATION_LINK_PATH } from '../../../../packages/core/src/notification-rules.js';
import {
  changesSoon,
  connectionHeadline,
  connectionSteps,
  digestLines,
  groupingText,
  kindLabel,
  ledgerTarget,
  linkTarget,
  NOTIFICATION_GROUP,
  NOTIFICATION_KIND,
  NOTIFICATION_STATUS_FILTER,
  noticeState,
  notificationWatch,
  testAvailability,
} from './notification-labels';

const NOW = new Date('2026-11-16T22:00:00.000Z'); // 23:00 a Roma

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

const message = (fields: Partial<NonNullable<NotificationResponse['message']>> = {}): NonNullable<NotificationResponse['message']> => ({
  id: '7d4e2c10-1a2b-4c3d-8e9f-0a1b2c3d4e5f',
  status: 'sent',
  ledgerId: '11111111-2222-4333-8444-555555555555',
  errorCode: null,
  ruleCode: null,
  noticeCount: 1,
  createdAt: '2026-11-16T21:31:00.000Z',
  finishedAt: '2026-11-16T21:31:02.000Z',
  ...fields,
});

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
  lastSentAt: null,
  emergencyStopActive: false,
  ...fields,
});

describe('tipi, gruppi e filtri', () => {
  it('ogni tipo, gruppo e stato ha la sua parola', () => {
    for (const kind of NOTIFICATION_KIND_VALUES) expect(NOTIFICATION_KIND[kind], kind).toBeTruthy();
    for (const group of NOTIFICATION_GROUP_VALUES) expect(NOTIFICATION_GROUP[group].text, group).toBeTruthy();
    for (const status of NOTIFICATION_STATUSES) expect(NOTIFICATION_STATUS_FILTER[status], status).toBeTruthy();
    expect(kindLabel('sconosciuto')).toBe('sconosciuto');
  });

  it('i campi dei gruppi sono quelli del modulo delle preferenze', () => {
    expect(NOTIFICATION_GROUP_VALUES.map((group) => NOTIFICATION_GROUP[group].field)).toEqual([
      'approvalsEnabled',
      'uncertainEnabled',
      'failuresEnabled',
      'digestEnabled',
      'modelBudgetEnabled',
      'agentReportsEnabled',
      'modelOverridesEnabled',
      'backupsEnabled',
      'agentTasksEnabled',
    ]);
  });

  it('forzature in scadenza: tipo in parole e gruppo con la finestra del rinnovo, mai il motivo né il modello', () => {
    expect(kindLabel('model_override_expiring')).toBe('Forzatura dei modelli in scadenza');
    expect(NOTIFICATION_GROUP.model_overrides.text).toContain('ultimi 7 giorni');
    expect(NOTIFICATION_GROUP.model_overrides.text).toContain('Mai il motivo');
    expect(NOTIFICATION_GROUP.model_overrides.text).toContain('silenzio notturno');
  });

  it('T12 · backup da guardare: tipo in parole e gruppo, mai file, chiavi o errori', () => {
    expect(kindLabel('backup_failed')).toBe('Backup da guardare');
    expect(NOTIFICATION_GROUP.backups.field).toBe('backupsEnabled');
    expect(NOTIFICATION_GROUP.backups.text).toContain('Mai nomi di file');
    expect(NOTIFICATION_GROUP.backups.text).toContain('silenzio notturno');
  });

  it('compiti degli agenti: quattro tipi in parole e gruppo, mai titolo, agente o testo', () => {
    expect(kindLabel('task_proposal_pending')).toBe('Compito proposto da decidere');
    expect(kindLabel('task_closure_pending')).toBe('Chiusura di un compito da decidere');
    expect(kindLabel('task_questions_open')).toBe('Domande di un agente senza risposta');
    expect(kindLabel('agent_report_skipped')).toBe('Rapporto pianificato che non parte');
    expect(NOTIFICATION_GROUP.agent_reports.text).toContain('per un motivo che puoi togliere solo tu');
    expect(kindLabel('task_heartbeat_stopped')).toBe('Battito di un compito fermo');
    expect(NOTIFICATION_GROUP.agent_tasks).toMatchObject({ field: 'agentTasksEnabled', label: 'Compiti degli agenti' });
    for (const part of ['mai il titolo', 'un’ora', 'Se decidi o rispondi prima, non parte', 'silenzio notturno']) expect(NOTIFICATION_GROUP.agent_tasks.text).toContain(part);
  });

  it('collegamenti: due tipi in parole, un avviso per serie di rifiuti e uno al ritorno', () => {
    expect(kindLabel('connection_refused')).toBe('Collegamento da rinnovare');
    expect(kindLabel('connection_restored')).toBe('Collegamento tornato a funzionare');
    expect(NOTIFICATION_GROUP.failures.text).toContain('non uno per tentativo');
    expect(linkTarget('/impostazioni#collegamenti')).toEqual({ href: '/impostazioni#collegamenti', label: 'Impostazioni · Collegamenti' });
    expect(linkTarget('/impostazioni#altro')).toBeNull();
  });

  it("l'arresto di emergenza non dipende dall'interruttore degli errori: lo dice", () => {
    expect(NOTIFICATION_GROUP.failures.text).toContain('arriva sempre');
  });
});

describe('stato di un avviso, da status e delivery', () => {
  it('ogni situazione di consegna di un avviso in attesa ha una frase propria', () => {
    const labels = new Set<string>();
    for (const delivery of NOTIFICATION_DELIVERY_STATES) {
      const state = noticeState(notice({ delivery }), NOW);
      expect(state.label, delivery).toBeTruthy();
      labels.add(state.label);
    }
    // le sette situazioni di `pending` sono tutte distinte
    const pending = ['not_configured', 'reconfigure', 'permission_missing', 'quiet_hours', 'waiting_retry', 'scheduled', 'due'] as const;
    expect(new Set(pending.map((delivery) => noticeState(notice({ delivery }), NOW).label)).size).toBe(pending.length);
  });

  it('silenzio notturno con l’ora di fine; senza ora se la fine è già passata', () => {
    const quiet = noticeState(notice({ delivery: 'quiet_hours' }), NOW);
    expect(quiet.label).toBe('In silenzio fino a 17 nov 2026, 07:00');
    expect(quiet.tone).toBe('medium');
    expect(noticeState(notice({ delivery: 'quiet_hours', dueAt: '2026-11-16T20:00:00.000Z' }), NOW).label).toBe('In silenzio notturno');
  });

  it('permesso mancante: la regola del Governor in parole, con il codice', () => {
    const state = noticeState(notice({ delivery: 'permission_missing', blockedCode: 'CAPABILITY_MISSING' }), NOW);
    expect(state.label).toBe('Fermo: permesso mancante');
    expect(state.tone).toBe('danger');
    expect(state.detail).toContain('non ha il permesso');
    expect(state.detail).toContain('CAPABILITY_MISSING');
  });

  it('in attesa di riprovare dopo un limite: tentativi e ultimo errore', () => {
    const state = noticeState(notice({ delivery: 'waiting_retry', attempts: 1, lastErrorCode: 'RATE_LIMITED', dueAt: '2026-11-16T22:05:00.000Z' }), NOW);
    expect(state.label).toBe('In attesa di riprovare dalle 16 nov 2026, 23:05');
    expect(state.detail).toBe('1 tentativo non riuscito: Telegram ha chiesto di rallentare (limite di invio): il messaggio non è partito. (RATE_LIMITED)');
  });

  it('inviato con l’ora; incerto con il rimando al registro; non inviato con il motivo', () => {
    expect(noticeState(notice({ status: 'sent', delivery: 'sent', finishedAt: '2026-11-16T21:31:02.000Z' }), NOW).label).toBe('Inviato il 16 nov 2026, 22:31');
    const uncertain = noticeState(notice({ status: 'uncertain', delivery: 'uncertain' }), NOW);
    expect(uncertain.tone).toBe('danger');
    expect(uncertain.detail).toContain('Non verrà reinviato');
    const failed = noticeState(notice({ status: 'failed', delivery: 'failed', lastErrorCode: 'BOT_BLOCKED' }), NOW);
    expect(failed.label).toBe('Non inviato');
    expect(failed.detail).toContain('bloccato');
    expect(failed.detail).toContain('(BOT_BLOCKED)');
    // senza codice sull'avviso, quello del messaggio (per esempio la chiusura a mano come non avvenuto)
    const manual = noticeState(notice({ status: 'failed', delivery: 'failed', lastErrorCode: 'MANUAL_RECONCILIATION' }), NOW);
    expect(manual.detail).toContain('Chiuso a mano');
    const unknown = noticeState(notice({ status: 'failed', delivery: 'failed', message: message({ status: 'failed', errorCode: 'NUOVO_CODICE' }) }), NOW);
    expect(unknown.detail).toContain('NUOVO_CODICE');
  });

  it('non più necessario e saltato non sono errori', () => {
    expect(noticeState(notice({ status: 'obsolete', delivery: 'obsolete' }), NOW)).toMatchObject({ label: 'Non più necessario', tone: 'neutral' });
    expect(noticeState(notice({ status: 'skipped', delivery: 'skipped' }), NOW)).toMatchObject({ label: 'Saltato', tone: 'neutral' });
  });

  it('cambia da solo entro poco solo se è in partenza o in invio', () => {
    expect(changesSoon(notice({ delivery: 'due' }))).toBe(true);
    expect(changesSoon(notice({ status: 'sending', delivery: 'sending' }))).toBe(true);
    for (const delivery of ['quiet_hours', 'permission_missing', 'reconfigure', 'not_configured', 'scheduled', 'waiting_retry'] as const) {
      expect(changesSoon(notice({ delivery })), delivery).toBe(false);
    }
    expect(changesSoon(notice({ status: 'sent', delivery: 'sent' }))).toBe(false);
  });
});

describe('messaggio, riepilogo e rimandi', () => {
  it('quanti avvisi nello stesso messaggio', () => {
    expect(groupingText(notice())).toBeNull();
    expect(groupingText(notice({ message: message() }))).toBe('Da solo nel messaggio');
    expect(groupingText(notice({ message: message({ noticeCount: 3 }) }))).toBe('In un messaggio con 3 avvisi');
  });

  it('riepilogo: i conteggi, e i segnali «non calcolati» se mancano', () => {
    const lines = digestLines({ dueToday: 2, overdue: 1, approvalsPending: 0, uncertainActions: 3, signals: null, connections: null });
    expect(lines).toContain('Scadenze di oggi: 2');
    expect(lines).toContain('Segnali del cruscotto: non calcolati (riga non inviata)');
    expect(digestLines({ dueToday: 0, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: 4, connections: 0 })).toContain('Segnali del cruscotto: 4');
    // collegamenti da rinnovare: la riga c'è solo se ce ne sono, come nel messaggio
    expect(lines.join()).not.toContain('Collegamenti');
    expect(digestLines({ dueToday: 0, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: 4, connections: 2 })).toContain('Collegamenti da rinnovare: 2');
  });

  it('ogni pagina a cui portano i messaggi ha un nome; niente indirizzi esterni', () => {
    for (const path of [...Object.values(NOTIFICATION_LINK_PATH), DIGEST_SIGNALS_LINK_PATH]) {
      const target = linkTarget(path);
      expect(target?.href, path).toBe(path);
      expect(target?.label, path).not.toBe(path);
    }
    expect(linkTarget('https://truffa.example')).toBeNull();
    expect(linkTarget('//truffa.example')).toBeNull();
    expect(linkTarget('/x?y=1')).toBeNull();
    // Un filtro passa solo se l'indirizzo intero è una delle costanti.
    expect(linkTarget('/compiti?chiusura=true')).toEqual({ href: '/compiti?chiusura=true', label: 'Compiti · Chiusure da decidere' });
    for (const bad of ['/compiti?domande=false', '/compiti?domande=true&x=1', '/compiti?titolo=Rossi', 'constructor', '__proto__']) expect(linkTarget(bad), bad).toBeNull();
  });

  it('riga del registro solo per un esito incerto con la riga', () => {
    expect(ledgerTarget(notice({ status: 'uncertain', message: message({ status: 'uncertain' }) }))).toBe('/impostazioni/registro/11111111-2222-4333-8444-555555555555');
    expect(ledgerTarget(notice({ status: 'uncertain', message: message({ ledgerId: null }) }))).toBeNull();
    expect(ledgerTarget(notice({ status: 'sent', message: message() }))).toBeNull();
  });
});

describe('passi del collegamento', () => {
  it('non ancora noto: il worker non ha dichiarato nulla', () => {
    const steps = connectionSteps(connection({ configured: 'unknown', linkConfigured: null, declaredAt: null, activeSince: null }));
    expect(steps.map((step) => [step.key, step.state])).toEqual([
      ['bot', 'unknown'],
      ['permission', 'done'],
      ['link', 'unknown'],
      ['reconfigure', 'unknown'],
    ]);
    expect(steps[0]?.text).toContain('riavvialo');
    expect(connectionHeadline(connection({ configured: 'unknown' })).label).toBe('Non ancora noto');
  });

  it('non configurato e permesso mancante', () => {
    const steps = connectionSteps(
      connection({ configured: 'no', permission: { operationType: 'telegram.notification.send', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'x' } }),
    );
    expect(steps.find((step) => step.key === 'bot')?.state).toBe('missing');
    const permission = steps.find((step) => step.key === 'permission');
    expect(permission?.state).toBe('missing');
    expect(permission?.text).toContain('CAPABILITY_MISSING');
    expect(connectionHeadline(connection({ configured: 'no' })).label).toBe('Non configurato');
  });

  it('da riconfigurare: in evidenza, con il motivo in parole', () => {
    const c = connection({ reconfigureRequired: true, reconfigureCode: 'BOT_BLOCKED', reconfigureAt: '2026-11-16T09:00:00.000Z' });
    const step = connectionSteps(c).find((item) => item.key === 'reconfigure');
    expect(step?.state).toBe('missing');
    expect(step?.text).toContain('bloccato');
    expect(step?.text).toContain('BOT_BLOCKED');
    expect(connectionHeadline(c)).toMatchObject({ label: 'Da riconfigurare', tone: 'danger' });
  });

  it('senza indirizzo pubblico: attivo, ma senza link', () => {
    const c = connection({ linkConfigured: false });
    expect(connectionSteps(c).find((step) => step.key === 'link')?.state).toBe('missing');
    expect(connectionHeadline(c).label).toBe('Attivo, senza link');
    expect(connectionHeadline(connection()).label).toBe('Attivo');
  });
});

describe('notifica di prova', () => {
  it('spenta con il motivo quando non può funzionare', () => {
    const denied = { operationType: 'telegram.notification.send', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'x' };
    const reasons = [
      testAvailability(connection({ configured: 'unknown' }), null),
      testAvailability(connection({ configured: 'no' }), null),
      testAvailability(connection({ reconfigureRequired: true, reconfigureCode: 'UNAUTHORIZED' }), null),
      testAvailability(connection({ permission: denied }), null),
      testAvailability(connection(), { status: 'pending' }),
      testAvailability(connection(), { status: 'sending' }),
    ];
    for (const result of reasons) expect(result.allowed).toBe(false);
    expect(new Set(reasons.map((result) => (result.allowed ? '' : result.reason))).size).toBe(5);
  });

  it('accesa quando tutto è pronto, anche dopo una prova conclusa', () => {
    expect(testAvailability(connection(), null).allowed).toBe(true);
    expect(testAvailability(connection(), { status: 'sent' }).allowed).toBe(true);
    expect(testAvailability(connection({ linkConfigured: false }), { status: 'failed' }).allowed).toBe(true);
  });
});

describe('riga in «Da guardare»', () => {
  const summary = (fields: Partial<NotificationSummaryResponse> = {}): NotificationSummaryResponse => ({
    waiting: 0,
    blocked: 0,
    uncertain: 0,
    failedRecent: 0,
    lastSentAt: null,
    reconfigureRequired: false,
    ...fields,
  });

  it('nulla se va tutto bene; gli esiti incerti non si contano due volte', () => {
    expect(notificationWatch(summary())).toBeNull();
    expect(notificationWatch(summary({ waiting: 3, uncertain: 2 }))).toBeNull();
  });

  it('da riconfigurare, fermi, non inviati', () => {
    expect(notificationWatch(summary({ reconfigureRequired: true, blocked: 2 }))).toMatchObject({
      tone: 'danger',
      detail: 'Notifiche: il bot va riconfigurato, 2 avvisi fermi (permesso o configurazione)',
    });
    expect(notificationWatch(summary({ failedRecent: 1, lastSentAt: '2026-11-16T08:00:00.000Z' }))).toEqual({
      tone: 'warning',
      detail: 'Notifiche: 1 avviso non inviato negli ultimi 7 giorni',
      meta: 'Ultimo invio riuscito 16 nov 2026, 09:00',
    });
  });
});
