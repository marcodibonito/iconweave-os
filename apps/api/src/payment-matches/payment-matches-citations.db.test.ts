import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankImportProfileConfigInput,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  BankTransactionResponse,
  ErrorResponse,
  PaymentMatchInstallmentListResponse,
  PaymentMatchProposalListResponse,
  PaymentMatchResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { BANK_FIXTURE_TYPES, bankCsvBytes, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// La fattura citata nei dettagli (puntata 57, prompt 6), via HTTP su PostgreSQL reale. Il caso del 4/9 ricostruito con
// dati inventati: un'entrata del 4/9 da 4.880 € con «SALDO FT 38» nei dettagli (e un codice di disposizione lungo); la
// fattura 38 dello stesso cliente è pagata in Fatture in Cloud il 4/9; la 42, stesso cliente e stesso importo, è emessa
// il 2/11 e non è pagata. Nessuna proposta; la scheda del movimento dice che paga la 38, già chiusa. Un movimento senza
// citazioni resta proposto come prima.

let h: Harness;
let api: Api;
let account: BankAccountResponse;
let gammaId: string;
let alfaId: string;

const DETAILS_0409 = 'COD.DISP. 0126090440911078 CASH NOTPROVIDED SALDO FT 38 Bonifico A Vostro Favore Disposto Da MITT. GAMMA SERVIZI SRL BENEF. DELTA SRLS';

const profile: BankImportProfileConfigInput = {
  format: 'csv',
  delimiter: ';',
  encoding: 'utf-8',
  headerRow: 1,
  skipTop: 0,
  skipBottom: 0,
  dateFormat: 'dd/mm/yyyy',
  decimalSeparator: ',',
  thousandsSeparator: '.',
  columns: {
    bookingDate: { kind: 'header', header: 'Data' },
    valueDate: null,
    amount: { mode: 'single', amount: { kind: 'header', header: 'Importo' } },
    description: { kind: 'header', header: 'Operazione' },
    counterparty: null,
    reference: null,
    details: { kind: 'header', header: 'Dettagli' },
  },
};

async function invoiceWithRate(input: {
  clientId: string;
  number: string;
  issueDate: string;
  amount: string;
  due: string;
  status: 'paid' | 'not_paid';
  paidOn: string | null;
}): Promise<{ invoiceId: string; rateId: string }> {
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, 'issued', 'invoice', ${randomUUID()}, ${input.number}, ${input.issueDate}, ${input.clientId}, null,
      ${input.amount}, 0, ${input.amount}, 'h')
    returning id`);
  const [rate] = await h.db.execute<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
    values (${h.organizationA}, ${row?.id}, ${randomUUID()}, ${input.due}, ${input.amount}, ${input.status}, ${input.paidOn}, 'h')
    returning id`);
  return { invoiceId: row?.id as string, rateId: rate?.id as string };
}

const byAmount = new Map<string, string>();
let invoice38: { invoiceId: string; rateId: string };
let invoice42: { invoiceId: string; rateId: string };

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  account = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto principale', iban: FIXTURE_IBANS.it } })).body;
  const saved = await api<ErrorResponse>(`/bank-accounts/${account.id}/import-profiles/csv`, { method: 'PUT', body: { expectedVersion: 0, config: profile } });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const [gamma] = await h.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Gamma Servizi Srl') returning id`);
  gammaId = gamma?.id as string;
  const [alfa] = await h.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Alfa Sviluppo Srl') returning id`);
  alfaId = alfa?.id as string;
  const bytes = bankCsvBytes([
    ['Data', 'Operazione', 'Dettagli', 'Importo'],
    ['04/09/2026', 'Bonifico a vostro favore', DETAILS_0409, '4.880,00'],
    ['16/11/2026', 'Bonifico a vostro favore', 'Disposto da ALFA SVILUPPO SRL', '120,00'],
  ]);
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': BANK_FIXTURE_TYPES.csv, cookie: `iw_session=${h.sessionA}`, 'x-bank-account-id': account.id },
    body: Buffer.from(bytes),
  });
  const uploaded = (await response.json()) as BankStatementUploadResponse;
  expect(response.status, JSON.stringify(uploaded)).toBe(201);
  const list = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}`);
  for (const item of list.body.items) byAmount.set(item.amount, item.id);
  invoice38 = await invoiceWithRate({ clientId: gammaId, number: '38', issueDate: '2026-08-01', amount: '4880.00', due: '2026-09-04', status: 'paid', paidOn: '2026-09-04' });
  invoice42 = await invoiceWithRate({ clientId: gammaId, number: '42', issueDate: '2026-11-02', amount: '4880.00', due: '2026-11-02', status: 'not_paid', paidOn: null });
  await invoiceWithRate({ clientId: alfaId, number: '7', issueDate: '2026-11-01', amount: '120.00', due: '2026-11-15', status: 'not_paid', paidOn: null });
});

afterAll(async () => {
  await h?.close();
});

describe('la fattura citata nei dettagli', () => {
  it('il movimento del 4/9 che cita la 38 chiusa non è proposto sulla 42 dello stesso importo', async () => {
    const reply = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals');
    expect(reply.status).toBe(200);
    const movement0409 = byAmount.get('4880.00');
    expect(reply.body.items.filter((p) => p.movement.transactionId === movement0409)).toEqual([]);
    expect(reply.body.excludedByReason).toEqual({ CITES_OTHER_INVOICE: 1, BEFORE_ISSUE_DATE: 0 });
  });

  it('un movimento senza citazioni resta proposto come prima', async () => {
    const reply = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals');
    const plain = reply.body.items.find((p) => p.movement.transactionId === byAmount.get('120.00'));
    expect(plain?.lines.map((l) => l.installment.invoiceNumber)).toEqual(['7']);
    expect(plain?.citations).toEqual([]);
    expect(plain?.lines[0]?.installment.issueDate).toBe('2026-11-01');
  });

  it('i filtri valgono anche per le escluse', async () => {
    const received = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals?direction=received');
    expect(received.body.excludedByReason).toEqual({ CITES_OTHER_INVOICE: 0, BEFORE_ISSUE_DATE: 0 });
    const late = await api<PaymentMatchProposalListResponse>('/payment-matches/proposals?from=2026-10-01');
    expect(late.body.excludedByReason.CITES_OTHER_INVOICE).toBe(0);
  });

  it('la scheda del movimento dice che paga la 38, già chiusa in Fatture in Cloud', async () => {
    const reply = await api<BankTransactionResponse>(`/bank-transactions/${byAmount.get('4880.00')}`);
    expect(reply.status).toBe(200);
    expect(reply.body.reconciliation.citations).toEqual([
      {
        number: '38',
        year: null,
        strength: 'strong',
        invoices: [
          {
            invoiceId: invoice38.invoiceId,
            invoiceNumber: '38',
            direction: 'issued',
            documentType: 'invoice',
            issueDate: '2026-08-01',
            counterpartyId: gammaId,
            counterpartyName: 'Gamma Servizi Srl',
            state: 'paid_in_fic',
            counterpartyInMovement: true,
          },
        ],
      },
    ]);
    // il codice della disposizione non è un numero di fattura
    const other = await api<BankTransactionResponse>(`/bank-transactions/${byAmount.get('120.00')}`);
    expect(other.body.reconciliation.citations).toEqual([]);
  });

  it('abbinamento a mano: la 42 resta tra le rate da scegliere, con gli avvisi', async () => {
    const reply = await api<PaymentMatchInstallmentListResponse>(`/payment-matches/installments?transactionId=${byAmount.get('4880.00')}`);
    expect(reply.status).toBe(200);
    expect(reply.body.items.map((item) => item.invoiceNumber)).toContain('42');
    expect(reply.body.warnings[invoice42.rateId]).toEqual(['CITES_OTHER_INVOICE', 'BEFORE_ISSUE_DATE']);
    const plain = await api<PaymentMatchInstallmentListResponse>('/payment-matches/installments');
    expect(plain.body.warnings).toEqual({});
  });

  it('la scelta resta del proprietario: l’abbinamento a mano con la 42 si conferma', async () => {
    const reply = await api<PaymentMatchResponse>('/payment-matches', {
      body: { allocations: [{ bankTransactionId: byAmount.get('4880.00'), invoicePaymentId: invoice42.rateId, amount: '4880.00' }] },
    });
    expect(reply.status, JSON.stringify(reply.body)).toBe(201);
  });
});
