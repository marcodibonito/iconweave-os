import { describe, expect, it } from 'vitest';
import { fromApiError, fromSchemaIssues, hasField, UNEXPECTED_MESSAGE } from './form-state';
import { UNREACHABLE_MESSAGE } from './unreachable';

const fields = ['name', 'vatNumber', 'client.vatNumber'];

describe('errori dell\'API ⇒ errori del modulo', () => {
  it('doppione con il campo ⇒ errore accanto al campo', () => {
    const body = { statusCode: 409, code: 'DUPLICATE', message: 'Esiste già un cliente con questa partita IVA.', field: 'vatNumber' };
    expect(fromApiError(409, body, { fields })).toEqual({
      status: 'error',
      fieldErrors: { vatNumber: 'Esiste già un cliente con questa partita IVA.' },
    });
  });

  it('rifiuto con i conteggi ⇒ errore accanto al campo, con codice e soli conteggi numerici', () => {
    const body = {
      statusCode: 409,
      code: 'SUPPLIER_KIND_IN_USE',
      message: 'Resta agente di vendita: ha ancora 1 accordo di provvigione.',
      field: 'kind',
      counts: { agreements: 1, commissions: 0, injected: '<b>x</b>', negative: -1, fraction: 1.5 },
    };
    expect(fromApiError(409, body, { fields: ['kind'] })).toEqual({
      status: 'error',
      fieldErrors: { kind: 'Resta agente di vendita: ha ancora 1 accordo di provvigione.' },
      errorCode: 'SUPPLIER_KIND_IN_USE',
      errorCounts: { agreements: 1, commissions: 0 },
    });
    expect(fromApiError(409, { ...body, counts: 'tre' }, { fields: ['kind'] })).toEqual({
      status: 'error',
      fieldErrors: { kind: body.message },
    });
  });

  it('il campo dell\'API si traduce nel nome del campo del modulo', () => {
    const body = { statusCode: 409, code: 'DUPLICATE', message: 'Doppione.', field: 'vatNumber' };
    const state = fromApiError(409, body, { fields, mapField: (field) => `client.${field}` });
    expect(state.fieldErrors).toEqual({ 'client.vatNumber': 'Doppione.' });
  });

  it('campo che il modulo non mostra ⇒ messaggio in cima', () => {
    const body = { statusCode: 409, code: 'STATE_CONFLICT', message: "L'offerta è sent: può passare solo a accepted.", field: 'status' };
    const state = fromApiError(409, body, { fields });
    expect(state.formError).toBe("L'offerta è sent: può passare solo a accepted.");
    expect(state.fieldErrors).toEqual({});
  });

  it('400 di validazione ⇒ messaggio in cima con i problemi elencati', () => {
    const body = { statusCode: 400, code: 'REQUEST_INVALID', message: 'Richiesta non valida.', issues: ['Il CAP ha 5 cifre'] };
    expect(fromApiError(400, body, { fields })).toEqual({
      status: 'error',
      formError: 'Richiesta non valida.',
      formErrorDetails: ['Il CAP ha 5 cifre'],
      fieldErrors: {},
    });
  });

  it('corpo che non viene dall\'API (proxy, rete) ⇒ servizio non raggiungibile', () => {
    expect(fromApiError(500, undefined, { fields }).formError).toBe(UNREACHABLE_MESSAGE);
    expect(fromApiError(502, 'Bad Gateway', { fields }).formError).toBe(UNREACHABLE_MESSAGE);
  });

  it('500 dell\'API senza codice ⇒ messaggio in italiano, mai quello inglese', () => {
    const state = fromApiError(500, { statusCode: 500, message: 'Internal server error' }, { fields });
    expect(state.formError).toBe(UNEXPECTED_MESSAGE);
  });
});

describe('problemi dello schema ⇒ errori di campo', () => {
  it('percorso annidato, primo messaggio per campo', () => {
    const state = fromSchemaIssues(
      [
        { path: ['client', 'vatNumber'], message: 'Partita IVA non valida' },
        { path: ['client', 'vatNumber'], message: 'altro' },
        { path: ['name'], message: 'Campo obbligatorio' },
      ],
      fields,
    );
    expect(state).toEqual({
      status: 'error',
      fieldErrors: { 'client.vatNumber': 'Partita IVA non valida', name: 'Campo obbligatorio' },
    });
  });

  it('problema senza percorso ⇒ in cima al modulo', () => {
    const state = fromSchemaIssues([{ path: [], message: 'Indica almeno uno tra nome, azienda, email e telefono' }], fields);
    expect(state.formError).toBe('Indica almeno uno tra nome, azienda, email e telefono');
  });

  it('più problemi generali ⇒ elenco', () => {
    const state = fromSchemaIssues(
      [
        { path: [], message: 'a' },
        { path: ['nascosto'], message: 'b' },
      ],
      fields,
    );
    expect(state.formErrorDetails).toEqual(['a', 'b']);
  });
});

describe('famiglie di campi con lo stesso prefisso', () => {
  it('"amount.*" comprende "amount.<id>" ma non "amount" né "amountX"', () => {
    const family = ['items', 'amount.*'];
    expect(hasField(family, 'amount.abc')).toBe(true);
    expect(hasField(family, 'amount.')).toBe(false);
    expect(hasField(family, 'amount')).toBe(false);
    expect(hasField(family, 'amountX')).toBe(false);
    expect(hasField(family, 'items')).toBe(true);
  });

  it('problema dello schema su un campo della famiglia ⇒ accanto al campo', () => {
    const state = fromSchemaIssues([{ path: ['amount', 'r1'], message: 'Importo non valido' }], ['amount.*']);
    expect(state.fieldErrors).toEqual({ 'amount.r1': 'Importo non valido' });
  });
});
