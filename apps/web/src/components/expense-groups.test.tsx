import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEMO_EXPENSE_GROUP, DEMO_EXPENSE_GROUP_EMPTY, DEMO_EXPENSE_GROUPS } from '../app/anteprima-stile/expense-group-preview-data';
import { DEMO_CATEGORIES } from '../app/anteprima-stile/expense-preview-data';
import { IN_INVOICE_REASON } from '../lib/expense-group-labels';
import { categoryOptions } from '../lib/expense-labels';
import type { FormState } from '../lib/form-state';
import { fillField } from './expense-batch';
import { GroupIntro, GroupMovements, GroupTable, UnclassifiedTabs } from './expense-groups';

// Uscite a gruppi (puntata 99) rese come testo, con i dati dell'anteprima (inventati).

const action = () => async (): Promise<FormState> => ({ status: 'idle', fieldErrors: {} });
const movements = (data: typeof DEMO_EXPENSE_GROUP) =>
  renderToStaticMarkup(<GroupMovements data={data} categories={categoryOptions(DEMO_CATEGORIES)} expenseAction={action} notExpenseAction={action} />);

const HOSTILE = '<script>alert(1)</script><img src=x onerror=alert(2)> https://esempio.test';

describe('uscite a gruppi', () => {
  it('elenco: numeri dell’API, segnali in parole, precedente e rimando con la chiave', () => {
    const html = renderToStaticMarkup(<GroupTable data={DEMO_EXPENSE_GROUPS} hrefFor={(key) => `/spese/da-classificare/gruppi/${key}`} />);
    expect(html).toContain('ui-card-table');
    expect(html).toContain('60 senza segnali');
    expect(html).toContain('11 sembrano giroconti');
    expect(html).toContain('Servizi bancari');
    expect(html).toContain('Mai decisa');
    expect(html).toContain(`/spese/da-classificare/gruppi/${DEMO_EXPENSE_GROUPS.items[0]?.key}`);
  });

  it('schede delle due viste, con quella attiva', () => {
    const html = renderToStaticMarkup(<UnclassifiedTabs active="groups" />);
    expect(html).toContain('A gruppi');
    expect(html).toContain('href="/spese/da-classificare"');
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it('all’apertura nulla è spuntato né compilato', () => {
    const html = movements(DEMO_EXPENSE_GROUP);
    expect(html.match(/type="checkbox"/g)).toHaveLength(6);
    expect(html).not.toMatch(/checked/);
    expect(html).not.toContain('name="movimento"');
    expect(html).not.toMatch(/<option[^>]*value="0[^>]*selected/);
    expect(html).toMatch(/<textarea[^>]*name="reason"[^>]*><\/textarea>/);
    expect(html).toContain('Nessuna uscita scelta');
  });

  it('pulsanti: senza segnali, già in una fattura, tutte, categoria dell’ultima volta e motivo', () => {
    const html = movements(DEMO_EXPENSE_GROUP);
    expect(html).toContain('Seleziona quelle senza segnali (1)');
    expect(html).toContain('Seleziona quelle già in una fattura (2)');
    expect(html).toContain('Seleziona tutte (6)');
    expect(html).toContain('Usa la categoria dell’ultima volta: Software');
    expect(html).toContain(`Scrivi «${IN_INVOICE_REASON}»`);
    for (const text of ['Sembra un giroconto', 'Sembra già in una fattura', 'Stesso importo di una fattura, da controllare', 'Fornitore con fatture vicine, da controllare', 'Nessun segnale', 'importo uguale all’imponibile', 'l’IVA dei fornitori esteri non passa dalla banca']) {
      expect(html).toContain(text);
    }
  });

  it('senza uscite già in fattura i due aiuti non ci sono; categoria sparita ⇒ nessun pulsante', () => {
    const data = {
      ...DEMO_EXPENSE_GROUP,
      group: { ...DEMO_EXPENSE_GROUP.group, precedent: DEMO_EXPENSE_GROUP_EMPTY.group.precedent },
      items: DEMO_EXPENSE_GROUP.items.filter((row) => row.signal?.kind !== 'IN_RECEIVED_INVOICE'),
    };
    const html = movements(data);
    expect(html).not.toContain('Seleziona quelle già in una fattura');
    expect(html).not.toContain(IN_INVOICE_REASON);
    expect(html).not.toContain('Usa la categoria');
    expect(html).toContain('Qui ci sono 4 uscite su 6');
  });

  it('il pulsante scrive solo nel campo del suo modulo', () => {
    const field = { value: '' };
    const target = { elements: { namedItem: (name: string) => (name === 'reason' ? field : null) } };
    expect(fillField(target, 'reason', IN_INVOICE_REASON)).toBe(true);
    expect(field.value).toBe(IN_INVOICE_REASON);
    expect(fillField(target, 'categoryId', 'x')).toBe(false);
    expect(fillField(null, 'reason', 'x')).toBe(false);
  });

  it('gruppo finito: lo dice e rimanda agli altri, senza moduli', () => {
    const html = movements(DEMO_EXPENSE_GROUP_EMPTY);
    expect(html).toContain('Gruppo finito');
    expect(html).toContain('href="/spese/da-classificare/gruppi"');
    expect(html).not.toContain('<form');
  });

  it('testo ostile in nomi, causali, fatture, fornitori e motivi resta testo', () => {
    const items = DEMO_EXPENSE_GROUP.items.map((row) => ({
      ...row,
      counterpartyName: HOSTILE,
      remittance: HOSTILE,
      signal: row.signal && {
        ...row.signal,
        invoice: row.signal.invoice && { ...row.signal.invoice, number: HOSTILE, supplierName: HOSTILE },
        supplier: row.signal.supplier && { ...row.signal.supplier, name: HOSTILE },
      },
    }));
    const group = {
      ...DEMO_EXPENSE_GROUP.group,
      label: HOSTILE,
      precedent: DEMO_EXPENSE_GROUP.group.precedent && { ...DEMO_EXPENSE_GROUP.group.precedent, outcome: 'not_expense' as const, reason: HOSTILE },
    };
    const data = { ...DEMO_EXPENSE_GROUP, group, items };
    const html =
      movements(data) +
      renderToStaticMarkup(<GroupIntro data={data} />) +
      renderToStaticMarkup(<GroupTable data={{ ...DEMO_EXPENSE_GROUPS, items: [group] }} hrefFor={(key) => `/spese/da-classificare/gruppi/${key}`} />);
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="https://esempio.test');
  });
});
