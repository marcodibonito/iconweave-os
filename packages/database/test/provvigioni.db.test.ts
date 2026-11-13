import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../src/testing.js';

// Vincoli della migrazione 0009 (provvigioni), su PostgreSQL reale: accordi, righe di maturato e storni, esami delle
// note di credito, pagamenti registrati. Ogni vincolo nuovo ha qui la sua prova.

let testDb: TestDatabase;
let sql: postgres.Sql;
let org: string;
let user: string;
let client: string;
let otherClient: string;
let contract: string;

beforeAll(async () => {
  testDb = await createTestDatabase();
  sql = postgres(testDb.url, { max: 1, onnotice: () => undefined });
  [{ id: org }] = await sql`insert into organizations (name) values ('Prova') returning id`;
  [{ id: user }] = await sql`
    insert into users (organization_id, email, full_name) values (${org}, 'p@example.test', 'P') returning id`;
  [{ id: client }] = await sql`
    insert into clients (organization_id, kind, name) values (${org}, 'company', 'Cliente') returning id`;
  [{ id: otherClient }] = await sql`
    insert into clients (organization_id, kind, name) values (${org}, 'company', 'Altro') returning id`;
  [{ id: contract }] = await sql`
    insert into contracts (organization_id, client_id, code, title, kind)
    values (${org}, ${client}, 'C-1', 'Contratto', 'one_off') returning id`;
});

afterAll(async () => {
  await sql?.end();
  await testDb?.drop();
});

async function agent(): Promise<string> {
  const [row] = await sql`
    insert into suppliers (organization_id, kind, name) values (${org}, 'sales_agent', 'Agente') returning id`;
  return row?.id as string;
}

type AgreementFields = Record<string, string | number | null>;

async function agreement(supplier: string, fields: AgreementFields = {}): Promise<string> {
  const [row] = await sql`
    insert into commission_agreements ${sql({
      organization_id: org,
      supplier_id: supplier,
      scope: 'client_invoices',
      client_id: client,
      base: 'invoiced',
      rate_percent: '10',
      valid_from: '2026-01-01',
      ...fields,
    })} returning id`;
  return row?.id as string;
}

async function document(type: 'invoice' | 'credit_note' = 'invoice', clientId = client): Promise<string> {
  const [row] = await sql`
    insert into invoices ${sql({
      organization_id: org,
      direction: 'issued',
      document_type: type,
      fic_document_id: randomUUID(),
      number: '1',
      issue_date: '2026-03-01',
      client_id: clientId,
      net_amount: '1000',
      vat_amount: '220',
      total_amount: '1220',
      source_hash: 'h',
    })} returning id`;
  return row?.id as string;
}

async function accrual(agreementId: string, supplier: string, fields: Record<string, unknown> = {}): Promise<string> {
  const [row] = await sql`
    insert into commissions ${sql({
      organization_id: org,
      agreement_id: agreementId,
      supplier_id: supplier,
      kind: 'accrual',
      invoice_id: await document(),
      base_amount: '1000',
      amount: '100',
      accrued_on: '2026-03-01',
      ...fields,
    } as Record<string, string>)} returning id`;
  return row?.id as string;
}

async function review(creditNote?: string, clientId = client): Promise<string> {
  const [row] = await sql`
    insert into commission_credit_note_reviews (organization_id, credit_note_id, client_id)
    values (${org}, ${creditNote ?? (await document('credit_note', clientId))}, ${clientId}) returning id`;
  return row?.id as string;
}

describe('accordi', () => {
  it('valore del contratto solo con ambito contratto', async () => {
    await expect(agreement(await agent(), { base: 'contract_value' })).rejects.toThrow(/commission_agreements_base_scope_ck/);
    await expect(
      agreement(await agent(), { base: 'contract_value', scope: 'contract', contract_id: contract, client_id: null }),
    ).resolves.toBeTruthy();
  });

  it('percentuale tra 0 escluso e 100, importo fisso positivo', async () => {
    await expect(agreement(await agent(), { rate_percent: '0' })).rejects.toThrow(/commission_agreements_rate_ck/);
    await expect(agreement(await agent(), { rate_percent: '100.5' })).rejects.toThrow(/commission_agreements_rate_ck/);
    await expect(agreement(await agent(), { rate_percent: null, fixed_amount: '0' })).rejects.toThrow(/commission_agreements_fixed_ck/);
  });

  it('la fine non precede l\'inizio; un accordo chiuso ha la fine', async () => {
    await expect(agreement(await agent(), { valid_to: '2025-12-31' })).rejects.toThrow(/commission_agreements_validity_ck/);
    await expect(agreement(await agent(), { status: 'ended' })).rejects.toThrow(/commission_agreements_ended_ck/);
  });

  it('accordi identici con validità sovrapposte ⇒ esclusione; senza sovrapposizione o con base diversa ⇒ ammessi', async () => {
    const supplier = await agent();
    await agreement(supplier, { valid_to: '2026-06-30' });
    await expect(agreement(supplier, { valid_from: '2026-06-30' })).rejects.toMatchObject({
      code: '23P01',
      constraint_name: 'commission_agreements_overlap_ex',
    });
    await expect(agreement(supplier, { valid_from: '2026-07-01' })).resolves.toBeTruthy();
    await expect(agreement(supplier, { base: 'collected' })).resolves.toBeTruthy();
    await expect(agreement(supplier, { client_id: otherClient })).resolves.toBeTruthy();
    // aperto senza fine: si sovrappone a ogni accordo successivo identico
    await expect(agreement(supplier, { valid_from: '2027-01-01' })).rejects.toMatchObject({ code: '23P01' });
  });

  it('dopo la prima riga di maturato misura e ambito non cambiano; la fine sì', async () => {
    const supplier = await agent();
    const id = await agreement(supplier, { client_id: otherClient });
    await sql`update commission_agreements set rate_percent = 12 where id = ${id}`;
    await accrual(id, supplier);
    await expect(sql`update commission_agreements set rate_percent = 15 where id = ${id}`).rejects.toThrow(
      /commission_agreements_guard/,
    );
    await expect(sql`update commission_agreements set valid_from = '2026-02-01' where id = ${id}`).rejects.toThrow(
      /commission_agreements_guard/,
    );
    await sql`update commission_agreements set status = 'ended', valid_to = '2026-12-31' where id = ${id}`;
    await expect(sql`update commission_agreements set valid_to = '2027-12-31' where id = ${id}`).rejects.toThrow(
      /accordo chiuso/,
    );
    await expect(sql`delete from commission_agreements where id = ${id}`).rejects.toThrow(/no_delete/);
  });
});

describe('esami delle note di credito', () => {
  it('nascono aperti, su una nota di credito emessa allo stesso cliente; uno per nota', async () => {
    await expect(review(await document('invoice'))).rejects.toThrow(/insert_guard/);
    await expect(review(await document('credit_note', otherClient))).rejects.toThrow(/insert_guard/);
    const note = await document('credit_note');
    await expect(sql`
      insert into commission_credit_note_reviews (organization_id, credit_note_id, client_id, status, closed_at, closed_by)
      values (${org}, ${note}, ${client}, 'no_effect', now(), ${user})`).rejects.toThrow(/nasce aperto/);
    await review(note);
    await expect(review(note)).rejects.toThrow(/commission_credit_note_reviews_credit_note_uq/);
  });

  it('«nessun effetto» con il motivo; chiuso ha data e autore; chiuso è finale; nessuna cancellazione', async () => {
    const id = await review();
    await expect(
      sql`update commission_credit_note_reviews set status = 'no_effect', closed_at = now(), closed_by = ${user} where id = ${id}`,
    ).rejects.toThrow(/commission_credit_note_reviews_note_ck/);
    await expect(sql`update commission_credit_note_reviews set status = 'no_effect', resolution_note = 'x' where id = ${id}`).rejects.toThrow(
      /commission_credit_note_reviews_closed_ck/,
    );
    await sql`
      update commission_credit_note_reviews set status = 'no_effect', resolution_note = '  Riguarda un servizio senza provvigione  ',
        closed_at = now(), closed_by = ${user} where id = ${id}`;
    await expect(sql`update commission_credit_note_reviews set resolution_note = 'altro' where id = ${id}`).rejects.toThrow(
      /non cambia più/,
    );
    await expect(sql`delete from commission_credit_note_reviews where id = ${id}`).rejects.toThrow(/no_delete/);
  });
});

describe('righe di maturato e storni', () => {
  it('uno storno nasce da un esame, è negativo; più storni della stessa riga da esami diversi', async () => {
    const supplier = await agent();
    const id = await agreement(supplier, { client_id: otherClient });
    const row = await accrual(id, supplier);
    const reversal = (reviewId: string | null, amount = '-10') =>
      sql`insert into commissions (organization_id, agreement_id, supplier_id, kind, reverses_id, credit_note_review_id,
                                   base_amount, amount, accrued_on)
          values (${org}, ${id}, ${supplier}, 'reversal', ${row}, ${reviewId}, '-100', ${amount}, '2026-04-01')`;
    await expect(reversal(null)).rejects.toThrow(/commissions_reversal_review_ck/);
    const first = await review();
    await expect(reversal(first, '10')).rejects.toThrow(/commissions_amount_sign_ck/);
    await reversal(first);
    await expect(reversal(first)).rejects.toThrow(/commissions_reversal_review_uq/);
    await expect(reversal(await review())).resolves.toHaveLength(0);
  });

  it('un maturato ha un\'origine e non è negativo; la rata vuole la fattura', async () => {
    const supplier = await agent();
    const id = await agreement(supplier, { client_id: otherClient });
    await expect(accrual(id, supplier, { invoice_id: null })).rejects.toThrow(/commissions_origin_ck/);
    await expect(accrual(id, supplier, { amount: '-1' })).rejects.toThrow(/commissions_amount_sign_ck/);
    const [payment] = await sql`
      insert into invoice_payments (organization_id, invoice_id, fic_payment_id, amount, status, source_hash)
      values (${org}, ${await document()}, 'p', 10, 'not_paid', 'h') returning id`;
    await expect(accrual(id, supplier, { invoice_id: null, contract_id: contract, invoice_payment_id: payment?.id })).rejects.toThrow(
      /commissions_origin_ck/,
    );
  });

  it('una sola maturazione per accordo e contratto', async () => {
    const supplier = await agent();
    const id = await agreement(supplier, { scope: 'contract', contract_id: contract, client_id: null, base: 'contract_value' });
    await accrual(id, supplier, { invoice_id: null, contract_id: contract });
    await expect(accrual(id, supplier, { invoice_id: null, contract_id: contract })).rejects.toThrow(/commissions_accrual_contract_uq/);
  });

  it('anomalia: codice noto con la data, solo sul maturato', async () => {
    const supplier = await agent();
    const row = await accrual(await agreement(supplier, { client_id: otherClient }), supplier);
    await expect(sql`update commissions set anomaly_code = 'INVOICE_MISSING' where id = ${row}`).rejects.toThrow(/commissions_anomaly_ck/);
    await expect(sql`update commissions set anomaly_code = 'ALTRO', anomaly_since = now() where id = ${row}`).rejects.toThrow(
      /commissions_anomaly_ck/,
    );
    await sql`update commissions set anomaly_code = 'INVOICE_MISSING', anomaly_since = now() where id = ${row}`;
    await sql`update commissions set anomaly_code = null, anomaly_since = null where id = ${row}`;
  });

  it('importi e origine fissi; transizioni di stato ammesse; nessuna cancellazione', async () => {
    const supplier = await agent();
    const row = await accrual(await agreement(supplier, { client_id: otherClient }), supplier);
    await expect(sql`update commissions set amount = 90 where id = ${row}`).rejects.toThrow(/commissions_guard/);
    await expect(sql`update commissions set invoice_id = ${await document()} where id = ${row}`).rejects.toThrow(/commissions_guard/);
    await expect(sql`update commissions set status = 'paid' where id = ${row}`).rejects.toThrow(/accrued → paid/);
    await sql`update commissions set status = 'payable' where id = ${row}`;
    await sql`update commissions set status = 'accrued' where id = ${row}`;
    await sql`update commissions set status = 'payable' where id = ${row}`;
    await sql`update commissions set status = 'paid' where id = ${row}`;
    await expect(sql`update commissions set status = 'payable' where id = ${row}`).rejects.toThrow(/paid → payable/);
    await expect(sql`delete from commissions where id = ${row}`).rejects.toThrow(/no_delete/);
  });

  it('liquidabilità dichiarata: solo sul valore del contratto, con autore e data, poi fissa', async () => {
    const supplier = await agent();
    const onInvoice = await accrual(await agreement(supplier, { client_id: otherClient }), supplier);
    await expect(
      sql`update commissions set payable_declared_by = ${user}, payable_declared_at = now() where id = ${onInvoice}`,
    ).rejects.toThrow(/commissions_payable_declared_ck/);
    const id = await agreement(supplier, { scope: 'contract', contract_id: contract, client_id: null, base: 'contract_value' });
    const onContract = await accrual(id, supplier, { invoice_id: null, contract_id: contract });
    await expect(sql`update commissions set payable_declared_by = ${user} where id = ${onContract}`).rejects.toThrow(
      /commissions_payable_declared_ck/,
    );
    await sql`update commissions set status = 'payable', payable_declared_by = ${user}, payable_declared_at = now() where id = ${onContract}`;
    await expect(sql`update commissions set payable_declared_at = now() - interval '1 day' where id = ${onContract}`).rejects.toThrow(
      /dichiarazione di liquidabilità/,
    );
  });
});

describe('pagamenti registrati', () => {
  async function payableRow(): Promise<{ supplier: string; row: string }> {
    const supplier = await agent();
    const row = await accrual(await agreement(supplier, { client_id: otherClient }), supplier, { status: 'payable' });
    return { supplier, row };
  }

  const pay = (supplier: string, amount: string, proof: string, items: Array<[string, string]>) =>
    sql.begin(async (tx) => {
      const [payment] = await tx`
        insert into commission_payments (organization_id, supplier_id, paid_on, amount, proof_ref, confirmed_by)
        values (${org}, ${supplier}, '2026-11-10', ${amount}, ${proof}, ${user}) returning id`;
      for (const [commission, covered] of items) {
        await tx`
          insert into commission_payment_items (organization_id, payment_id, commission_id, amount)
          values (${org}, ${payment?.id ?? null}, ${commission}, ${covered})`;
      }
      return payment?.id as string;
    });

  it('la somma delle righe coperte è l\'importo, controllata a fine transazione; senza righe ⇒ rifiutato', async () => {
    const { supplier, row } = await payableRow();
    await expect(pay(supplier, '50', randomUUID(), [[row, '40']])).rejects.toThrow(/commission_payments_total/);
    await expect(pay(supplier, '50', randomUUID(), [])).rejects.toThrow(/commission_payments_total/);
    await expect(pay(supplier, '50', randomUUID(), [[row, '50']])).resolves.toBeTruthy();
  });

  it('la prova non è vuota; in sola aggiunta', async () => {
    const { supplier, row } = await payableRow();
    await expect(pay(supplier, '10', '   ', [[row, '10']])).rejects.toThrow(/commission_payments_proof_ck/);
    const id = await pay(supplier, '10', randomUUID(), [[row, '10']]);
    await expect(sql`update commission_payments set proof_ref = 'altra' where id = ${id}`).rejects.toThrow(/append_only/);
    await expect(sql`delete from commission_payment_items where payment_id = ${id}`).rejects.toThrow(/append_only/);
    await expect(sql`delete from commission_payments where id = ${id}`).rejects.toThrow(/append_only/);
  });
});
