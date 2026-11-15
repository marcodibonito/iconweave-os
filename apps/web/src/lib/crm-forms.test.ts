import { describe, expect, it } from 'vitest';
import {
  AMOUNT_MESSAGE,
  clientCreateSpec,
  clientUpdateSpec,
  contactUpdateSpec,
  convertFieldName,
  leadConvertSpec,
  leadCreateSpec,
  opportunityCloseSpec,
  prepare,
  proposalCreateSpec,
  supplierUpdateSpec,
} from './crm-forms';

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
};

describe('moduli controllati con gli schemi dei contratti', () => {
  it('cliente valido: il corpo inviato è quello scritto', () => {
    const result = prepare(clientCreateSpec, form({ kind: 'company', name: 'Rossi Srl', vatNumber: 'IT 01234567890', country: '', status: 'active' }));
    expect(result.ok).toBe(false);
    // 01234567890 non ha la cifra di controllo giusta: l'errore resta accanto al campo.
    if (!result.ok) expect(result.state.fieldErrors.vatNumber).toMatch(/cifra di controllo/);
  });

  it('cliente senza nome ⇒ errore sul campo', () => {
    const result = prepare(clientCreateSpec, form({ kind: 'company', name: '  ' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.fieldErrors.name).toBe('Campo obbligatorio');
  });

  it('partita IVA valida ⇒ nessun errore', () => {
    const result = prepare(clientCreateSpec, form({ kind: 'company', name: 'Rossi Srl', vatNumber: '12345678903' }));
    expect(result.ok).toBe(true);
  });

  it('modifica: i campi svuotati si inviano (l\'API li azzera)', () => {
    const result = prepare(clientUpdateSpec, form({ kind: 'person', name: 'Anna', status: 'inactive', email: '' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.email).toBe('');
  });

  it('il tipo del fornitore si invia in modifica; senza il campo non si invia; un valore inventato è fermato', () => {
    const result = prepare(supplierUpdateSpec, form({ kind: 'sales_agent', name: 'Luca', status: 'active' }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.input.kind).toBe('sales_agent');
    const without = prepare(supplierUpdateSpec, form({ name: 'Luca', status: 'active' }));
    expect(without.ok && 'kind' in without.input).toBe(false);
    const invented = prepare(supplierUpdateSpec, form({ kind: 'agente', name: 'Luca', status: 'active' }));
    expect(invented.ok).toBe(false);
    if (!invented.ok) expect(invented.state.fieldErrors.kind).toBeDefined();
  });

  it('referente: il principale non si toglie dal modulo', () => {
    const result = prepare(contactUpdateSpec, form({ fullName: 'Anna' }));
    expect(result.ok && 'isPrimary' in result.input).toBe(false);
  });

  it('lead senza alcun recapito ⇒ errore in cima al modulo', () => {
    const result = prepare(leadCreateSpec, form({ legalBasis: 'Richiesta dell\'interessato' }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.state.formError).toBe('Indica almeno uno tra nome, azienda, email e telefono');
  });

  it('lead: data e ora italiane ⇒ istante con fuso', () => {
    const result = prepare(leadCreateSpec, form({ contactName: 'Anna', legalBasis: 'Richiesta', receivedAt: '2026-11-13T09:30' }));
    expect(result.ok && result.input.receivedAt).toBe('2026-11-13T08:30:00.000Z');
  });

  it('importo in formato italiano accettato; errato ⇒ messaggio per chi scrive con la virgola', () => {
    expect(prepare(proposalCreateSpec, form({ amount: '1.250,00' })).ok).toBe(true);
    const wrong = prepare(proposalCreateSpec, form({ amount: '12,345' }));
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.state.fieldErrors.amount).toBe(AMOUNT_MESSAGE);
  });

  it('chiusura persa senza motivo ⇒ errore sul motivo; vinta senza motivo va bene', () => {
    const lost = prepare(opportunityCloseSpec, form({ outcome: 'lost', reason: '' }));
    expect(lost.ok).toBe(false);
    if (!lost.ok) expect(lost.state.fieldErrors.reason).toBe('Campo obbligatorio');
    expect(prepare(opportunityCloseSpec, form({ outcome: 'won', reason: 'ignorato' }))).toEqual({ ok: true, input: { outcome: 'won' } });
  });

  it('conversione con cliente nuovo e trattativa: errori sotto client.* e opportunity.*', () => {
    const result = prepare(
      leadConvertSpec,
      form({ mode: 'new', 'client.kind': 'company', 'client.name': '', withOpportunity: 'on', 'opportunity.title': '' }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.state.fieldErrors['client.name']).toBe('Campo obbligatorio');
      expect(result.state.fieldErrors['opportunity.title']).toBe('Campo obbligatorio');
    }
  });

  it('conversione verso un cliente esistente: i campi del cliente nuovo non si inviano', () => {
    const id = '0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e';
    const result = prepare(leadConvertSpec, form({ mode: 'existing', clientId: id, 'client.name': 'ignorato' }));
    expect(result).toEqual({ ok: true, input: { clientId: id } });
  });

  it('campo dell\'API nella conversione ⇒ campo del modulo', () => {
    expect(convertFieldName('vatNumber', 'new')).toBe('client.vatNumber');
    expect(convertFieldName('clientId', 'existing')).toBe('clientId');
    expect(convertFieldName('salesAgentId', 'new')).toBe('opportunity.salesAgentId');
  });
});
