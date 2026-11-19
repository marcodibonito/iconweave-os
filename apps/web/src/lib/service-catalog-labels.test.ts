import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { serviceItemCreateSpec, serviceItemUpdateSpec } from './service-catalog-forms';
import { activeConfirm, activeLabel, isLocked, lockedNote, quantityText, serviceItemHref, unitLabel, UNIT_OPTIONS } from './service-catalog-labels';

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
      form({ code: 'WEB-ECOM', description: 'Sito e-commerce', unitAmount: '1.250,00', currency: 'EUR', unit: 'forfait', notes: '' }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.unitAmount).toBe('1250.00');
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
});
