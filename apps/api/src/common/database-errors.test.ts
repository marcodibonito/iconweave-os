import { describe, expect, it } from 'vitest';
import { translateDatabaseError } from './database-errors.js';

// L'errore di PostgreSQL arriva dentro quello di Drizzle (`cause`): la traduzione lo cerca nella catena.
const wrapped = (code: string, constraint?: string) =>
  new Error('query fallita', { cause: Object.assign(new Error('pg'), { code, constraint_name: constraint }) });

describe('traduzione degli errori del database', () => {
  it('doppione noto ⇒ 409 con il campo', () => {
    const error = translateDatabaseError(wrapped('23505', 'clients_vat_uq'));
    expect(error).toMatchObject({ code: 'DUPLICATE', status: 409, field: 'vatNumber' });
    expect(error?.message).toMatch(/partita IVA/);
    expect(translateDatabaseError(wrapped('23505', 'leads_source_uq'))?.field).toBe('sourceRef');
    const supplier = translateDatabaseError(wrapped('23505', 'suppliers_vat_uq'));
    expect(supplier).toMatchObject({ field: 'vatNumber' });
    expect(supplier?.message).toMatch(/fornitore/);
    expect(translateDatabaseError(wrapped('23505', 'client_contacts_primary_uq'))?.field).toBe('isPrimary');
    const contract = translateDatabaseError(wrapped('23505', 'contracts_organization_id_code_key'));
    expect(contract).toMatchObject({ field: 'code', status: 409 });
    expect(contract?.message).toMatch(/codice/);
  });

  it('provvigioni: prova duplicata e accordi sovrapposti ⇒ 409 con il campo', () => {
    expect(translateDatabaseError(wrapped('23505', 'commission_payments_organization_id_proof_ref_key'))).toMatchObject({
      status: 409,
      field: 'proofRef',
    });
    expect(translateDatabaseError(wrapped('23P01', 'commission_agreements_overlap_ex'))).toMatchObject({
      code: 'DUPLICATE',
      status: 409,
      field: 'validFrom',
    });
    expect(translateDatabaseError(wrapped('23P01', 'altro_ex'))).toMatchObject({ status: 409, field: undefined });
  });

  it('doppione su un vincolo non censito ⇒ 409 senza campo', () => {
    expect(translateDatabaseError(wrapped('23505', 'altro_uq'))).toMatchObject({ status: 409, field: undefined });
  });

  it('riferimento inesistente ⇒ 422; vincolo di coerenza ⇒ 422', () => {
    expect(translateDatabaseError(wrapped('23503'))).toMatchObject({ code: 'REFERENCE_INVALID', status: 422 });
    expect(translateDatabaseError(wrapped('23514'))).toMatchObject({ code: 'DATA_INVALID', status: 422 });
  });

  it('tipo del fornitore (0015): agente con cose da agente ⇒ 409 sul tipo; scrittura su un non agente ⇒ 422', () => {
    const raised = (code: string, message: string) =>
      new Error('query fallita', { cause: Object.assign(new Error(message), { code }) });
    expect(translateDatabaseError(raised('23001', 'suppliers_kind_guard: l\'agente di vendita ha 1 accordi…'))).toMatchObject({
      code: 'SUPPLIER_KIND_IN_USE',
      status: 409,
      field: 'kind',
    });
    expect(translateDatabaseError(raised('23001', 'altro'))).toBeNull();
    expect(translateDatabaseError(raised('23514', 'sales_agent_required: commission_agreements indica…'))).toMatchObject({
      code: 'REFERENCE_INVALID',
      status: 422,
    });
    expect(translateDatabaseError(raised('23514', 'altro_ck'))).toMatchObject({ code: 'DATA_INVALID' });
  });

  it('registrazione su Fatture in Cloud (0056): richiesta già attiva ⇒ 409; rata non aperta o dati cambiati ⇒ 422', () => {
    const raised = (code: string, message: string) =>
      new Error('query fallita', { cause: Object.assign(new Error(message), { code }) });
    expect(translateDatabaseError(wrapped('23505', 'invoice_payment_updates_active_uq'))).toMatchObject({
      code: 'FIC_PAYMENT_PENDING',
      status: 409,
      field: 'invoicePaymentId',
    });
    expect(translateDatabaseError(raised('23514', 'invoice_payment_updates_installment_not_open: la rata non è aperta'))).toMatchObject({
      code: 'FIC_PAYMENT_NOT_ALLOWED',
      status: 422,
    });
    expect(translateDatabaseError(raised('23514', 'invoice_payment_updates_insert_guard: la richiesta non corrisponde al consenso'))).toMatchObject({
      code: 'FIC_PAYMENT_NOT_ALLOWED',
    });
  });

  it('listino (0029): voce usata ⇒ 409 SERVICE_ITEM_IN_USE; codice doppio ⇒ 409 sul codice', () => {
    const raised = (code: string, message: string) =>
      new Error('query fallita', { cause: Object.assign(new Error(message), { code }) });
    expect(translateDatabaseError(raised('23001', 'service_catalog_items_guard: la voce è già usata…'))).toMatchObject({
      code: 'SERVICE_ITEM_IN_USE',
      status: 409,
    });
    expect(translateDatabaseError(wrapped('23505', 'service_catalog_items_code_uq'))).toMatchObject({ code: 'DUPLICATE', field: 'code' });
  });

  it('iniziative (0043): tetti ⇒ 409 con i numeri, requisiti ⇒ 422, transizioni ⇒ 409 (T11)', () => {
    const raised = (code: string, message: string) =>
      new Error('query fallita', { cause: Object.assign(new Error(message), { code }) });
    expect(
      translateDatabaseError(raised('23514', 'initiatives_research_cap: tetto di 2 iniziative di ricerca contemporanee già raggiunto (org)')),
    ).toMatchObject({ code: 'INITIATIVE_RESEARCH_CAP_REACHED', status: 409, field: 'to', counts: { cap: 2, used: 2 } });
    expect(
      translateDatabaseError(raised('23514', 'initiatives_daily_cap: tetto di 3 iniziative autonome già raggiunto il 2026-11-22 (org)')),
    ).toMatchObject({ code: 'INITIATIVE_DAILY_CAP_REACHED', status: 409, counts: { cap: 3, used: 3 } });
    expect(translateDatabaseError(raised('23514', 'initiatives_update_guard: per autorizzare servono tre alternative…'))).toMatchObject({
      code: 'INITIATIVE_REQUIREMENTS_MISSING',
      status: 422,
    });
    expect(translateDatabaseError(raised('23514', 'initiatives_update_guard: transizione DRAFT → COMPLETED non ammessa'))).toMatchObject({
      code: 'INITIATIVE_TRANSITION_NOT_ALLOWED',
      status: 409,
    });
    expect(
      translateDatabaseError(raised('23514', 'initiatives_update_guard: il contenuto si modifica solo in DRAFT, PROPOSED o EVALUATING, non in AUTHORIZED')),
    ).toMatchObject({ code: 'INITIATIVE_NOT_EDITABLE', status: 409 });
  });

  it('diario delle iniziative (0044): chiuso ⇒ 409 con lo stato, giorno futuro ⇒ 422 sul campo, storni ⇒ 422 e 409', () => {
    const raised = (code: string, message: string) =>
      new Error('query fallita', { cause: Object.assign(new Error(message), { code }) });
    const closed = translateDatabaseError(
      raised('23514', "initiative_journal_closed: il diario si scrive solo con l'iniziativa autorizzata, in corso, bloccata o in revisione, non in CANCELLED"),
    );
    expect(closed).toMatchObject({ code: 'INITIATIVE_JOURNAL_CLOSED', status: 409, extra: { status: 'CANCELLED' } });
    expect(translateDatabaseError(raised('23514', 'initiative_journal_future_date: il giorno della spesa (2099-01-01) è nel futuro'))).toMatchObject({
      code: 'INITIATIVE_JOURNAL_INVALID',
      status: 422,
      field: 'spentOn',
    });
    expect(translateDatabaseError(raised('23514', 'initiative_journal_not_reversible: si storna solo una spesa'))).toMatchObject({
      code: 'INITIATIVE_JOURNAL_NOT_REVERSIBLE',
      status: 422,
    });
    expect(translateDatabaseError(wrapped('23505', 'initiative_journal_entries_reversal_uq'))).toMatchObject({
      code: 'INITIATIVE_JOURNAL_ALREADY_REVERSED',
      status: 409,
    });
    // un altro doppione resta il doppione generico
    expect(translateDatabaseError(wrapped('23505', 'initiative_journal_entries_organization_id_id_uq'))).toMatchObject({ code: 'DUPLICATE' });
  });

  it('gli altri errori non si traducono', () => {
    expect(translateDatabaseError(wrapped('40001'))).toBeNull();
    expect(translateDatabaseError(new Error('rete'))).toBeNull();
    expect(translateDatabaseError(null)).toBeNull();
  });
});
