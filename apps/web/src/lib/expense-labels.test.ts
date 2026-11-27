import type { ExpenseClassificationBatchResponse, ExpenseSummaryResponse } from '@iconweave/contracts';
import { EXPENSE_CLASSIFICATION_BLOCKERS, EXPENSE_CLASSIFICATION_STATES, EXPENSE_ORIGINS, MANUAL_EXPENSE_PAYMENT_BLOCKERS } from '@iconweave/contracts';
import { describe, expect, it } from 'vitest';
import {
  BANK_FEES_NOTE,
  batchClassificationState,
  batchMovementLabel,
  movementKindLabel,
  originFilterNote,
  selectShownMovements,
  selectShownNotice,
  batchSelectionSummary,
  batchTotalsText,
  blockersSentence,
  categoriesNotice,
  categoryFilterNames,
  categoryOptions,
  categoryText,
  CLASSIFICATION_BLOCKER_TEXT,
  CLASSIFICATION_STATE,
  classificationActions,
  classificationVersionText,
  EXPENSE_ORIGIN_LABEL,
  exclusionTexts,
  expenseBandColumns,
  expenseConflictEsito,
  expenseOutcome,
  expensePeriodTitle,
  lineHref,
  lineOriginLabel,
  MANUAL_PAYMENT_BLOCKER_TEXT,
  otherCurrenciesText,
  readBlockers,
} from './expense-labels';
import { formatAmount } from './format';

// Spese (puntata 59) in parole. Dati inventati.

const ID = '00000000-0000-4000-8000-000000000001';

const categories = {
  items: [
    { id: ID, name: 'Software', firstSeenAt: '2026-11-01T08:00:00Z', lastSeenAt: '2026-11-26T08:00:00Z', missingSince: null, selectable: true },
    { id: 'x', name: 'Vecchia', firstSeenAt: '2026-01-01T08:00:00Z', lastSeenAt: '2026-02-01T08:00:00Z', missingSince: '2026-03-01T08:00:00Z', selectable: false },
  ],
  documentOnly: ['Ammortamenti', 'Software'],
  lastReadAt: '2026-11-26T08:00:00Z',
  operation: 'fic.received_document_categories.list' as const,
  agentKey: 'cfo' as const,
  resource: 'fic:azienda-configurata' as const,
};

describe('origini e categorie', () => {
  it('ogni origine ha un nome; la nota di credito si dice tale', () => {
    for (const origin of EXPENSE_ORIGINS) expect(EXPENSE_ORIGIN_LABEL[origin].label).toBeTruthy();
    expect(lineOriginLabel({ origin: 'invoice', documentType: 'credit_note' })).toBe('Nota di credito ricevuta');
    expect(lineOriginLabel({ origin: 'invoice', documentType: 'invoice' })).toBe('Fattura ricevuta');
    expect(lineOriginLabel({ origin: 'fee', documentType: null })).toBe('Commissione PayPal');
  });

  it('le commissioni sono quelle che PayPal separa dal pagamento; quelle della banca sono uscite come le altre', () => {
    expect(EXPENSE_ORIGIN_LABEL.fee.filter).toBe('Commissioni PayPal');
    expect(EXPENSE_ORIGIN_LABEL.fee.text).toContain('PayPal separa dal pagamento');
    expect(EXPENSE_ORIGIN_LABEL.fee.text).not.toMatch(/banca/);
    expect(movementKindLabel('fee')).toBe('Commissione PayPal');
    expect(movementKindLabel('transaction')).toBe('Uscita');
    expect(batchMovementLabel({ bookingDate: '2026-11-15', amount: '-0.65', currency: 'EUR', accountName: 'PayPal', entryKind: 'fee' })).toMatch(/^Commissione PayPal del /);
    const note = originFilterNote('fee');
    expect(note).toContain('Commissioni PayPal');
    expect(note).toContain(BANK_FEES_NOTE);
    expect(BANK_FEES_NOTE).toContain('Da classificare');
    expect(BANK_FEES_NOTE).toContain('Uscite senza fattura');
    expect(originFilterNote('bank')).not.toContain(BANK_FEES_NOTE);
    expect(originFilterNote(undefined)).toBeNull();
    expect(originFilterNote('altro')).toBeNull();
  });

  it('ogni riga porta alla sua scheda d’origine', () => {
    expect(lineHref({ origin: 'invoice', sourceId: 'a/b' }).href).toBe('/fatture/a%2Fb');
    expect(lineHref({ origin: 'bank', sourceId: ID }).href).toBe(`/banca/movimenti/${ID}`);
    expect(lineHref({ origin: 'fee', sourceId: ID }).href).toBe(`/banca/movimenti/${ID}`);
    expect(lineHref({ origin: 'manual', sourceId: ID }).href).toBe(`/spese/${ID}`);
  });

  it('senza categoria: «Da classificare»', () => {
    expect(categoryText(null)).toBe('Da classificare');
    expect(categoryText('Software')).toBe('Software');
  });

  it('si scelgono solo le categorie presenti; il filtro ha anche quelle dei soli documenti, senza doppioni', () => {
    expect(categoryOptions(categories)).toEqual([{ value: ID, label: 'Software' }]);
    expect(categoryFilterNames(categories)).toEqual(['Ammortamenti', 'Software', 'Vecchia']);
  });

  it('l’avviso delle categorie non lette dice che cosa concedere e dove', () => {
    expect(categoriesNotice(categories)).toBeNull();
    const text = categoriesNotice({ ...categories, items: [], lastReadAt: null });
    expect(text).toContain('fic.received_document_categories.list');
    expect(text).toContain('cfo');
    expect(text).toContain('fic:azienda-configurata');
    expect(text).toContain('Impostazioni · Agenti');
    expect(categoriesNotice({ ...categories, lastReadAt: null })).not.toBeNull();
  });
});

describe('totali ed esclusioni', () => {
  it('le esclusioni in parole, una frase ciascuna', () => {
    expect(exclusionTexts({ reversedDocuments: 0, missingDocuments: 0, droppedMovements: 0 })).toEqual([]);
    const texts = exclusionTexts({ reversedDocuments: 1, missingDocuments: 2, droppedMovements: 3 });
    expect(texts).toHaveLength(3);
    expect(texts[0]).toMatch(/^1 documento stornato/);
    expect(texts[1]).toMatch(/^2 documenti non più presenti/);
    expect(texts[2]).toMatch(/^3 movimenti lasciati fuori/);
  });

  it('le altre valute a parte, mai sommate', () => {
    expect(otherCurrenciesText([])).toBeNull();
    expect(otherCurrenciesText([{ currency: 'USD', count: 1, total: '50.00' }])).toMatch(/1 spesa in USD.*mai sommate/);
  });
});

describe('periodo e fascia', () => {
  const summary: ExpenseSummaryResponse = {
    year: 2026,
    months: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      count: index === 1 ? 2 : 0,
      total: index === 1 ? '100.00' : index === 2 ? '-5.00' : '0.00',
      byCategory: [],
      otherCurrencies: index === 1 ? [{ currency: 'USD', count: 1, total: '3.00' }] : [],
    })),
    totals: { count: 2, netAmount: '0.00', vatAmount: '0.00', total: '95.00', byCategory: [], byOrigin: [], otherCurrencies: [] },
    previousYear: { year: 2025, count: 1, total: '10.00' },
    nextYear: { year: 2027, count: 0, total: '0.00' },
    exclusions: { reversedDocuments: 0, missingDocuments: 0, droppedMovements: 0 },
  };

  it('titolo del periodo', () => {
    expect(expensePeriodTitle(2026, null)).toBe('Spese di tutto il 2026');
    expect(expensePeriodTitle(2026, 2)).toBe('Spese di febbraio 2026');
  });

  it('quattordici colonne con i collegamenti, il mese scelto e le altre valute segnate', () => {
    const columns = expenseBandColumns(summary, 2, (year, month) => `/spese?anno=${year}${month ? `&mese=${month}` : ''}`);
    expect(columns).toHaveLength(14);
    expect(columns[0]).toMatchObject({ side: 'previous', href: '/spese?anno=2025', countText: '1 spesa' });
    expect(columns[2]).toMatchObject({ label: 'Febbraio', current: true, ratio: 1, otherCurrency: true, countText: '2 spese' });
    expect(columns[3]).toMatchObject({ ratio: 0, amountText: `−${formatAmount('5.00')}` });
    expect(columns[13]).toMatchObject({ side: 'next', href: '/spese?anno=2027' });
  });
});

describe('classificazione', () => {
  it('ogni stato e ogni motivo hanno le parole', () => {
    for (const state of EXPENSE_CLASSIFICATION_STATES) expect(CLASSIFICATION_STATE[state].label).toBeTruthy();
    for (const code of EXPENSE_CLASSIFICATION_BLOCKERS) expect(CLASSIFICATION_BLOCKER_TEXT[code]).toBeTruthy();
    for (const code of MANUAL_EXPENSE_PAYMENT_BLOCKERS) expect(MANUAL_PAYMENT_BLOCKER_TEXT[code]).toBeTruthy();
  });

  it('i motivi del corpo d’errore: solo quelli noti, in una frase', () => {
    expect(readBlockers({ blockers: ['MOVEMENT_MATCHED', 'ALTRO', 3] })).toEqual(['MOVEMENT_MATCHED']);
    expect(readBlockers(null)).toEqual([]);
    expect(blockersSentence([])).toBeNull();
    expect(blockersSentence(['MOVEMENT_MATCHED', 'MOVEMENT_IN_TRANSFER'])).toMatch(/^Il movimento è abbinato a una fattura.*; è in un giroconto/);
    expect(blockersSentence(['AMOUNT_MISMATCH'], true)).toBe('Il movimento ha un importo diverso da quello della spesa.');
  });

  it('comandi ammessi dallo stato', () => {
    expect(classificationActions({ state: 'unclassified' })).toEqual({ classify: true, cancel: false });
    expect(classificationActions({ state: 'expense' })).toEqual({ classify: false, cancel: true });
    expect(classificationActions({ state: 'not_expense' })).toEqual({ classify: false, cancel: true });
    expect(classificationActions({ state: 'not_classifiable' })).toEqual({ classify: false, cancel: false });
  });

  it('versioni della storia in parole', () => {
    expect(classificationVersionText({ kind: 'expense', categoryName: 'Software', note: 'Canone', reason: null })).toBe('Spesa, categoria Software. Nota: Canone');
    expect(classificationVersionText({ kind: 'not_expense', categoryName: null, note: null, reason: 'Prelievo' })).toBe('Non è una spesa. Motivo: Prelievo');
    expect(classificationVersionText({ kind: 'cancelled', categoryName: null, note: null, reason: 'Errore' })).toMatch(/torna da classificare.*Errore/);
  });
});

describe('esiti', () => {
  it('solo gli esiti noti; i conflitti ricaricano la pagina', () => {
    expect(expenseOutcome('classificata')?.tone).toBe('success');
    expect(expenseOutcome('spesa-in-conflitto')?.tone).toBe('error');
    expect(expenseOutcome('__proto__')).toBeNull();
    expect(expenseOutcome(undefined)).toBeNull();
    expect(expenseConflictEsito(409, 'EXPENSE_CLASSIFICATION_VERSION_CONFLICT')).toBe('spesa-in-conflitto');
    expect(expenseConflictEsito(409, 'EXPENSE_ALREADY_CANCELLED')).toBe('gia-annullata');
    expect(expenseConflictEsito(404, 'NOT_FOUND')).toBe('spesa-non-trovata');
    expect(expenseConflictEsito(422, 'EXPENSE_NOT_CLASSIFIABLE')).toBeNull();
  });
});

describe('in blocco', () => {
  it('somma in centesimi esatti, per valuta, l’euro per primo', () => {
    const summary = batchSelectionSummary([
      { amount: '-0.10', currency: 'EUR' },
      { amount: '-0.20', currency: 'EUR' },
      { amount: '-5.00', currency: 'USD' },
    ]);
    expect(summary).toEqual({ count: 3, totals: [{ currency: 'EUR', amount: '-0.30' }, { currency: 'USD', amount: '-5.00' }] });
    expect(batchTotalsText([])).toBe(formatAmount('0.00'));
  });

  it('esito riga per riga con il rimando al movimento', () => {
    const response: ExpenseClassificationBatchResponse = {
      results: [
        { index: 0, transactionId: 'a', ok: true, version: 1, code: null, message: null, field: null, blockers: [] },
        { index: 1, transactionId: 'b', ok: false, version: null, code: 'EXPENSE_NOT_CLASSIFIABLE', message: 'x', field: null, blockers: ['MOVEMENT_MATCHED'] },
        { index: 2, transactionId: 'c', ok: false, version: null, code: 'EXPENSE_ALREADY_CLASSIFIED', message: 'x', field: null, blockers: [] },
      ],
      succeeded: 1,
      failed: 2,
    };
    const state = batchClassificationState('expense', response, { a: 'Uscita A' });
    expect(state.status).toBe('success');
    expect(state.message).toBe('1 classificata, 2 non riuscite.');
    expect(state.results?.[0]).toMatchObject({ tone: 'success', title: 'Uscita A', href: '/banca/movimenti/a' });
    expect(state.results?.[1]?.text).toMatch(/abbinato a una fattura/);
    expect(state.results?.[2]).toMatchObject({ title: 'Movimento 3', tone: 'error' });
    expect(batchClassificationState('not_expense', { results: [], succeeded: 0, failed: 0 }, {}).status).toBe('error');
  });
});

describe('nessuna regola sceglie la categoria', () => {
  it('nessun testo dice che una regola o un modello sceglie o propone una categoria', async () => {
    const { readFileSync } = await import('node:fs');
    const text = readFileSync(new URL('./expense-labels.ts', import.meta.url), 'utf8');
    expect(text).not.toMatch(/categoria (proposta|suggerita|scelta) (dal|da un) (modello|sistema|codice)/i);
  });
});

describe('seleziona tutte quelle mostrate', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, index) => ({ id: `m${index}` }));

  it('sotto il tetto spunta tutte le uscite mostrate, nell’ordine dell’elenco, senza avviso', () => {
    const picked = selectShownMovements(rows(3), 50);
    expect(picked).toEqual({ ids: ['m0', 'm1', 'm2'], shown: 3, capped: false });
    expect(selectShownNotice(picked, 50)).toBeNull();
    expect(selectShownMovements(rows(50), 50).capped).toBe(false);
    expect(selectShownMovements([], 50)).toEqual({ ids: [], shown: 0, capped: false });
  });

  it('oltre il tetto ne spunta 50, le prime, e lo dice in parole', () => {
    const picked = selectShownMovements(rows(71), 50);
    expect(picked.ids).toHaveLength(50);
    expect(picked.ids[0]).toBe('m0');
    expect(picked.ids[49]).toBe('m49');
    expect(picked.capped).toBe(true);
    const notice = selectShownNotice(picked, 50);
    expect(notice).toContain('71');
    expect(notice).toContain('prime 50');
  });
});
