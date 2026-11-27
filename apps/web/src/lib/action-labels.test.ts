import { ACTION_STATES, ACTION_VERIFICATION_BLOCKS, type ActionSubject } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import { actionReconcileSpec } from './action-forms';
import {
  ACTION_OUTCOMES,
  ACTION_STATE,
  ACTION_STATE_ORDER,
  ACTION_VERIFICATION_BLOCK,
  actionEventText,
  actionReconcileConflict,
  actionsSummaryText,
  actionSubjectLink,
  readActionOutcome,
  shouldAutoRefreshAction,
} from './action-labels';

// Parole delle azioni logiche (puntata 61): ogni stato e ogni motivo hanno le loro, gli eventi della storia si dicono
// con le frasi di registro e riconciliazione, i rimandi vanno alle pagine dei record.

describe('stati e motivi', () => {
  it('ogni stato ha etichetta e spiegazione; l’ordine del filtro mette prima le incerte', () => {
    for (const state of ACTION_STATES) {
      expect(ACTION_STATE[state].label, state).toBeTruthy();
      expect(ACTION_STATE[state].text, state).toBeTruthy();
    }
    expect(new Set(ACTION_STATE_ORDER)).toEqual(new Set(ACTION_STATES));
    expect(ACTION_STATE_ORDER.slice(0, 2)).toEqual(['uncertain', 'reconciling']);
    for (const block of ACTION_VERIFICATION_BLOCKS) expect(ACTION_VERIFICATION_BLOCK[block]).toMatch(/^(Non disponibile|Verifica già)/);
  });

  it('riepilogo di Impostazioni', () => {
    expect(actionsSummaryText(null)).toContain('non disponibile');
    expect(actionsSummaryText({ uncertain: 0 })).toContain('nessuna con esito incerto');
    expect(actionsSummaryText({ uncertain: 1 })).toContain('1 con esito incerto');
    expect(actionsSummaryText({ uncertain: 3 })).toContain('3 con esito incerto');
  });
});

describe('storia in parole', () => {
  it('decisioni, esiti, controlli e riconciliazione', () => {
    expect(actionEventText({ kind: 'governor_decision', outcome: 'DENY', details: {} })).toBe('Esito: negata.');
    expect(actionEventText({ kind: 'action_result', outcome: null, details: { status: 'READ_COMPLETED' } })).toBe('Lettura riuscita.');
    expect(actionEventText({ kind: 'action_result', outcome: null, details: { status: 'PRECONDITION_FAILED', code: 'RECIPIENT_NOT_ALLOWED' } })).toMatch(
      /^Non partita: un controllo.*\. .+/,
    );
    expect(actionEventText({ kind: 'action_result', outcome: null, details: { status: 'UNKNOWN' } })).toMatch(/^Esito incerto/);
    expect(actionEventText({ kind: 'action_result', outcome: null, details: { status: 'SCONOSCIUTO' } })).toBe('Esito SCONOSCIUTO.');
    expect(actionEventText({ kind: 'reconciliation_requested', outcome: null, details: {} })).toMatch(/^Verifica presso il fornitore chiesta/);
    expect(actionEventText({ kind: 'approval_approved', outcome: null, details: {} })).toBe('');
  });
});

describe('rimandi', () => {
  const id = '0b6e1c1a-2d7b-4f5e-9a3c-1f2e3d4c5b6a';
  it('ogni record indicato ha la sua pagina', () => {
    const subjects: ActionSubject[] = [
      { kind: 'outbound_email', outboundEmailId: id },
      { kind: 'invoice_payment', updateId: id, invoiceId: id },
      { kind: 'notification', messageId: id },
      { kind: 'calendar_deadline', deadlineId: id },
      { kind: 'calendar_sync', runId: id },
      { kind: 'mail_import', runId: id },
      { kind: 'fic_import', runId: id },
    ];
    expect(subjects.map((subject) => actionSubjectLink(subject).href)).toEqual([
      `/posta/inviate/${id}`,
      `/fatture/${id}`,
      '/impostazioni/notifiche',
      `/calendario/scadenze/${id}`,
      `/calendario/sincronizzazioni/${id}`,
      `/posta/letture/${id}`,
      `/fatture/importazioni/${id}`,
    ]);
  });
});

describe('esiti della verifica dalla scheda', () => {
  it('409 in parole, solo valori noti nell’indirizzo', () => {
    expect(actionReconcileConflict('ACTION_NOT_EXECUTED')).toBe('non-eseguita');
    expect(actionReconcileConflict('RECONCILIATION_NOT_UNCERTAIN')).toBe('non-incerta');
    expect(actionReconcileConflict('RECONCILIATION_VERIFICATION_PENDING')).toBe('gia-in-verifica');
    expect(actionReconcileConflict('ALTRO')).toBeNull();
    expect(readActionOutcome('non-eseguita')).toBe('non-eseguita');
    expect(readActionOutcome('verifica-accodata')).toBe('verifica-accodata');
    expect(readActionOutcome('<script>')).toBeNull();
    expect(readActionOutcome('constructor')).toBeNull();
    expect(ACTION_OUTCOMES['non-eseguita'].tone).toBe('info');
  });

  it('aggiornamento automatico solo mentre qualcosa si muove', () => {
    expect(shouldAutoRefreshAction('uncertain', true)).toBe(true);
    expect(shouldAutoRefreshAction('uncertain', false)).toBe(false);
    expect(shouldAutoRefreshAction('reconciling', false)).toBe(true);
    expect(shouldAutoRefreshAction('completed', false)).toBe(false);
    expect(shouldAutoRefreshAction('denied', false)).toBe(false);
  });

  it('il modulo non manda dati', () => {
    expect(actionReconcileSpec.fields).toEqual([]);
    expect(actionReconcileSpec.read(new FormData())).toEqual({});
    expect(actionReconcileSpec.schema.safeParse({}).success).toBe(true);
  });
});
