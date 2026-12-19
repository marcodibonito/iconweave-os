import { EXPENSE_BATCH_MAX, EXPENSE_GROUP_SELECTION_MAX, EXPENSE_SIGNAL_KINDS, type ExpenseClassificationBatchResponse } from '@iconweave/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DEMO_EXPENSE_GROUP, DEMO_EXPENSE_GROUP_EMPTY, DEMO_EXPENSE_GROUPS } from '../app/anteprima-stile/expense-group-preview-data';
import type { ApiWrite } from './api-data';
import { prepare } from './crm-forms';
import { expenseGroupBatchSpec } from './expense-forms';
import { blocksState, classifyInBlocks } from './expense-group-batch';
import { EXPENSE_SIGNAL, precedentText, readLimitsNotes, signalConfirmLines, signalCountsText, signalDetail, signalsNote } from './expense-group-labels';
import { expenseGroupFilters } from './expense-params';
import { apiListQuery, readListParams } from './list-params';
import { UNCLASSIFIED_HREF } from './management-accounts-labels';

// Uscite a gruppi (puntata 99): blocchi, moduli, filtri e parole.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ids = (count: number) => Array.from({ length: count }, (_, n) => uuid(n + 1));
type Write = ApiWrite<ExpenseClassificationBatchResponse>;
const ok = (block: readonly string[]): Write => ({
  ok: true,
  data: {
    results: block.map((transactionId, index) => ({ index, transactionId, ok: true, version: 1, code: null, message: null, field: null, blockers: [] })),
    succeeded: block.length,
    failed: 0,
  },
});
const broken = (status?: number): Write => ({ ok: false, state: { status: 'error', fieldErrors: {}, formError: 'Servizio non raggiungibile.' }, ...(status ? { status } : {}) });

const form = (count: number, fields: Record<string, string>) => {
  const data = new FormData();
  for (const id of ids(count)) data.append('movimento', id);
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe('blocchi da 50', () => {
  it('120 uscite ⇒ tre blocchi consecutivi, uno dopo l’altro, esiti uniti in ordine', async () => {
    let running = 0;
    const sizes: number[] = [];
    const outcome = await classifyInBlocks(ids(120), async (block) => {
      expect(running++).toBe(0);
      sizes.push(block.length);
      await Promise.resolve();
      running--;
      return ok(block);
    });
    expect(sizes).toEqual([50, 50, 20]);
    expect(outcome.results.map((item) => item.transactionId)).toEqual(ids(120));
    expect(outcome.results.map((item) => item.index)).toEqual(ids(120).map((_, n) => n));
    const state = blocksState('expense', outcome, {});
    expect(state.status).toBe('success');
    expect(state.results).toHaveLength(120);
  });

  it('un blocco che non risponde ferma il giro: andate, esito non noto e non inviate, nessun nuovo tentativo', async () => {
    const send = vi.fn(async (block: readonly string[]): Promise<Write> => (block[0] === uuid(51) ? broken(503) : ok(block)));
    const outcome = await classifyInBlocks(ids(130), send);
    expect(send).toHaveBeenCalledTimes(2);
    expect([outcome.results.length, outcome.unknown.length, outcome.notSent.length]).toEqual([50, 50, 30]);
    const state = blocksState('expense', outcome, {});
    expect(state.status).toBe('error');
    expect(state.formError).toContain('50 uscite classificate');
    expect(state.formError).toContain('50 uscite dall’esito non noto');
    expect(state.formError).toContain('30 uscite non inviate');
    expect(state.results).toHaveLength(130);
  });

  it('un blocco rifiutato (4xx) non ha fatto nulla: le sue uscite sono «non inviate»', async () => {
    const later = await classifyInBlocks(ids(60), async (block) => (block.length === 50 ? ok(block) : broken(422)));
    expect(blocksState('expense', later, {}).formError).toContain('10 uscite non inviate');
    expect(blocksState('expense', later, {}).formError).not.toContain('non noto');
    const first = await classifyInBlocks(ids(60), async () => broken(422));
    expect(blocksState('expense', first, {})).toEqual({ status: 'error', fieldErrors: {}, formError: 'Servizio non raggiungibile.' });
  });
});

describe('modulo del gruppo', () => {
  it('fino a 200 uscite, senza doppioni; oltre ⇒ errore', () => {
    const good = prepare(expenseGroupBatchSpec, form(EXPENSE_GROUP_SELECTION_MAX, { outcome: 'not_expense', reason: 'Motivo' }));
    expect(good.ok && good.input.transactionIds.length).toBe(EXPENSE_GROUP_SELECTION_MAX);
    const doubled = form(2, { outcome: 'not_expense', reason: 'Motivo' });
    doubled.append('movimento', uuid(1));
    const single = prepare(expenseGroupBatchSpec, doubled);
    expect(single.ok && single.input.transactionIds).toEqual(ids(2));
    expect(prepare(expenseGroupBatchSpec, form(EXPENSE_GROUP_SELECTION_MAX + 1, { outcome: 'not_expense', reason: 'Motivo' })).ok).toBe(false);
  });

  it('nessuna uscita, motivo o categoria mancanti, identificativo rotto oltre il primo blocco ⇒ errore', () => {
    expect(prepare(expenseGroupBatchSpec, form(0, { outcome: 'not_expense', reason: 'Motivo' })).ok).toBe(false);
    const noReason = prepare(expenseGroupBatchSpec, form(3, { outcome: 'not_expense', reason: '' }));
    expect(!noReason.ok && noReason.state.fieldErrors.reason).toBeTruthy();
    const noCategory = prepare(expenseGroupBatchSpec, form(3, { outcome: 'expense', categoryId: '' }));
    expect(!noCategory.ok && noCategory.state.fieldErrors.categoryId).toBeTruthy();
    const bad = form(EXPENSE_BATCH_MAX + 1, { outcome: 'not_expense', reason: 'Motivo' });
    bad.append('movimento', 'non-un-id');
    expect(prepare(expenseGroupBatchSpec, bad).ok).toBe(false);
  });
});

describe('filtri e rimandi', () => {
  it('conto, tipo e segnale arrivano all’API; valori ignoti no; mai la ricerca', () => {
    const query = (raw: Record<string, string>) => {
      const filters = expenseGroupFilters(raw);
      const params = readListParams(raw, filters);
      params.q = '';
      return apiListQuery(params, filters);
    };
    const full = query({ conto: uuid(1), tipo: 'fee', segnale: 'none', q: 'testo' });
    expect(full).toContain(`accountId=${uuid(1)}`);
    expect(full).toContain('entryKind=fee');
    expect(full).toContain('signal=none');
    expect(full).not.toContain('q=');
    expect(query({ segnale: 'ALTRO' })).not.toContain('signal');
    expect(UNCLASSIFIED_HREF).toBe('/spese/da-classificare/gruppi');
  });
});

describe('parole dei segnali', () => {
  it('ogni segnale ha etichetta, spiegazione e un rimando interno; nessuno afferma che l’uscita «è» altro', () => {
    for (const kind of EXPENSE_SIGNAL_KINDS) {
      expect(EXPENSE_SIGNAL[kind].label).toMatch(/^Sembra|da controllare$/);
      expect(EXPENSE_SIGNAL[kind].label).not.toMatch(/(^| )è /i);
    }
    const hrefs = DEMO_EXPENSE_GROUP.items.flatMap((row) => (row.signal ? [signalDetail(row.signal).href] : []));
    expect(hrefs[0]).toBe('/banca/giroconti');
    expect(hrefs[1]).toMatch(/^\/fatture\/0/);
    expect(hrefs[3]).toContain('fornitore=');
  });

  it('conteggi solo se ci sono, e le soglie dette proposte', () => {
    expect(signalCountsText(DEMO_EXPENSE_GROUPS.items[0] as never)).toEqual(['60 senza segnali']);
    expect(signalCountsText(DEMO_EXPENSE_GROUPS.items[1] as never)).toEqual(['11 sembrano giroconti', '1 senza segnali']);
    expect(signalsNote(DEMO_EXPENSE_GROUPS)).toContain('valori proposti');
    expect(readLimitsNotes(DEMO_EXPENSE_GROUPS)).toEqual([]);
    expect(readLimitsNotes({ truncated: true, partialEvidence: true, movementLimit: 5000 })).toHaveLength(2);
  });

  it('precedente: categoria, quante per esito, categoria sparita detta', () => {
    const now = precedentText(DEMO_EXPENSE_GROUP.group.precedent as never);
    expect(now.last).toContain('«Software»');
    expect(now.counts).toContain('2 spese, 1 non spesa');
    expect(precedentText(DEMO_EXPENSE_GROUP_EMPTY.group.precedent as never).last).toContain('non c’è più in Fatture in Cloud');
  });

  it('conferma: come spesa avverte del doppio conteggio, come non spesa di quelle senza segnali', () => {
    const picked = [{ signal: 'IN_RECEIVED_INVOICE' as const }, { signal: 'TRANSFER_CANDIDATE' as const }, { signal: null }];
    const expense = signalConfirmLines(picked, 'expense');
    expect(expense[0]).toContain('2 su 3 hanno un segnale');
    expect(expense[0]).toContain('lo conta due volte');
    expect(expense).toHaveLength(3);
    expect(signalConfirmLines([{ signal: null }], 'expense')).toEqual([]);
    expect(signalConfirmLines(picked, 'not_expense').at(-1)).toContain('1 non ha segnali');
  });
});
