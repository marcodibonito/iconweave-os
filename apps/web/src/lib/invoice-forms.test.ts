import { describe, expect, it } from 'vitest';
import { prepare } from './crm-forms';
import { invoiceLinkSpec } from './invoice-forms';

const CONTRACT = '00000000-0000-4000-8000-000000000011';
const SUBSCRIPTION = '00000000-0000-4000-8000-000000000022';

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('collegamento della fattura a contratto e abbonamento', () => {
  it('invia solo i campi presenti nel modulo', () => {
    expect(prepare(invoiceLinkSpec, form({ contractId: CONTRACT, subscriptionId: SUBSCRIPTION }))).toEqual({
      ok: true,
      input: { contractId: CONTRACT, subscriptionId: SUBSCRIPTION },
    });
    // Fattura ricevuta: il modulo ha solo l'abbonamento (il contratto si collega solo alle emesse)
    expect(prepare(invoiceLinkSpec, form({ subscriptionId: SUBSCRIPTION }))).toEqual({ ok: true, input: { subscriptionId: SUBSCRIPTION } });
  });

  it('la scelta vuota toglie il collegamento (null)', () => {
    expect(prepare(invoiceLinkSpec, form({ contractId: '', subscriptionId: '' }))).toEqual({
      ok: true,
      input: { contractId: null, subscriptionId: null },
    });
  });

  it('un identificativo non valido è un errore accanto al campo', () => {
    const result = prepare(invoiceLinkSpec, form({ contractId: 'non-un-id' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.contractId).toBe('Identificativo non valido');
  });

  it('un modulo senza campi è respinto dallo schema dei contratti', () => {
    const result = prepare(invoiceLinkSpec, form({}));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.formError).toBeTruthy();
  });
});
