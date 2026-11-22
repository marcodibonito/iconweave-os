import { describe, expect, it } from 'vitest';
import * as core from '../../core/src/initiative-journal-rules.js';
import {
  INITIATIVE_JOURNAL_KINDS,
  INITIATIVE_JOURNAL_LIMITS,
  INITIATIVE_JOURNAL_OPEN_STATUSES,
  initiativeJournalCreateSchema,
  initiativeJournalListQuerySchema,
  initiativeJournalReversalSchema,
} from '../src/index.js';

// Schemi del diario delle iniziative (migrazione 0044): una forma per tipo (unione discriminata su `kind`), campi del
// tipo obbligatori e quelli degli altri tipi rifiutati, storno solo dal suo indirizzo, copie delle liste di core.

const fields = (result: { success: boolean; error?: { issues: ReadonlyArray<{ path: PropertyKey[] }> } }) =>
  (result.error?.issues ?? []).map((issue) => issue.path.map(String).join('.'));

describe('copie controllate', () => {
  it('liste e tetti uguali a quelli di core', () => {
    expect(INITIATIVE_JOURNAL_KINDS).toEqual(core.INITIATIVE_JOURNAL_KINDS);
    expect(INITIATIVE_JOURNAL_OPEN_STATUSES).toEqual(core.INITIATIVE_JOURNAL_OPEN_STATUSES);
    expect(INITIATIVE_JOURNAL_LIMITS.text).toBe(core.INITIATIVE_JOURNAL_LIMITS.text);
    expect(INITIATIVE_JOURNAL_LIMITS.source).toBe(core.INITIATIVE_JOURNAL_LIMITS.source);
  });
});

describe('nuova voce', () => {
  it('nota: solo il testo, spazi tolti', () => {
    expect(initiativeJournalCreateSchema.parse({ kind: 'note', text: '  Primo colloquio fatto  ' })).toEqual({
      kind: 'note',
      text: 'Primo colloquio fatto',
    });
  });

  it('risultato: fonte e certezza obbligatorie', () => {
    expect(
      initiativeJournalCreateSchema.parse({ kind: 'finding', text: 'Due clienti su tre lo userebbero', source: 'Colloqui', certainty: 'inference' }),
    ).toMatchObject({ source: 'Colloqui', certainty: 'inference' });
    const missing = initiativeJournalCreateSchema.safeParse({ kind: 'finding', text: 'X' });
    expect(fields(missing).sort()).toEqual(['certainty', 'source']);
    expect(fields(initiativeJournalCreateSchema.safeParse({ kind: 'finding', text: 'X', source: 'Y', certainty: 'certo' }))).toEqual(['certainty']);
  });

  it('spesa: importo positivo con al più due decimali e giorno', () => {
    expect(initiativeJournalCreateSchema.parse({ kind: 'expense', text: 'Licenza', amountEur: ' 120.5 ', spentOn: '2026-11-20' })).toEqual({
      kind: 'expense',
      text: 'Licenza',
      amountEur: '120.5',
      spentOn: '2026-11-20',
    });
    for (const amountEur of ['0', '0.00', '-3', '1,50', '1.234', 'abc', '12345678901']) {
      const result = initiativeJournalCreateSchema.safeParse({ kind: 'expense', text: 'X', amountEur, spentOn: '2026-11-20' });
      expect([...new Set(fields(result))], amountEur).toEqual(['amountEur']);
    }
    expect(fields(initiativeJournalCreateSchema.safeParse({ kind: 'expense', text: 'X', amountEur: '5', spentOn: '20/11/2026' }))).toEqual([
      'spentOn',
    ]);
    expect(fields(initiativeJournalCreateSchema.safeParse({ kind: 'expense', text: 'X' })).sort()).toEqual(['amountEur', 'spentOn']);
  });

  it('i campi di un altro tipo sono rifiutati', () => {
    expect(initiativeJournalCreateSchema.safeParse({ kind: 'note', text: 'X', amountEur: '5' }).success).toBe(false);
    expect(initiativeJournalCreateSchema.safeParse({ kind: 'note', text: 'X', source: 'Y' }).success).toBe(false);
    expect(
      initiativeJournalCreateSchema.safeParse({ kind: 'expense', text: 'X', amountEur: '5', spentOn: '2026-11-20', certainty: 'fact' }).success,
    ).toBe(false);
  });

  it('testo obbligatorio e al più 2000 caratteri', () => {
    expect(fields(initiativeJournalCreateSchema.safeParse({ kind: 'note', text: '   ' }))).toEqual(['text']);
    expect(fields(initiativeJournalCreateSchema.safeParse({ kind: 'note', text: 'x'.repeat(2001) }))).toEqual(['text']);
    expect(initiativeJournalCreateSchema.safeParse({ kind: 'note', text: 'x'.repeat(2000) }).success).toBe(true);
  });

  it('tipo sconosciuto o storno ⇒ errore sul tipo', () => {
    for (const kind of ['expense_reversal', 'altro', undefined]) {
      const result = initiativeJournalCreateSchema.safeParse({ kind, text: 'X', amountEur: '5', spentOn: '2026-11-20' });
      expect(fields(result), String(kind)).toEqual(['kind']);
    }
  });
});

describe('storno ed elenco', () => {
  it('storno: solo il motivo, obbligatorio', () => {
    expect(initiativeJournalReversalSchema.parse({ reason: ' Fattura doppia ' })).toEqual({ reason: 'Fattura doppia' });
    expect(initiativeJournalReversalSchema.safeParse({ reason: '' }).success).toBe(false);
    expect(initiativeJournalReversalSchema.safeParse({ reason: 'x'.repeat(501) }).success).toBe(false);
    expect(initiativeJournalReversalSchema.safeParse({ reason: 'X', amountEur: '5' }).success).toBe(false);
  });

  it('elenco: pagine e filtro del tipo, nessuna ricerca', () => {
    expect(initiativeJournalListQuerySchema.parse({})).toEqual({ limit: 50, offset: 0 });
    expect(initiativeJournalListQuerySchema.parse({ kind: 'expense_reversal', limit: '25', offset: '25' })).toEqual({
      kind: 'expense_reversal',
      limit: 25,
      offset: 25,
    });
    expect(initiativeJournalListQuerySchema.safeParse({ kind: 'altro' }).success).toBe(false);
    expect(initiativeJournalListQuerySchema.safeParse({ q: 'x' }).success).toBe(false);
  });
});
