// Anteprima della registrazione su Fatture in Cloud di incassi, pagamenti e storni (puntata 58): comandi della rata con
// la conferma, rata pagata in banca e non in Fatture in Cloud, richieste nei vari stati, scheda della richiesta di
// consenso, collegamento del conto con la proposta e stato onesto della scrittura. Dati inventati, nessuna chiamata
// all'API: le azioni sono quelle dimostrative di actions.ts.
import {
  type FicPaymentAccountResponse,
  type FicWriteConnectionResponse,
  type InvoicePaymentResponse,
  type InvoicePaymentUpdateResponse,
  type InvoicePaymentUpdateStateInput,
  invoicePaymentUpdateState,
} from '@iconweave/contracts';
import { BankAccountFicLink, FicUpdateFacts, FicUpdateSummary, FicWriteStatus, InstallmentFicActions } from '../../components/fic-payments';
import { Card, DataTable } from '../../components/ui';
import { formatAmount, formatDate } from '../../lib/format';
import { previewBankAccountFicLink, previewFicPayment, previewFicPaymentFromMatch } from './actions';

const BANK_ACCOUNT_ID = '00000000-0000-4000-8000-0000000005a1';

const DEMO_FIC_ACCOUNTS: FicPaymentAccountResponse[] = [
  {
    id: '00000000-0000-4000-8000-0000000005f1',
    ficAccountId: '101',
    name: 'Banca principale',
    type: 'bank',
    ibanMasked: 'IT•• •••• 4321',
    missingSince: null,
    seenAt: '2026-11-24T07:00:00.000Z',
    linkedBankAccountIds: [],
    proposedBankAccountIds: [BANK_ACCOUNT_ID],
  },
  {
    id: '00000000-0000-4000-8000-0000000005f2',
    ficAccountId: '102',
    name: 'PayPal',
    type: 'standard',
    ibanMasked: null,
    missingSince: null,
    seenAt: '2026-11-24T07:00:00.000Z',
    linkedBankAccountIds: [],
    proposedBankAccountIds: [],
  },
  {
    id: '00000000-0000-4000-8000-0000000005f3',
    ficAccountId: '90',
    name: 'Cassa (vecchio conto)',
    type: 'standard',
    ibanMasked: null,
    missingSince: '2026-11-20T07:00:00.000Z',
    seenAt: '2026-11-19T07:00:00.000Z',
    linkedBankAccountIds: [],
    proposedBankAccountIds: [],
  },
];

const OPEN_RECONCILIATION: InvoicePaymentResponse['reconciliation'] = {
  situation: 'open',
  allocated: '0.00',
  residual: '1220.00',
  open: true,
  notOpenReasons: [],
  matches: [],
};

function demoPayment(id: string, amount: string, dueDate: string, reconciliation: InvoicePaymentResponse['reconciliation']): InvoicePaymentResponse {
  return {
    id,
    ficPaymentId: id.slice(-4),
    dueDate,
    amount,
    currency: 'EUR',
    status: 'not_paid',
    paidOn: null,
    method: null,
    removedAt: null,
    deadlines: [],
    reconciliation,
  };
}

const PAYMENT_OPEN = demoPayment('00000000-0000-4000-8000-0000000005b1', '1220.00', '2026-11-30', OPEN_RECONCILIATION);
const PAYMENT_AT_BANK = demoPayment('00000000-0000-4000-8000-0000000005b2', '610.00', '2026-10-31', {
  situation: 'paid_at_bank_not_in_fic',
  allocated: '610.00',
  residual: '0.00',
  open: true,
  notOpenReasons: [],
  matches: [],
});
const PAYMENT_PENDING = demoPayment('00000000-0000-4000-8000-0000000005b3', '305.00', '2026-12-31', { ...OPEN_RECONCILIATION, residual: '305.00' });
const PAYMENT_UNCERTAIN = demoPayment('00000000-0000-4000-8000-0000000005b4', '305.00', '2027-01-31', { ...OPEN_RECONCILIATION, residual: '305.00' });

const BASE_STATE: InvoicePaymentUpdateStateInput = {
  approvalStatus: 'PENDING',
  approvalQueued: false,
  expiredByTime: false,
  ledgerStatus: null,
  ledgerManual: false,
  ledgerError: null,
  lastEvaluation: null,
  lastRequeuedAt: null,
};

function demoUpdate(
  id: string,
  payment: InvoicePaymentResponse,
  overrides: Partial<InvoicePaymentUpdateResponse>,
  state: Partial<InvoicePaymentUpdateStateInput>,
): InvoicePaymentUpdateResponse {
  const input = { ...BASE_STATE, ...state };
  return {
    id,
    invoiceId: '00000000-0000-4000-8000-0000000005c1',
    invoiceNumber: '42/2026',
    direction: 'issued',
    documentType: 'invoice',
    counterpartyName: 'Cliente Esempio Srl',
    invoicePaymentId: payment.id,
    amount: payment.amount,
    currency: payment.currency,
    dueDate: payment.dueDate,
    action: 'paid',
    paidOn: '2026-11-20',
    ficPaymentAccount: { id: DEMO_FIC_ACCOUNTS[0]!.id, ficAccountId: '101', name: 'Banca principale' },
    origin: 'manual',
    paymentMatchId: null,
    note: null,
    ficDocumentId: '9001',
    ficPaymentId: payment.ficPaymentId,
    operationType: 'fic.issued_invoice.payment.update',
    logicalActionId: `fic:payment:${id}`,
    approvalId: '00000000-0000-4000-8000-0000000005d1',
    payloadHash: 'a'.repeat(64),
    approvalStatus: input.approvalStatus,
    approvalExpiresAt: null,
    ledgerId: input.ledgerStatus ? '00000000-0000-4000-8000-0000000005e1' : null,
    ledgerStatus: input.ledgerStatus,
    state: invoicePaymentUpdateState(input),
    createdAt: '2026-11-24T09:00:00.000Z',
    createdBy: '00000000-0000-4000-8000-000000000001',
    ...overrides,
  };
}

const UPDATE_PENDING = demoUpdate('00000000-0000-4000-8000-0000000005a2', PAYMENT_PENDING, {}, {});
const UPDATE_UNCERTAIN = demoUpdate('00000000-0000-4000-8000-0000000005a3', PAYMENT_UNCERTAIN, { origin: 'match' }, { approvalStatus: 'CONSUMED', ledgerStatus: 'UNKNOWN' });
const UPDATE_REJECTED = demoUpdate('00000000-0000-4000-8000-0000000005a4', PAYMENT_OPEN, { action: 'reversed', paidOn: null, ficPaymentAccount: null }, { approvalStatus: 'REJECTED' });
const UPDATE_REGISTERED = demoUpdate('00000000-0000-4000-8000-0000000005a5', PAYMENT_OPEN, {}, { approvalStatus: 'CONSUMED', ledgerStatus: 'COMPLETED' });

const ROWS: Array<{ key: string; title: string; payment: InvoicePaymentResponse; latest: InvoicePaymentUpdateResponse | null }> = [
  { key: 'open', title: 'Rata aperta, una richiesta rifiutata prima', payment: PAYMENT_OPEN, latest: UPDATE_REJECTED },
  { key: 'bank', title: 'Pagata in banca, non in Fatture in Cloud', payment: PAYMENT_AT_BANK, latest: null },
  { key: 'pending', title: 'Richiesta in attesa del consenso', payment: PAYMENT_PENDING, latest: UPDATE_PENDING },
  { key: 'uncertain', title: 'Esito incerto', payment: PAYMENT_UNCERTAIN, latest: UPDATE_UNCERTAIN },
];

const CONNECTION_MISSING: FicWriteConnectionResponse = {
  resource: 'fic:azienda-configurata',
  configured: 'unknown',
  configuredAt: null,
  permissions: [
    { operationType: 'fic.issued_invoice.payment.update', agentKey: 'cfo', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'Permesso mancante' },
    { operationType: 'fic.received_invoice.payment.update', agentKey: 'cfo', allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'Permesso mancante' },
  ],
  ficAccounts: 3,
  linkedBankAccounts: 0,
  bankAccounts: 2,
};

const CONNECTION_READY: FicWriteConnectionResponse = {
  ...CONNECTION_MISSING,
  configured: 'yes',
  configuredAt: '2026-11-24T10:00:00.000Z',
  permissions: CONNECTION_MISSING.permissions.map((permission) => ({ ...permission, allowed: true, ruleCode: 'REQUIRE_APPROVAL', reason: 'Serve il consenso' })),
  linkedBankAccounts: 2,
};

export function FicPaymentPreview() {
  return (
    <>
      <Card title="Fatture in Cloud: comandi delle rate (demo)" className="span-12">
        <p className="card-note">
          Preparare crea solo la richiesta di consenso: su Fatture in Cloud non cambia nulla finché non approvi. Nell’anteprima i moduli si controllano e non
          salvano niente.
        </p>
        <DataTable
          caption="Rate e registrazione su Fatture in Cloud (demo)"
          rows={ROWS}
          rowKey={(row) => row.key}
          columns={[
            {
              header: 'Rata',
              primary: true,
              cell: (row) => (
                <span className="ui-cell-stack">
                  <span>{`${formatAmount(row.payment.amount, row.payment.currency)} · ${formatDate(row.payment.dueDate, 'long')}`}</span>
                  <span className="ui-item-detail">{row.title}</span>
                </span>
              ),
            },
            {
              header: 'Fatture in Cloud',
              cell: (row) => (
                <InstallmentFicActions
                  direction="issued"
                  invoiceNumber="42/2026"
                  payment={row.payment}
                  accounts={DEMO_FIC_ACCOUNTS}
                  latest={row.latest}
                  today="2026-11-25"
                  create={previewFicPayment}
                  fromMatch={previewFicPaymentFromMatch}
                />
              ),
            },
          ]}
        />
      </Card>
      <Card title="Richiesta registrata (demo)" className="span-5">
        <FicUpdateSummary update={UPDATE_REGISTERED} />
      </Card>
      <Card title="Scheda della richiesta di consenso: che cosa cambia (demo)" className="span-7">
        <FicUpdateFacts update={UPDATE_PENDING} />
      </Card>
      <Card title="Scheda del conto: conto di Fatture in Cloud, con la proposta (demo)" className="span-6">
        <BankAccountFicLink bankAccountId={BANK_ACCOUNT_ID} accounts={DEMO_FIC_ACCOUNTS} action={previewBankAccountFicLink} />
      </Card>
      <Card title="Stato della scrittura: manca il permesso (demo)" className="span-6">
        <FicWriteStatus connection={CONNECTION_MISSING} />
      </Card>
      <Card title="Stato della scrittura: pronta (demo)" className="span-6">
        <FicWriteStatus connection={CONNECTION_READY} />
      </Card>
    </>
  );
}
