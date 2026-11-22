import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import {
  concurrentResearchCapSpec,
  dailyInitiativeCapSpec,
  evidenceRows,
  initiativeCreateSpec,
  initiativeFieldOf,
  initiativeJournalReversalSpec,
  initiativeJournalSpec,
  initiativeTransitionSpec,
  initiativeUpdateSpec,
  lines,
} from './initiative-forms';

// Moduli delle iniziative: righe di rischi e alternative, righe di evidenza vuote non mandate, importi in formato
// italiano, nessuna origine, consuntivo solo per chiudere, tetti con il flusso della policy.

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

const minimal = { kind: 'research', title: 'Assistente', objective: 'Meno tempo per le offerte', responsibleAgentKey: 'rnd' };

describe('modulo dell\'iniziativa', () => {
  it('righe: una voce per riga, righe vuote tolte', () => {
    expect(lines('  A \n\nB\r\n  ')).toEqual(['A', 'B']);
  });

  it('evidenze: le righe senza fonte né nota non contano', () => {
    const data = form({
      'evidence.0.source': 'Colloqui',
      'evidence.0.certainty': 'fact',
      'evidence.1.source': '',
      'evidence.1.certainty': 'hypothesis',
      'evidence.2.source': 'Stima',
      'evidence.2.certainty': 'inference',
      'evidence.2.note': 'Su dieci offerte',
    });
    expect(evidenceRows(data)).toEqual([
      { source: 'Colloqui', certainty: 'fact', note: '' },
      { source: 'Stima', certainty: 'inference', note: 'Su dieci offerte' },
    ]);
  });

  it('creazione: tipo obbligatorio, nessuna origine, costo in formato italiano', () => {
    const ok = prepare(initiativeCreateSpec, form({ ...minimal, alternatives: 'A\nB\nC', maxCostEur: '1.500,50' }));
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.input).toMatchObject({ kind: 'research', alternatives: ['A', 'B', 'C'], maxCostEur: '1500.50' });
      expect(ok.input).not.toHaveProperty('origin');
    }
    const noKind = prepare(initiativeCreateSpec, form({ ...minimal, kind: '' }));
    expect(noKind.ok).toBe(false);
    if (!noKind.ok) expect(noKind.state.fieldErrors.kind).toBeDefined();
  });

  it('un errore su una riga di rischi o di evidenza va sul campo a righe', () => {
    const tooLong = prepare(initiativeCreateSpec, form({ ...minimal, risks: `ok\n${'x'.repeat(501)}` }));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.state.fieldErrors.risks).toBeDefined();
    expect(initiativeFieldOf('alternatives.3')).toBe('alternatives');
    expect(initiativeFieldOf('evidence.2.source')).toBe('evidence');
    expect(initiativeFieldOf('leadId')).toBe('leadId');
  });

  it('modifica: versione dalla pagina, campi vuoti azzerati', () => {
    const ok = prepare(initiativeUpdateSpec, form({ ...minimal, expectedVersion: '4', stopRule: '' }));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.input).toMatchObject({ expectedVersion: 4, stopRule: '' });
    expect(prepare(initiativeUpdateSpec, form({ ...minimal, expectedVersion: 'x' })).ok).toBe(false);
  });
});

describe('cambio di stato', () => {
  it('consuntivo solo per chiudere, con il costo in formato italiano', () => {
    const close = prepare(
      initiativeTransitionSpec,
      form({ to: 'COMPLETED', expectedVersion: '6', 'report.outcome': 'goal_met', 'report.actualCostEur': '1.800', 'report.decision': 'stop', 'report.report': 'Fatto' }),
    );
    expect(close.ok).toBe(true);
    if (close.ok) expect(close.input).toEqual({ to: 'COMPLETED', expectedVersion: 6, report: { outcome: 'goal_met', actualCostEur: '1800', decision: 'stop', report: 'Fatto' } });
    const move = prepare(initiativeTransitionSpec, form({ to: 'PROPOSED', expectedVersion: '1', 'report.outcome': 'goal_met' }));
    expect(move.ok).toBe(true);
    if (move.ok) expect(move.input).toEqual({ to: 'PROPOSED', expectedVersion: 1 });
  });

  it('il motivo si manda solo se scritto (l\'API lo chiede dove serve)', () => {
    const cancel = prepare(initiativeTransitionSpec, form({ to: 'CANCELLED', expectedVersion: '2', reason: 'Non serve più' }));
    expect(cancel.ok && cancel.input).toMatchObject({ reason: 'Non serve più' });
  });
});

describe('tetti nella policy', () => {
  it('i due comandi con il numero, il motivo e le evidenze', () => {
    const daily = prepare(dailyInitiativeCapSpec, form({ expectedVersion: '3', cap: '2', reason: 'Meno rumore', evidence: '' }));
    expect(daily.ok && daily.input).toMatchObject({ expectedVersion: 3, command: { kind: 'set_daily_initiative_cap', cap: 2 } });
    const research = prepare(concurrentResearchCapSpec, form({ expectedVersion: '3', cap: '11', reason: 'Di più' }));
    expect(research.ok).toBe(false);
    if (!research.ok) expect(research.state.fieldErrors.cap).toBeDefined();
  });
});

describe('modulo del diario', () => {
  it('nota: solo tipo e testo, gli altri campi non si mandano', () => {
    const ok = prepare(initiativeJournalSpec, form({ kind: 'note', text: 'Avviato', source: 'x', amountEur: '10' }));
    expect(ok).toEqual({ ok: true, input: { kind: 'note', text: 'Avviato' } });
  });

  it('risultato: fonte e certezza obbligatorie', () => {
    const ok = prepare(initiativeJournalSpec, form({ kind: 'finding', text: 'Più veloce', source: 'Prova', certainty: 'fact' }));
    expect(ok).toEqual({ ok: true, input: { kind: 'finding', text: 'Più veloce', source: 'Prova', certainty: 'fact' } });
    const missing = prepare(initiativeJournalSpec, form({ kind: 'finding', text: 'Più veloce', source: '', certainty: '' }));
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(Object.keys(missing.state.fieldErrors).sort()).toEqual(['certainty', 'source']);
  });

  it('spesa: importo in formato italiano, maggiore di zero, con il giorno', () => {
    const ok = prepare(initiativeJournalSpec, form({ kind: 'expense', text: 'Licenza', amountEur: '1.234,50', spentOn: '2026-11-20' }));
    expect(ok).toEqual({ ok: true, input: { kind: 'expense', text: 'Licenza', amountEur: '1234.50', spentOn: '2026-11-20' } });
    const zero = prepare(initiativeJournalSpec, form({ kind: 'expense', text: 'Licenza', amountEur: '0,00', spentOn: '' }));
    expect(zero.ok).toBe(false);
    if (!zero.ok) expect(Object.keys(zero.state.fieldErrors).sort()).toEqual(['amountEur', 'spentOn']);
  });

  it('tipo mancante o storno scritto a mano: errore sul tipo', () => {
    for (const kind of ['', 'expense_reversal']) {
      const result = prepare(initiativeJournalSpec, form({ kind, text: 'x' }));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.state.fieldErrors.kind).toBeDefined();
    }
  });

  it('testo oltre il tetto e storno senza motivo: errore sul campo', () => {
    const long = prepare(initiativeJournalSpec, form({ kind: 'note', text: 'x'.repeat(2001) }));
    expect(long.ok).toBe(false);
    if (!long.ok) expect(long.state.fieldErrors.text).toBeDefined();
    const reason = prepare(initiativeJournalReversalSpec, form({ reason: '  ' }));
    expect(reason.ok).toBe(false);
    if (!reason.ok) expect(reason.state.fieldErrors.reason).toBeDefined();
    expect(prepare(initiativeJournalReversalSpec, form({ reason: 'Doppione' }))).toEqual({ ok: true, input: { reason: 'Doppione' } });
  });
});
