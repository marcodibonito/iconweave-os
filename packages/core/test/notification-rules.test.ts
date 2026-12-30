import { describe, expect, it } from 'vitest';
import {
  budgetNoticeText,
  checkNotificationSettings,
  DEFAULT_NOTIFICATION_SETTINGS,
  deliverableNotices,
  digestDueDate,
  digestConnectionsText,
  digestSignalsText,
  digestText,
  formatClockTime,
  isQuietTime,
  kindDisabled,
  lineText,
  messageContent,
  NOTIFICATION_KINDS,
  NOTIFICATION_LINK_PATH,
  NOTIFICATION_MAX_ATTEMPTS,
  type NotificationFacts,
  type NotificationKind,
  type NotificationSettings,
  notificationDueAt,
  notificationKey,
  noticeOnHold,
  notificationText,
  parseClockTime,
  planNotifications,
  planSendFailure,
  RECONFIGURE_SEND_ERRORS,
  TRANSIENT_SEND_ERRORS,
  NOTIFICATION_RETRY_MIN_SECONDS,
  quietEndAfter,
  romeInstant,
  romeMinuteOfDay,
  stillRelevant,
  TELEGRAM_TEXT_MAX,
  OVERRIDE_RENEW_WINDOW_DAYS,
  OVERRIDE_RENEW_WINDOW_MS,
  OVERRIDE_TTL_MS,
  overrideInRenewWindow,
  validatePublicWebUrl,
} from '../src/index.js';

// Regole pure delle notifiche Telegram: stessi dati ⇒ stesso risultato. Orari sempre nel fuso Europe/Rome.

const S = DEFAULT_NOTIFICATION_SETTINGS;
/** Istante a Roma: data e ora locale. */
const rome = (date: string, hhmm: string) => romeInstant(date, parseClockTime(hhmm) as number);
const iso = (value: Date) => value.toISOString();

const noFacts: NotificationFacts = { pendingApprovalIds: [], uncertainActions: [], failedRuns: [], emergencyStopEvents: [], digest: null };
const A1 = '11111111-1111-4111-8111-111111111111';
const A2 = '22222222-2222-4222-8222-222222222222';
const L1 = '33333333-3333-4333-8333-333333333333';
const R1 = '44444444-4444-4444-8444-444444444444';
const E1 = '55555555-5555-4555-8555-555555555555';

describe('ora di Roma', () => {
  it('inverno UTC+1, estate UTC+2', () => {
    expect(iso(rome('2026-01-15', '07:00'))).toBe('2026-01-15T06:00:00.000Z');
    expect(iso(rome('2026-07-15', '07:00'))).toBe('2026-07-15T05:00:00.000Z');
    expect(romeMinuteOfDay(new Date('2026-07-15T05:00:00Z'))).toBe(7 * 60);
  });

  it('mezzanotte: il minuto 0 è del giorno nuovo', () => {
    const midnight = rome('2026-11-17', '00:00');
    expect(iso(midnight)).toBe('2026-11-16T23:00:00.000Z');
    expect(romeMinuteOfDay(midnight)).toBe(0);
  });

  it("notte del cambio d'ora in avanti (29/03/2026): le 02:30 non esistono e diventano le 03:30", () => {
    expect(iso(rome('2026-03-29', '01:59'))).toBe('2026-03-29T00:59:00.000Z');
    expect(iso(rome('2026-03-29', '02:30'))).toBe('2026-03-29T01:30:00.000Z');
    expect(romeMinuteOfDay(rome('2026-03-29', '02:30'))).toBe(3 * 60 + 30);
    expect(iso(rome('2026-03-29', '07:00'))).toBe('2026-03-29T05:00:00.000Z');
  });

  it("notte del cambio d'ora all'indietro (25/10/2026): le 02:30 esistono due volte, si prende la prima", () => {
    expect(iso(rome('2026-10-25', '02:30'))).toBe('2026-10-25T00:30:00.000Z');
    expect(iso(rome('2026-10-25', '07:00'))).toBe('2026-10-25T06:00:00.000Z');
  });
});

describe('silenzio notturno 21:00–07:00', () => {
  it.each([
    ['20:59', false],
    ['21:00', true],
    ['23:59', true],
    ['00:00', true],
    ['06:59', true],
    ['07:00', false],
    ['12:00', false],
  ])('alle %s silenzio = %s', (time, quiet) => {
    expect(isQuietTime(rome('2026-11-16', time), S)).toBe(quiet);
  });

  it('un avviso maturato alle 20:59 è dovuto subito, uno delle 21:00 alle 07:00 del giorno dopo', () => {
    const before = rome('2026-11-16', '20:59');
    expect(notificationDueAt('approval_pending', before, S)).toEqual(before);
    expect(iso(notificationDueAt('approval_pending', rome('2026-11-16', '21:00'), S))).toBe(iso(rome('2026-11-17', '07:00')));
    expect(iso(notificationDueAt('approval_pending', rome('2026-11-17', '00:00'), S))).toBe(iso(rome('2026-11-17', '07:00')));
    expect(iso(notificationDueAt('approval_pending', rome('2026-11-17', '06:59'), S))).toBe(iso(rome('2026-11-17', '07:00')));
    const seven = rome('2026-11-17', '07:00');
    expect(notificationDueAt('approval_pending', seven, S)).toEqual(seven);
  });

  it("nella notte del cambio d'ora le 07:00 sono quelle locali (UTC diverso prima e dopo)", () => {
    expect(iso(quietEndAfter(rome('2026-03-28', '22:00'), S))).toBe('2026-03-29T05:00:00.000Z');
    expect(iso(quietEndAfter(rome('2026-10-24', '22:00'), S))).toBe('2026-10-25T06:00:00.000Z');
  });

  it("l'arresto di emergenza e la prova sono dovuti subito anche di notte", () => {
    const night = rome('2026-11-16', '23:00');
    for (const kind of ['emergency_stop_activated', 'emergency_stop_released', 'test'] as const) {
      expect(notificationDueAt(kind, night, S)).toEqual(night);
    }
  });

  it('silenzio che non attraversa la mezzanotte e silenzio assente', () => {
    const custom: NotificationSettings = { ...S, quietStartMinute: 60, quietEndMinute: 360, digestMinute: 450 };
    expect(isQuietTime(rome('2026-11-16', '00:59'), custom)).toBe(false);
    expect(isQuietTime(rome('2026-11-16', '01:00'), custom)).toBe(true);
    expect(isQuietTime(rome('2026-11-16', '05:59'), custom)).toBe(true);
    expect(isQuietTime(rome('2026-11-16', '06:00'), custom)).toBe(false);
    const none: NotificationSettings = { ...S, quietStartMinute: 0, quietEndMinute: 0 };
    expect(isQuietTime(rome('2026-11-16', '03:00'), none)).toBe(false);
  });

  it('consegna: di giorno tutto ciò che è dovuto, di notte solo arresto e prova', () => {
    const dueAt = rome('2026-11-16', '10:00');
    const pending = NOTIFICATION_KINDS.map((kind, i) => ({ id: String(i), kind, dueAt }));
    expect(deliverableNotices(pending, rome('2026-11-16', '12:00'), S)).toHaveLength(pending.length);
    expect(deliverableNotices(pending, rome('2026-11-16', '09:59'), S)).toHaveLength(0);
    const night = deliverableNotices(pending, rome('2026-11-16', '21:00'), S).map((n) => n.kind);
    expect(night.sort()).toEqual(['emergency_stop_activated', 'emergency_stop_released', 'test']);
    // alle 07:00 parte tutto ciò che è maturato di notte, insieme
    const overnight = ['approval_pending', 'import_failed', 'action_uncertain'].map((kind, i) => ({
      id: String(i),
      kind: kind as NotificationKind,
      dueAt: rome('2026-11-17', '07:00'),
    }));
    expect(deliverableNotices(overnight, rome('2026-11-17', '06:59'), S)).toHaveLength(0);
    expect(deliverableNotices(overnight, rome('2026-11-17', '07:00'), S)).toHaveLength(3);
  });

  it('un tipo spento dopo la maturazione non parte; arresto e prova non si spengono', () => {
    const off: NotificationSettings = { ...S, enabled: { approvals: false, uncertain: false, failures: false, digest: false, model_budget: false, agent_reports: false, model_overrides: false, backups: false, agent_tasks: false } };
    const dueAt = rome('2026-11-16', '10:00');
    const pending = NOTIFICATION_KINDS.map((kind, i) => ({ id: String(i), kind, dueAt }));
    expect(deliverableNotices(pending, rome('2026-11-16', '12:00'), off).map((n) => n.kind).sort()).toEqual([
      'emergency_stop_activated',
      'emergency_stop_released',
      'test',
    ]);
    expect(kindDisabled('approval_pending', off)).toBe(true);
    expect(kindDisabled('emergency_stop_activated', off)).toBe(false);
    expect(kindDisabled('approval_pending', S)).toBe(false);
  });
});

describe('preferenze', () => {
  it('valori predefiniti: 21:00, 07:00, riepilogo 07:30, tutto acceso', () => {
    expect(formatClockTime(S.quietStartMinute)).toBe('21:00');
    expect(formatClockTime(S.quietEndMinute)).toBe('07:00');
    expect(formatClockTime(S.digestMinute)).toBe('07:30');
    expect(Object.values(S.enabled).every(Boolean)).toBe(true);
    expect(checkNotificationSettings(S)).toEqual({ ok: true });
  });

  it('il riepilogo non può cadere nel silenzio; minuti fuori scala rifiutati', () => {
    expect(checkNotificationSettings({ ...S, digestMinute: 6 * 60 })).toMatchObject({ ok: false, issue: 'DIGEST_IN_QUIET_HOURS' });
    expect(checkNotificationSettings({ ...S, digestMinute: 21 * 60 })).toMatchObject({ ok: false, issue: 'DIGEST_IN_QUIET_HOURS' });
    expect(checkNotificationSettings({ ...S, digestMinute: 7 * 60 })).toEqual({ ok: true });
    expect(checkNotificationSettings({ ...S, quietStartMinute: 1440 })).toMatchObject({ ok: false, issue: 'MINUTE_INVALID' });
    expect(checkNotificationSettings({ ...S, quietEndMinute: 1.5 })).toMatchObject({ ok: false, field: 'quietEndMinute' });
  });

  it('orari HH:MM', () => {
    expect(parseClockTime('07:30')).toBe(450);
    expect(parseClockTime('23:59')).toBe(1439);
    for (const bad of ['24:00', '7:30', '07:60', '', '07:30:00']) expect(parseClockTime(bad)).toBeNull();
  });
});

describe('avvisi dovuti', () => {
  const now = rome('2026-11-16', '10:00');

  it('ogni fatto genera un avviso con la sua chiave, una volta sola', () => {
    const facts: NotificationFacts = {
      pendingApprovalIds: [A1, A2, A1],
      uncertainActions: [{ ledgerId: L1, uncertainSince: new Date(now.getTime() - 60_000) }],
      failedRuns: [
        { source: 'import', runId: R1, finishedAt: now },
        { source: 'mail', runId: A2, finishedAt: now },
        { source: 'calendar', runId: L1, finishedAt: now },
      ],
      emergencyStopEvents: [{ auditEventId: E1, kind: 'activated', at: now }],
      digest: null,
    };
    const drafts = planNotifications({ facts, existingKeys: new Set(), settings: S, now });
    expect(drafts.map((d) => d.key).sort()).toEqual(
      [
        `approval:${A1}`,
        `approval:${A2}`,
        `uncertain:${L1}`,
        `import-failed:${R1}`,
        `mail-failed:${A2}`,
        `calendar-failed:${L1}`,
        `emergency-stop:${E1}`,
      ].sort(),
    );
    expect(drafts.every((d) => d.status === 'pending' && d.maturedAt === now)).toBe(true);
    // stessi fatti, chiavi già esistenti ⇒ niente di nuovo
    const again = planNotifications({ facts, existingKeys: new Set(drafts.map((d) => d.key)), settings: S, now });
    expect(again).toEqual([]);
  });

  it('azione incerta: un avviso subito e un secondo oltre le 24 ore (mai prima, mai due volte)', () => {
    const since = rome('2026-11-15', '10:00');
    const at = (time: Date) =>
      planNotifications({
        facts: { ...noFacts, uncertainActions: [{ ledgerId: L1, uncertainSince: since }] },
        existingKeys: new Set([`uncertain:${L1}`]),
        settings: S,
        now: time,
      }).map((d) => d.key);
    expect(at(new Date(since.getTime() + 24 * 3_600_000))).toEqual([]);
    expect(at(new Date(since.getTime() + 24 * 3_600_000 + 1))).toEqual([`uncertain-24h:${L1}`]);
  });

  it('un tipo spento nasce «skipped»; arresto e prova non si spengono', () => {
    const off: NotificationSettings = { ...S, enabled: { approvals: false, uncertain: true, failures: false, digest: true, model_budget: true, agent_reports: true, model_overrides: true, backups: true, agent_tasks: true } };
    const drafts = planNotifications({
      facts: {
        ...noFacts,
        pendingApprovalIds: [A1],
        failedRuns: [{ source: 'import', runId: R1, finishedAt: now }],
        emergencyStopEvents: [{ auditEventId: E1, kind: 'released', at: now }],
      },
      existingKeys: new Set(),
      settings: off,
      now,
    });
    expect(Object.fromEntries(drafts.map((d) => [d.kind, d.status]))).toEqual({
      approval_pending: 'skipped',
      import_failed: 'skipped',
      emergency_stop_released: 'pending',
    });
  });

  it('riepilogo: dalle 07:30, una volta al giorno (chiave con la data di Roma), mai di notte, entro tre ore', () => {
    expect(digestDueDate(rome('2026-11-16', '07:29'), S)).toBeNull();
    expect(digestDueDate(rome('2026-11-16', '07:30'), S)).toBe('2026-11-16');
    expect(digestDueDate(rome('2026-11-16', '10:29'), S)).toBe('2026-11-16');
    expect(digestDueDate(rome('2026-11-16', '10:30'), S)).toBeNull();
    expect(digestDueDate(rome('2026-11-16', '07:30'), { ...S, enabled: { ...S.enabled, digest: false } })).toBeNull();
    const counts = { dueToday: 2, overdue: 1, approvalsPending: 1, uncertainActions: 0, signals: 2 };
    const first = planNotifications({ facts: { ...noFacts, digest: counts }, existingKeys: new Set(), settings: S, now: rome('2026-11-16', '07:30') });
    expect(first.map((d) => [d.key, d.digest])).toEqual([['digest:2026-11-16', counts]]);
    const second = planNotifications({
      facts: { ...noFacts, digest: counts },
      existingKeys: new Set(['digest:2026-11-16']),
      settings: S,
      now: rome('2026-11-16', '07:31'),
    });
    expect(second).toEqual([]);
  });

  it('un avviso in attesa non più vero diventa superato; errori e arresto restano veri', () => {
    const facts = { pendingApprovalIds: [A2], uncertainActions: [] };
    expect(stillRelevant({ kind: 'approval_pending', subjectId: A1 }, facts)).toBe(false);
    expect(stillRelevant({ kind: 'approval_pending', subjectId: A2 }, facts)).toBe(true);
    expect(stillRelevant({ kind: 'action_uncertain_24h', subjectId: L1 }, facts)).toBe(false);
    expect(stillRelevant({ kind: 'import_failed', subjectId: R1 }, facts)).toBe(true);
    expect(stillRelevant({ kind: 'emergency_stop_activated', subjectId: E1 }, facts)).toBe(true);
  });

  it('chiave per tipo', () => {
    expect(notificationKey('emergency_stop_activated', E1)).toBe(`emergency-stop:${E1}`);
    expect(notificationKey('emergency_stop_released', E1)).toBe(`emergency-stop:${E1}`);
    expect(notificationKey('digest', '2026-11-16')).toBe('digest:2026-11-16');
  });
});

describe('testi', () => {
  it('frasi al singolare e al plurale, solo conteggi', () => {
    expect(lineText({ kind: 'approval_pending', count: 1 })).toBe('Una richiesta di consenso ti aspetta.');
    expect(lineText({ kind: 'approval_pending', count: 3 })).toBe('3 richieste di consenso ti aspettano.');
    expect(lineText({ kind: 'action_uncertain', count: 1 })).toBe("Un'azione è rimasta con esito incerto.");
    expect(lineText({ kind: 'action_uncertain_24h', count: 1 })).toBe("Un'azione è incerta da più di 24 ore.");
    expect(lineText({ kind: 'import_failed', count: 1 })).toBe("L'importazione da Fatture in Cloud non è riuscita.");
    expect(lineText({ kind: 'emergency_stop_activated', count: 1 })).toBe('Arresto di emergenza attivato.');
    expect(lineText({ kind: 'emergency_stop_released', count: 1 })).toBe('Arresto di emergenza tolto.');
    expect(digestText({ dueToday: 2, overdue: 1, approvalsPending: 1, uncertainActions: 3, signals: 4 })).toBe(
      'Oggi: 2 scadenze, 1 scaduta. 1 richiesta di consenso in attesa. 3 azioni da chiarire.',
    );
    expect(digestText({ dueToday: 0, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: 0 })).toBe(
      'Oggi: nessuna scadenza, nessuna scaduta. Nessuna richiesta di consenso in attesa. Nessuna azione da chiarire.',
    );
    expect(digestSignalsText(0)).toBe('Nessun segnale nel cruscotto.');
    expect(digestSignalsText(1)).toBe('Un segnale nel cruscotto.');
    expect(digestSignalsText(3)).toBe('3 segnali nel cruscotto.');
  });

  it('raggruppamento: una riga per tipo con il conteggio; il secondo avviso di un\'azione sostituisce il primo', () => {
    const content = messageContent([
      { kind: 'approval_pending', subjectId: A1, digest: null },
      { kind: 'approval_pending', subjectId: A2, digest: null },
      { kind: 'action_uncertain', subjectId: L1, digest: null },
      { kind: 'action_uncertain_24h', subjectId: L1, digest: null },
      { kind: 'action_uncertain', subjectId: R1, digest: null },
      { kind: 'emergency_stop_activated', subjectId: E1, digest: null },
    ]);
    expect(content.lines).toEqual([
      { kind: 'emergency_stop_activated', count: 1 },
      { kind: 'approval_pending', count: 2 },
      { kind: 'action_uncertain_24h', count: 1 },
      { kind: 'action_uncertain', count: 1 },
    ]);
    expect(notificationText(content, null)).toBe(
      [
        'Iconweave OS',
        'Arresto di emergenza attivato.',
        '2 richieste di consenso ti aspettano.',
        "Un'azione è incerta da più di 24 ore.",
        "Un'azione è rimasta con esito incerto.",
      ].join('\n'),
    );
  });

  it('link alla pagina giusta, senza parametri; senza indirizzo pubblico il messaggio parte senza link', () => {
    const content = messageContent([
      { kind: 'mail_failed', subjectId: R1, digest: null },
      { kind: 'digest', subjectId: null, digest: { dueToday: 1, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: 3 } },
    ]);
    expect(notificationText(content, 'https://os.example.it')).toBe(
      [
        'Iconweave OS',
        'La lettura della posta non è riuscita. https://os.example.it/posta/letture',
        'Oggi: 1 scadenza, nessuna scaduta. Nessuna richiesta di consenso in attesa. Nessuna azione da chiarire. https://os.example.it/scadenze',
        '3 segnali nel cruscotto. https://os.example.it/amministrazione',
      ].join('\n'),
    );
    // Calcolo dei segnali non riuscito ⇒ il riepilogo parte senza quella riga.
    const failed = messageContent([
      { kind: 'digest', subjectId: null, digest: { dueToday: 0, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: null } },
    ]);
    expect(notificationText(failed, null)).toBe(
      'Iconweave OS\nOggi: nessuna scadenza, nessuna scaduta. Nessuna richiesta di consenso in attesa. Nessuna azione da chiarire.',
    );
    for (const path of Object.values(NOTIFICATION_LINK_PATH)) expect(path).toMatch(/^\/[a-z/]*(\?(chiusura|domande)=true|#collegamenti)?$/);
  });

  it('T08: nessun testo può contenere dati del dominio (solo frasi fisse, numeri e la base del link)', () => {
    // Ogni testo possibile si ottiene da tipi e numeri: si provano tutte le combinazioni con conteggi diversi e si
    // confronta ogni riga con l'insieme chiuso delle frasi ammesse, numeri sostituiti da N.
    const allowed = new Set<string>();
    for (const kind of NOTIFICATION_KINDS) {
      if (kind === 'digest' || kind === 'model_budget_threshold' || kind === 'agent_report_ready' || kind === 'agent_report_failed' || kind === 'agent_budget_threshold') continue;
      for (const count of [1, 2, 7]) allowed.add(lineText({ kind, count }).replace(/\d+/g, 'N'));
    }
    for (const threshold of [50, 80, 100]) {
      allowed.add(budgetNoticeText({ month: '2026-11', threshold, committedEur: '1.5', limitEur: '2.00' }).replace(/\d+/g, 'N'));
    }
    for (const a of [0, 1, 5]) for (const b of [0, 1, 5]) for (const c of [0, 1, 5]) for (const d of [0, 1, 5]) {
      allowed.add(digestText({ dueToday: a, overdue: b, approvalsPending: c, uncertainActions: d, signals: null }).replace(/\d+/g, 'N'));
    }
    for (const n of [0, 1, 2, 9]) allowed.add(digestSignalsText(n).replace(/\d+/g, 'N'));
    for (const n of [1, 2]) allowed.add(digestConnectionsText(n).replace(/\d+/g, 'N'));
    const base = 'https://os.example.it';
    for (let round = 0; round < 200; round++) {
      const notices = NOTIFICATION_KINDS.flatMap((kind) =>
        Array.from({ length: (round * 7 + kind.length) % 4 }, (_, i) => ({
          kind,
          subjectId: `<script>alert("${i}")</script> Rossi S.r.l. IT01234567890 1.234,56 €`,
          digest:
            kind === 'digest' ? { dueToday: round, overdue: i, approvalsPending: 3, uncertainActions: round % 5, signals: round % 3 ? round % 4 : null, connections: round % 4 ? round % 3 : null } : null,
        })),
      );
      const text = notificationText(messageContent(notices), round % 2 ? base : null);
      expect(text.length).toBeLessThanOrEqual(TELEGRAM_TEXT_MAX);
      const [header, ...rows] = text.split('\n');
      expect(header).toBe('Iconweave OS');
      for (const row of rows) {
        const withoutLink = row.replace(/ https:\/\/os\.example\.it\/[a-z/]*(\?(chiusura|domande)=true|#collegamenti)?$/, '');
        expect(allowed.has(withoutLink.replace(/\d+/g, 'N')), row).toBe(true);
      }
      expect(text).not.toMatch(/Rossi|script|IT0123|€|<|>/);
    }
  });
});

describe('indirizzo pubblico dell\'interfaccia', () => {
  it('https con qualunque host, http solo per localhost e 127.0.0.1', () => {
    expect(validatePublicWebUrl('https://os.ideaware.it/')).toEqual({ ok: true, base: 'https://os.ideaware.it' });
    expect(validatePublicWebUrl('https://os.ideaware.it/app')).toEqual({ ok: true, base: 'https://os.ideaware.it/app' });
    expect(validatePublicWebUrl('http://localhost:3100')).toEqual({ ok: true, base: 'http://localhost:3100' });
    expect(validatePublicWebUrl('http://127.0.0.1:3100/')).toEqual({ ok: true, base: 'http://127.0.0.1:3100' });
  });

  it('assente ⇒ MISSING; http pubblico, credenziali, parametri, frammenti, altri schemi ⇒ INVALID', () => {
    expect(validatePublicWebUrl(undefined)).toEqual({ ok: false, reason: 'MISSING' });
    expect(validatePublicWebUrl('  ')).toEqual({ ok: false, reason: 'MISSING' });
    for (const bad of [
      'http://os.ideaware.it',
      'https://user:pw@os.ideaware.it',
      'https://os.ideaware.it/?token=x',
      'https://os.ideaware.it/#x',
      'javascript:alert(1)',
      'ftp://os.ideaware.it',
      'https://os.ideaware.it/a b',
      'os.ideaware.it',
    ]) {
      expect(validatePublicWebUrl(bad), bad).toEqual({ ok: false, reason: 'INVALID' });
    }
  });
});

describe('esito di un invio fallito', () => {
  const now = rome('2026-11-16', '10:00');

  it('limite del servizio: riprova dopo retry_after (almeno 60 s, al più un\'ora), al più tre tentativi', () => {
    expect(planSendFailure({ errorCode: 'RATE_LIMITED', retryAfterSeconds: 5, attempts: 1, now })).toEqual({
      action: 'retry',
      dueAt: new Date(now.getTime() + 60_000),
    });
    expect(planSendFailure({ errorCode: 'RATE_LIMITED', retryAfterSeconds: 120, attempts: 2, now })).toEqual({
      action: 'retry',
      dueAt: new Date(now.getTime() + 120_000),
    });
    expect(planSendFailure({ errorCode: 'RATE_LIMITED', retryAfterSeconds: 99_999, attempts: 1, now })).toEqual({
      action: 'retry',
      dueAt: new Date(now.getTime() + 3_600_000),
    });
    expect(planSendFailure({ errorCode: 'RATE_LIMITED', retryAfterSeconds: 1, attempts: NOTIFICATION_MAX_ATTEMPTS, now })).toEqual({
      action: 'final',
    });
  });

  it('token non valido, bot bloccato, conversazione inesistente ⇒ da riconfigurare; altri errori ⇒ finale', () => {
    for (const code of ['UNAUTHORIZED', 'BOT_BLOCKED', 'CHAT_NOT_FOUND']) {
      expect(planSendFailure({ errorCode: code, retryAfterSeconds: null, attempts: 1, now })).toEqual({ action: 'reconfigure' });
    }
    for (const code of ['REQUEST_REJECTED', null, 'TIMEOUT']) {
      expect(planSendFailure({ errorCode: code, retryAfterSeconds: null, attempts: 1, now })).toEqual({ action: 'final' });
    }
  });
  it('richiesta mai partita (NOT_SENT, puntata 112) ⇒ ripresa dopo 60 s con un messaggio nuovo, al più 3 tentativi, mai da riconfigurare', () => {
    expect(TRANSIENT_SEND_ERRORS).toContain('NOT_SENT');
    expect(RECONFIGURE_SEND_ERRORS).not.toContain('NOT_SENT');
    expect(planSendFailure({ errorCode: 'NOT_SENT', retryAfterSeconds: null, attempts: 1, now })).toEqual({
      action: 'retry',
      dueAt: new Date(now.getTime() + NOTIFICATION_RETRY_MIN_SECONDS * 1000),
    });
    expect(planSendFailure({ errorCode: 'NOT_SENT', retryAfterSeconds: null, attempts: 2, now })).toMatchObject({ action: 'retry' });
    expect(planSendFailure({ errorCode: 'NOT_SENT', retryAfterSeconds: null, attempts: NOTIFICATION_MAX_ATTEMPTS, now })).toEqual({ action: 'final' });
    // la rete incerta non si riprende mai (non arriva nemmeno qui: è UNKNOWN), e qui resterebbe finale
    expect(planSendFailure({ errorCode: 'NETWORK', retryAfterSeconds: null, attempts: 1, now })).toEqual({ action: 'final' });
  });
});

describe('avvisi di soglia della spesa dei modelli', () => {
  const V1 = '66666666-6666-4666-8666-666666666666';
  const budget = (crossed: number[], committedEur = '96.0000') => ({ versionId: V1, month: '2026-11', committedEur, limitEur: '120.00', crossed });
  const noon = rome('2026-11-16', '12:00');

  it('uno per mese, soglia e versione; ripetibile; gruppo spegnibile', () => {
    const drafts = planNotifications({ facts: { ...noFacts, budget: budget([50, 80]) }, existingKeys: new Set(), settings: S, now: noon });
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status, d.budget?.threshold])).toEqual([
      ['model_budget_threshold', `model-budget:2026-11:50:${V1}`, V1, 'pending', 50],
      ['model_budget_threshold', `model-budget:2026-11:80:${V1}`, V1, 'pending', 80],
    ]);
    const again = planNotifications({
      facts: { ...noFacts, budget: budget([50, 80]) },
      existingKeys: new Set(drafts.map((d) => d.key)),
      settings: S,
      now: noon,
    });
    expect(again).toEqual([]);
    const off = { ...S, enabled: { ...S.enabled, model_budget: false } };
    expect(planNotifications({ facts: { ...noFacts, budget: budget([50]) }, existingKeys: new Set(), settings: off, now: noon })[0]?.status).toBe(
      'skipped',
    );
  });

  it('di notte aspetta la fine del silenzio, anche il blocco al 100%', () => {
    const night = rome('2026-11-16', '23:00');
    const [draft] = planNotifications({ facts: { ...noFacts, budget: budget([100]) }, existingKeys: new Set(), settings: S, now: night });
    expect(iso(draft?.dueAt as Date)).toBe(iso(rome('2026-11-17', '07:00')));
  });

  it('il messaggio dice solo la soglia più alta, con numeri e link', () => {
    const numbers = (threshold: number) => ({ month: '2026-11', threshold, committedEur: '96.4012', limitEur: '120.00' });
    const content = messageContent([
      { kind: 'model_budget_threshold', subjectId: V1, digest: null, budget: numbers(50) },
      { kind: 'model_budget_threshold', subjectId: V1, digest: null, budget: numbers(80) },
    ]);
    expect(content.lines).toEqual([]);
    expect(notificationText(content, 'https://os.example.it')).toBe(
      "Iconweave OS\nSpesa dei modelli: superato l'80% del tetto del mese 2026-11 (96,41 € su 120,00 €). https://os.example.it/impostazioni/modelli/spesa",
    );
    const half = messageContent([{ kind: 'model_budget_threshold', subjectId: V1, digest: null, budget: numbers(50) }]);
    expect(notificationText(half, null)).toBe('Iconweave OS\nSpesa dei modelli: superato il 50% del tetto del mese 2026-11 (96,41 € su 120,00 €).');
    const blocked = messageContent([{ kind: 'model_budget_threshold', subjectId: V1, digest: null, budget: { ...numbers(100), committedEur: '1234.5' } }]);
    expect(notificationText(blocked, null)).toBe(
      'Iconweave OS\nSpesa dei modelli: tetto del mese 2026-11 raggiunto (1.234,50 € su 120,00 €). Le nuove chiamate a pagamento sono bloccate.',
    );
  });
});

describe('avvisi della forzatura dei modelli in scadenza', () => {
  const O1 = '77777777-7777-4777-8777-777777777777';
  const O2 = '88888888-8888-4888-8888-888888888888';
  const noon = rome('2026-11-16', '12:00');

  it('la finestra è quella del rinnovo: 7 giorni esatti in ore prima della scadenza, mai dopo la scadenza', () => {
    expect(OVERRIDE_RENEW_WINDOW_DAYS).toBe(7);
    expect(OVERRIDE_RENEW_WINDOW_MS).toBe(168 * 3_600_000);
    const expiresAt = new Date(noon.getTime() + OVERRIDE_RENEW_WINDOW_MS);
    expect(overrideInRenewWindow(expiresAt, noon)).toBe(true);
    expect(overrideInRenewWindow(new Date(expiresAt.getTime() + 1), noon)).toBe(false);
    expect(overrideInRenewWindow(new Date(noon.getTime() + 1), noon)).toBe(true);
    expect(overrideInRenewWindow(noon, noon)).toBe(false);
    expect(overrideInRenewWindow(new Date(noon.getTime() + OVERRIDE_TTL_MS), noon)).toBe(false);
  });

  it('uno per forzatura, una volta sola, con la chiave della forzatura; gruppo spegnibile', () => {
    const drafts = planNotifications({ facts: { ...noFacts, expiringOverrideIds: [O1, O2] }, existingKeys: new Set(), settings: S, now: noon });
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status])).toEqual([
      ['model_override_expiring', `model-override-expiring:${O1}`, O1, 'pending'],
      ['model_override_expiring', `model-override-expiring:${O2}`, O2, 'pending'],
    ]);
    expect(notificationKey('model_override_expiring', O1)).toBe(`model-override-expiring:${O1}`);
    const again = planNotifications({
      facts: { ...noFacts, expiringOverrideIds: [O1, O2] },
      existingKeys: new Set(drafts.map((d) => d.key)),
      settings: S,
      now: noon,
    });
    expect(again).toEqual([]);
    const off = { ...S, enabled: { ...S.enabled, model_overrides: false } };
    expect(planNotifications({ facts: { ...noFacts, expiringOverrideIds: [O1] }, existingKeys: new Set(), settings: off, now: noon })[0]?.status).toBe(
      'skipped',
    );
    expect(kindDisabled('model_override_expiring', off)).toBe(true);
    expect(DEFAULT_NOTIFICATION_SETTINGS.enabled.model_overrides).toBe(true);
    // Senza il fatto, nessun avviso.
    expect(planNotifications({ facts: noFacts, existingKeys: new Set(), settings: S, now: noon })).toEqual([]);
  });

  it('di notte aspetta la fine del silenzio', () => {
    const night = rome('2026-11-16', '23:00');
    const [draft] = planNotifications({ facts: { ...noFacts, expiringOverrideIds: [O1] }, existingKeys: new Set(), settings: S, now: night });
    expect(iso(draft?.dueAt as Date)).toBe(iso(rome('2026-11-17', '07:00')));
    expect(deliverableNotices([{ id: '1', kind: 'model_override_expiring', dueAt: night }], night, S)).toEqual([]);
  });

  it('non è più vero se la forzatura non è più attiva in scadenza (revocata, rinnovata, superata, scaduta)', () => {
    const notice = { kind: 'model_override_expiring' as const, subjectId: O1 };
    expect(stillRelevant(notice, { ...noFacts, expiringOverrideIds: [O1] })).toBe(true);
    expect(stillRelevant(notice, { ...noFacts, expiringOverrideIds: [O2] })).toBe(false);
    expect(stillRelevant(notice, noFacts)).toBe(false);
    expect(stillRelevant({ ...notice, subjectId: null }, { ...noFacts, expiringOverrideIds: [O1] })).toBe(false);
  });

  it('il messaggio dice solo il conteggio, in una riga, con il link alle forzature', () => {
    const content = messageContent([
      { kind: 'model_override_expiring', subjectId: O1, digest: null },
      { kind: 'model_override_expiring', subjectId: O2, digest: null },
      { kind: 'approval_pending', subjectId: A1, digest: null },
    ]);
    expect(content.lines).toEqual([
      { kind: 'approval_pending', count: 1 },
      { kind: 'model_override_expiring', count: 2 },
    ]);
    expect(notificationText(content, 'https://os.example.it')).toBe(
      [
        'Iconweave OS',
        'Una richiesta di consenso ti aspetta. https://os.example.it/approvazioni',
        '2 forzature dei modelli scadono entro 7 giorni: si possono rinnovare. https://os.example.it/impostazioni/modelli/forzature',
      ].join('\n'),
    );
    expect(lineText({ kind: 'model_override_expiring', count: 1 })).toBe('Una forzatura dei modelli scade entro 7 giorni: si può rinnovare.');
    expect(NOTIFICATION_LINK_PATH.model_override_expiring).toBe('/impostazioni/modelli/forzature');
  });
});

describe('avviso dei backup (migrazione 0062)', () => {
  const R1 = '99999999-9999-4999-8999-999999999999';
  const R2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const noon = rome('2026-11-30', '12:00');

  it('uno per esecuzione o copia, una volta sola, gruppo spegnibile acceso per difetto, link fisso', () => {
    const drafts = planNotifications({ facts: { ...noFacts, backupProblemIds: [R1, R2] }, existingKeys: new Set(), settings: S, now: noon });
    expect(drafts.map((d) => [d.kind, d.key, d.subjectId, d.status])).toEqual([
      ['backup_failed', `backup-failed:${R1}`, R1, 'pending'],
      ['backup_failed', `backup-failed:${R2}`, R2, 'pending'],
    ]);
    expect(planNotifications({ facts: { ...noFacts, backupProblemIds: [R1] }, existingKeys: new Set([`backup-failed:${R1}`]), settings: S, now: noon })).toEqual([]);
    const off = { ...S, enabled: { ...S.enabled, backups: false } };
    expect(planNotifications({ facts: { ...noFacts, backupProblemIds: [R1] }, existingKeys: new Set(), settings: off, now: noon })[0]?.status).toBe('skipped');
    expect(DEFAULT_NOTIFICATION_SETTINGS.enabled.backups).toBe(true);
    expect(NOTIFICATION_LINK_PATH.backup_failed).toBe('/impostazioni/backup');
  });

  it('di notte aspetta la fine del silenzio; il testo è fisso, con il solo conteggio', () => {
    const night = rome('2026-11-30', '23:30');
    const [draft] = planNotifications({ facts: { ...noFacts, backupProblemIds: [R1] }, existingKeys: new Set(), settings: S, now: night });
    expect(iso(draft?.dueAt as Date)).toBe(iso(rome('2026-12-01', '07:00')));
    const content = messageContent([
      { kind: 'backup_failed', subjectId: R1, digest: null },
      { kind: 'backup_failed', subjectId: R2, digest: null },
    ]);
    expect(notificationText(content, 'https://os.example.it')).toBe(
      [
        'Iconweave OS',
        'Backup: 2 problemi (copie o prove di ripristino non riuscite, o nessuna copia recente). https://os.example.it/impostazioni/backup',
      ].join('\n'),
    );
    expect(lineText({ kind: 'backup_failed', count: 1 })).not.toMatch(/[0-9a-f]{8}-/);
    // vero con la pianificazione accesa (24 ore) e spenta (7 giorni): nessuna soglia nel testo
    expect(lineText({ kind: 'backup_failed', count: 1 })).toBe('Backup: una copia o una prova di ripristino non è riuscita, oppure manca una copia recente.');
  });

  it('superato da una copia più nuova ⇒ non più vero; copia in corso o in partenza ⇒ in attesa, non superato', () => {
    const notice = { kind: 'backup_failed' as const, subjectId: R1 };
    expect(stillRelevant(notice, noFacts)).toBe(true);
    expect(stillRelevant(notice, { ...noFacts, supersededBackupIds: [R1] })).toBe(false);
    expect(stillRelevant(notice, { ...noFacts, supersededBackupIds: [R2] })).toBe(true);
    expect(noticeOnHold(notice, { heldBackupId: R1 })).toBe(true);
    expect(noticeOnHold(notice, { heldBackupId: R2 })).toBe(false);
    expect(noticeOnHold(notice, { heldBackupId: null })).toBe(false);
    expect(noticeOnHold({ kind: 'import_failed', subjectId: R1 }, { heldBackupId: R1 })).toBe(false);
  });
});
