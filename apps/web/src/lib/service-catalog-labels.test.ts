import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { serviceItemCreateSpec, serviceItemUpdateSpec } from './service-catalog-forms';
import { VAT_RATE_REQUIRED_MESSAGE } from './vat-labels';
import {
  activeConfirm,
  activeLabel,
  isKindFilter,
  isLocked,
  KIND_OPTIONS,
  kindLabel,
  kindMissingNote,
  lockedNote,
  proposalItemKindLabel,
  quantityText,
  SERVICE_KIND_REQUIRED_MESSAGE,
  serviceItemHref,
  unitLabel,
  UNIT_OPTIONS,
} from './service-catalog-labels';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('listino in parole', () => {
  it('unità, quantità con l’unità al singolare e al plurale', () => {
    expect(unitLabel('mese')).toBe('Al mese');
    expect(unitLabel('sconosciuta')).toBe('sconosciuta');
    expect(quantityText('1.00', 'ora')).toBe('1 ora');
    expect(quantityText('1.50', 'ora')).toBe('1,5 ore');
    expect(quantityText('12.00', 'mese')).toBe('12 mesi');
    expect(UNIT_OPTIONS.map((option) => option.value)).toEqual(['forfait', 'ora', 'giorno', 'mese', 'anno', 'pezzo']);
  });

  it('voce usata ⇒ bloccata, con la spiegazione; non usata ⇒ nessuna nota', () => {
    expect(isLocked({ usedInProposalItems: 0 })).toBe(false);
    expect(lockedNote({ usedInProposalItems: 0 })).toBeNull();
    expect(isLocked({ usedInProposalItems: 2 })).toBe(true);
    expect(lockedNote({ usedInProposalItems: 2 })).toContain('2 righe d’offerta');
    expect(lockedNote({ usedInProposalItems: 1 })).toContain('codice, importo, valuta e unità');
  });

  it('stato e conferma di disattivazione e riattivazione', () => {
    expect(activeLabel(true).label).toBe('Attiva');
    expect(activeLabel(false).label).toBe('Non attiva');
    expect(activeConfirm({ code: 'WEB', active: true }).label).toBe('Disattiva');
    expect(activeConfirm({ code: 'WEB', active: false }).title).toContain('Riattivare la voce WEB');
    expect(serviceItemHref('a/b')).toBe('/crm/listino/a%2Fb');
  });
});

describe('moduli del listino', () => {
  it('nuova voce: importo in formato italiano, schema dei contratti', () => {
    const result = prepare(
      serviceItemCreateSpec,
      form({ code: 'WEB-ECOM', description: 'Sito e-commerce', unitAmount: '1.250,00', currency: 'EUR', unit: 'forfait', kind: 'work', vatRate: '22', notes: '' }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.unitAmount).toBe('1250.00');
    if (result.ok) expect(result.input.kind).toBe('work');
  });

  it('nuova voce senza codice ⇒ errore sul codice', () => {
    const result = prepare(serviceItemCreateSpec, form({ code: '', description: 'X', unitAmount: '10', currency: 'EUR', unit: 'ora' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.code).toBeDefined();
  });

  it('modifica di una voce bloccata: codice, importo, valuta e unità non si mandano', () => {
    const result = prepare(serviceItemUpdateSpec, form({ locked: 'true', code: 'ALTRO', unitAmount: '1', description: 'Nuova descrizione', notes: '' }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.input).not.toHaveProperty('code');
      expect(result.input).not.toHaveProperty('unitAmount');
      expect(result.input).not.toHaveProperty('currency');
      expect(result.input).not.toHaveProperty('unit');
      expect(result.input.description).toBe('Nuova descrizione');
    }
  });

  it('nuova voce senza tipo ⇒ errore sul campo «Tipo», prima di inviare', () => {
    const result = prepare(serviceItemCreateSpec, form({ code: 'WEB', description: 'X', unitAmount: '10', currency: 'EUR', unit: 'ora', kind: '' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.kind).toBe(SERVICE_KIND_REQUIRED_MESSAGE);
  });

  it('modifica: il tipo si manda se scelto, anche su una voce bloccata; vuoto ⇒ non si manda', () => {
    const locked = prepare(serviceItemUpdateSpec, form({ locked: 'true', description: 'D', kind: 'product', notes: '' }));
    expect(locked.ok).toBe(true);
    if (locked.ok) expect(locked.input.kind).toBe('product');
    const empty = prepare(serviceItemUpdateSpec, form({ locked: 'true', description: 'D', kind: '', notes: '' }));
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.input).not.toHaveProperty('kind');
  });
});

describe('IVA nei moduli del listino (migrazione 0035)', () => {
  const base = { code: 'WEB', description: 'X', unitAmount: '10', currency: 'EUR', unit: 'ora', kind: 'work', notes: '' };

  it('nuova voce senza aliquota ⇒ errore sul campo, prima di inviare', () => {
    const result = prepare(serviceItemCreateSpec, form({ ...base, vatRate: '' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.vatRate).toBe(VAT_RATE_REQUIRED_MESSAGE);
  });

  it('aliquota 0: la natura si manda ed è obbligatoria; con 22 la natura del modulo non si manda', () => {
    const exempt = prepare(serviceItemCreateSpec, form({ ...base, vatRate: '0', vatNature: 'N4' }));
    expect(exempt.ok).toBe(true);
    if (exempt.ok) expect(exempt.input).toMatchObject({ vatRate: '0', vatNature: 'N4' });
    const ordinary = prepare(serviceItemCreateSpec, form({ ...base, vatRate: '22', vatNature: 'N4' }));
    expect(ordinary.ok).toBe(true);
    if (ordinary.ok) expect(ordinary.input).toMatchObject({ vatRate: '22', vatNature: null });
    const bad = prepare(serviceItemCreateSpec, form({ ...base, vatRate: '21' }));
    expect(bad.ok).toBe(false);
  });

  it('modifica: l’aliquota si manda anche su una voce bloccata; vuota ⇒ non si manda', () => {
    const locked = prepare(serviceItemUpdateSpec, form({ locked: 'true', description: 'D', vatRate: '10', notes: '' }));
    expect(locked.ok).toBe(true);
    if (locked.ok) expect(locked.input).toMatchObject({ vatRate: '10', vatNature: null });
    const empty = prepare(serviceItemUpdateSpec, form({ locked: 'true', description: 'D', vatRate: '', notes: '' }));
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.input).not.toHaveProperty('vatRate');
  });
});

describe('tipo della voce in parole (migrazione 0032)', () => {
  it('prodotto, lavoro, da indicare evidenziato; filtro e avviso del listino', () => {
    expect(kindLabel('product')).toEqual({ label: 'Prodotto', tone: 'neutral' });
    expect(kindLabel('work')).toEqual({ label: 'Lavoro', tone: 'accent' });
    expect(kindLabel(null)).toEqual({ label: 'Da indicare', tone: 'warning' });
    expect(KIND_OPTIONS.map((option) => option.value)).toEqual(['product', 'work']);
    expect(isKindFilter('missing')).toBe(true);
    expect(isKindFilter('altro')).toBe(false);
    expect(kindMissingNote(0)).toBeNull();
    expect(kindMissingNote(1)).toMatch(/^1 voce del listino non ha ancora il tipo/);
    expect(kindMissingNote(3)).toMatch(/^3 voci del listino non hanno ancora il tipo/);
  });

  it('tipo di una riga d’offerta: della riga, ripreso dal listino, da indicare', () => {
    expect(proposalItemKindLabel({ kind: 'work', kindSource: 'item' })).toMatchObject({ label: 'Lavoro', note: null });
    expect(proposalItemKindLabel({ kind: 'product', kindSource: 'catalog' }).note).toContain('Ripreso dal listino');
    expect(proposalItemKindLabel({ kind: null, kindSource: null })).toMatchObject({ label: 'Da indicare', tone: 'warning' });
  });
});
