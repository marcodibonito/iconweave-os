import { describe, expect, it } from 'vitest';
import {
  type ConnectionNoticeFacts,
  type ConnectionOutcome,
  type ConnectionOutcomeEffect,
  connectionHealth,
  DEFAULT_NOTIFICATION_SETTINGS,
  digestConnectionsText,
  lineText,
  messageContent,
  type NotificationFacts,
  notificationText,
  planNotifications,
  stillRelevant,
} from '../src/index.js';

// Collegamenti da rinnovare (puntata 97): la serie dei rifiuti, i neutri in mezzo, il ritorno e la nuova rottura; poi gli
// avvisi (uno per serie, uno al ritorno) e i testi fissi.

const at = (minute: number) => new Date(Date.UTC(2026, 10, 25, 6, minute));
const outcome = (id: string, minute: number, effect: ConnectionOutcomeEffect, code: string | null = effect === 'refused' ? 'UNAUTHORIZED' : null): ConnectionOutcome => ({
  id, at: at(minute), effect, code,
});

describe('stato di un collegamento', () => {
  it('nessun esito utile ⇒ non noto', () => {
    expect(connectionHealth([])).toEqual({ state: 'unknown' });
    expect(connectionHealth([outcome('a', 1, 'neutral', 'NETWORK')])).toEqual({ state: 'unknown' });
  });

  it('dieci rifiuti dopo un successo ⇒ da rinnovare, dal primo della serie', () => {
    const refused = Array.from({ length: 10 }, (_, i) => outcome(`r${i}`, 10 + i, 'refused'));
    expect(connectionHealth([outcome('ok', 1, 'worked'), ...refused])).toEqual({
      state: 'to_renew',
      refusals: { firstId: 'r0', since: at(10), lastAt: at(19), lastCode: 'UNAUTHORIZED', attempts: 10 },
      lastWorkedAt: at(1),
    });
  });

  it('i neutri in mezzo non contano e non spezzano la serie; vale l’ultimo codice', () => {
    const health = connectionHealth([
      outcome('r1', 1, 'refused'),
      outcome('n1', 2, 'neutral', 'NETWORK'),
      outcome('r2', 3, 'refused', 'FORBIDDEN'),
      outcome('n2', 4, 'neutral', 'WORKER_STOPPED'),
    ]);
    expect(health).toEqual({ state: 'to_renew', refusals: { firstId: 'r1', since: at(1), lastAt: at(3), lastCode: 'FORBIDDEN', attempts: 2 }, lastWorkedAt: null });
  });

  it('ritorno ⇒ funziona, con la serie chiusa e l’ora del primo esito riuscito', () => {
    const health = connectionHealth([outcome('r1', 1, 'refused'), outcome('ok1', 5, 'worked'), outcome('n', 6, 'neutral'), outcome('ok2', 9, 'worked')]);
    expect(health).toMatchObject({ state: 'working', lastWorkedAt: at(9), restored: { at: at(5), refusals: { firstId: 'r1', attempts: 1 } } });
    expect(connectionHealth([outcome('ok', 1, 'worked')])).toEqual({ state: 'working', lastWorkedAt: at(1), restored: null });
  });

  it('nuova rottura ⇒ una serie nuova, con un’altra identità', () => {
    const outcomes = [outcome('r1', 1, 'refused'), outcome('ok', 2, 'worked'), outcome('r2', 3, 'refused'), outcome('r3', 4, 'refused')];
    expect(connectionHealth(outcomes)).toMatchObject({ state: 'to_renew', refusals: { firstId: 'r2', attempts: 2 }, lastWorkedAt: at(2) });
  });

  it('l’ordine d’arrivo non conta; a parità di istante decide l’identificativo', () => {
    const outcomes = [outcome('b', 1, 'worked'), outcome('a', 1, 'refused'), outcome('c', 2, 'refused'), outcome('d', 3, 'refused')];
    const expected = connectionHealth(outcomes);
    expect(expected).toMatchObject({ state: 'to_renew', refusals: { firstId: 'c', attempts: 2 } });
    for (let shift = 1; shift < outcomes.length; shift++) {
      expect(connectionHealth([...outcomes.slice(shift), ...outcomes.slice(0, shift)])).toEqual(expected);
    }
    expect(connectionHealth([...outcomes].reverse())).toEqual(expected);
  });
});

describe('avvisi dei collegamenti', () => {
  const now = new Date('2026-12-15T10:00:00.000Z');
  const facts = (connections: ConnectionNoticeFacts | null, digest: NotificationFacts['digest'] = null): NotificationFacts => ({
    pendingApprovalIds: [], uncertainActions: [], failedRuns: [], emergencyStopEvents: [], digest, connections,
  });
  const plan = (connections: ConnectionNoticeFacts | null, existing: string[] = [], failures = true) =>
    planNotifications({
      facts: facts(connections), existingKeys: new Set(existing), now,
      settings: { ...DEFAULT_NOTIFICATION_SETTINGS, enabled: { ...DEFAULT_NOTIFICATION_SETTINGS.enabled, failures } },
    });
  const calendar = { connection: 'calendar', firstRefusedId: 'r0' } as const;

  it('un rifiuto ⇒ un avviso per serie, con la chiave del collegamento e del primo rifiuto', () => {
    const [draft] = plan({ refused: [calendar], restored: [] });
    expect(draft).toMatchObject({ kind: 'connection_refused', key: 'connection-refused:calendar:r0', subjectId: 'r0', status: 'pending' });
    expect(plan({ refused: [calendar], restored: [] }, ['connection-refused:calendar:r0'])).toEqual([]);
    expect(plan({ refused: [calendar], restored: [] }, [], false)[0]?.status).toBe('skipped');
    expect(plan(null)).toEqual([]);
  });

  it('il ritorno avvisa solo se `notify`', () => {
    expect(plan({ refused: [], restored: [{ ...calendar, notify: false }] })).toEqual([]);
    expect(plan({ refused: [], restored: [{ ...calendar, notify: true }] })).toMatchObject([{ kind: 'connection_restored', key: 'connection-restored:calendar:r0', subjectId: 'r0' }]);
  });

  it('ancora vero? Il rifiuto finché la serie dura, il ritorno finché funziona; senza lettura si aspetta', () => {
    const refused = { kind: 'connection_refused', subjectId: 'r0', key: 'connection-refused:calendar:r0' } as const;
    const restored = { kind: 'connection_restored', subjectId: 'r0', key: 'connection-restored:calendar:r0' } as const;
    const broken = facts({ refused: [calendar], restored: [] });
    const back = facts({ refused: [], restored: [{ ...calendar, notify: false }] });
    const again = facts({ refused: [{ connection: 'calendar', firstRefusedId: 'r9' }], restored: [] });
    expect([broken, back, again].map((f) => stillRelevant(refused, f))).toEqual([true, false, false]);
    expect([broken, back, again].map((f) => stillRelevant(restored, f))).toEqual([false, true, false]);
    // stesso identificativo su un altro collegamento: non è la stessa serie
    expect(stillRelevant(refused, facts({ refused: [{ connection: 'mail', firstRefusedId: 'r0' }], restored: [] }))).toBe(false);
    expect(stillRelevant(refused, facts(null))).toBe(true);
    expect(stillRelevant(restored, facts(null))).toBe(true);
  });

  it('T08 · testi fissi con i soli conteggi, rimando alla scheda dei collegamenti', () => {
    expect(lineText({ kind: 'connection_refused', count: 1 })).toBe('Un servizio collegato ha rifiutato le credenziali: resta fermo finché non le rinnovi.');
    expect(lineText({ kind: 'connection_refused', count: 3 })).toBe('3 servizi collegati hanno rifiutato le credenziali: restano fermi finché non le rinnovi.');
    expect(lineText({ kind: 'connection_restored', count: 1 })).toBe('Un servizio collegato ha ripreso a funzionare.');
    const text = notificationText(messageContent([{ kind: 'connection_refused', subjectId: 'r0', digest: null }]), 'https://os.example.it');
    expect(text.split('\n')[1]).toMatch(/ https:\/\/os\.example\.it\/impostazioni#collegamenti$/);
  });

  it('riepilogo: la riga c’è solo con collegamenti da rinnovare', () => {
    const digest = { dueToday: 0, overdue: 0, approvalsPending: 0, uncertainActions: 0, signals: 0 };
    const rows = (connections: number | null | undefined) =>
      notificationText(messageContent([{ kind: 'digest', subjectId: null, digest: { ...digest, ...(connections === undefined ? {} : { connections }) } }]), null).split('\n');
    expect(rows(2).at(-1)).toBe('2 collegamenti da rinnovare.');
    expect(rows(1).at(-1)).toBe(digestConnectionsText(1));
    for (const none of [0, null, undefined]) expect(rows(none).join()).not.toContain('collegament');
  });
});
