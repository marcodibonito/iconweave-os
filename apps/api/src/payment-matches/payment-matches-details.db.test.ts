import { randomUUID } from 'node:crypto';
import type {
  BankAccountResponse,
  BankImportProfileConfigInput,
  BankStatementUploadResponse,
  BankTransactionListResponse,
  ErrorResponse,
  PaymentMatchProposalListResponse,
} from '@iconweave/contracts';
import { sql } from '@iconweave/database';
import { BANK_FIXTURE_TYPES, bankCsvBytes, FIXTURE_IBANS } from '@iconweave/integrations/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Api, type Harness, startHarness } from '../testing/crm-harness.js';

// Riconciliazione con i dettagli dell'operazione (puntata 57, Prompt 4), via HTTP su PostgreSQL reale: un estratto in
// stile Intesa (Data, Operazione, Dettagli, Importo; nessuna controparte) con il numero della fattura e il nome del
// cliente solo nei dettagli. Le proposte li trovano e il grado «sicura» ne tiene conto; i dettagli arrivano nella vista
// del movimento. Nomi e numeri inventati.

let h: Harness;
let api: Api;
let account: BankAccountResponse;
let clientId: string;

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

async function rateOf(number: string, amount: string, due: string): Promise<string> {
  const [row] = await h.db.execute<{ id: string }>(sql`
    insert into invoices (organization_id, direction, document_type, fic_document_id, number, issue_date, client_id, supplier_id,
      net_amount, vat_amount, total_amount, source_hash)
    values (${h.organizationA}, 'issued', 'invoice', ${randomUUID()}, ${number}, '2026-10-01', ${clientId}, null,
      ${amount}, 0, ${amount}, 'h')
    returning id`);
  const [rate] = await h.db.execute<{ id: string }>(sql`
    insert into invoice_payments (organization_id, invoice_id, fic_payment_id, due_date, amount, status, paid_on, source_hash)
    values (${h.organizationA}, ${row?.id}, ${randomUUID()}, ${due}, ${amount}, 'not_paid', null, 'h')
    returning id`);
  return rate?.id as string;
}

const byNumber = new Map<string, string>();

beforeAll(async () => {
  h = await startHarness();
  api = h.api;
  account = (await api<BankAccountResponse>('/bank-accounts', { body: { name: 'Conto Intesa', iban: FIXTURE_IBANS.it } })).body;
  const saved = await api<ErrorResponse>(`/bank-accounts/${account.id}/import-profiles/csv`, {
    method: 'PUT',
    body: { expectedVersion: 0, config: profile },
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const [client] = await h.db.execute<{ id: string }>(sql`
    insert into clients (organization_id, kind, name) values (${h.organizationA}, 'company', 'Alfa Sviluppo Srl') returning id`);
  clientId = client?.id as string;
  const bytes = bankCsvBytes([
    ['Data', 'Operazione', 'Dettagli', 'Importo'],
    ['15/10/2026', 'Bonifico a vostro favore', 'Disposto da ALFA SVILUPPO SRL causale SALDO FT 42 DEL 01/10/2026', '122,00'],
    ['15/10/2026', 'Bonifico a vostro favore', 'Disposto da ALFA SVILUPPO SRL causale ACCONTO', '90,00'],
    ['15/10/2026', 'Bonifico a vostro favore', 'Disposto da ALTRO NOME', '70,00'],
  ]);
  const response = await fetch(`${h.baseUrl}/api/v1/bank-statements`, {
    method: 'POST',
    headers: { 'content-type': BANK_FIXTURE_TYPES.csv, cookie: `iw_session=${h.sessionA}`, 'x-bank-account-id': account.id },
    body: Buffer.from(bytes),
  });
  const uploaded = (await response.json()) as BankStatementUploadResponse;
  expect(response.status, JSON.stringify(uploaded)).toBe(201);
  const list = await api<BankTransactionListResponse>(`/bank-transactions?accountId=${account.id}`);
  for (const item of list.body.items) byNumber.set(item.amount, item.id);
  await rateOf('42', '122.00', '2026-10-15');
  await rateOf('43', '90.00', '2026-10-15');
  await rateOf('44', '70.00', '2026-10-15');
});

afterAll(async () => {
  await h?.close();
});

describe('dettagli dell’operazione nella riconciliazione', () => {
  it('numero della fattura e nome del cliente solo nei dettagli: proposta sicura', async () => {
    const body = (await api<PaymentMatchProposalListResponse>('/payment-matches/proposals')).body;
    const of = (amount: string) => body.items.find((p) => p.movement.transactionId === byNumber.get(amount));
    const withNumber = of('122.00');
    expect(withNumber).toMatchObject({ confidence: 'sure' });
    expect(withNumber?.scoreReasons).toEqual(expect.arrayContaining(['INVOICE_NUMBER', 'NAME_IN_REMITTANCE']));
    expect(withNumber?.movement).toMatchObject({
      counterpartyName: null,
      remittance: 'Bonifico a vostro favore',
      details: 'Disposto da ALFA SVILUPPO SRL causale SALDO FT 42 DEL 01/10/2026',
    });
    // solo il nome nei dettagli: basta come prova del documento
    const withName = of('90.00');
    expect(withName?.scoreReasons).toContain('NAME_IN_REMITTANCE');
    expect(withName?.scoreReasons).not.toContain('INVOICE_NUMBER');
    expect(withName).toMatchObject({ confidence: 'sure' });
    // né numero né nome: probabile, senza prova del documento
    const without = of('70.00');
    expect(without).toMatchObject({ confidence: 'likely' });
    expect(without?.confidenceReasons).toContain('NO_DOCUMENT_EVIDENCE');
  });

  it('la rata con il numero 42 nei dettagli non si confonde con la 4 o la 2', async () => {
    const body = (await api<PaymentMatchProposalListResponse>('/payment-matches/proposals')).body;
    const proposal = body.items.find((p) => p.movement.transactionId === byNumber.get('122.00'));
    expect(proposal?.lines.map((l) => l.installment.invoiceNumber)).toEqual(['42']);
  });
});
