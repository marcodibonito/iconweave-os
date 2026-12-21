// Anteprima degli estratti conto vecchi (puntata 104, solo in sviluppo): la fascia delle pagine e l'elenco dei solleciti con
// dati dimostrativi. Le caselle sono spente: la preparazione vera chiama l'API.
import type { BankCoverageResponse, PaymentReminderCandidate } from '@iconweave/contracts';
import { BankCoverageBanner, BankUploadCoverage } from '../../components/bank-coverage';
import { ReminderPicker } from '../../components/payment-reminders';
import { Card, Notice } from '../../components/ui';
import { reminderBankWarning } from '../../lib/bank-coverage-labels';

/** Un conto vecchio, uno mai caricato e uno recente (che nella fascia non compare). */
export const DEMO_COVERAGE: BankCoverageResponse = {
  today: '2026-12-21',
  staleDays: 30,
  accounts: [
    { id: 'demo-1', name: 'Conto principale', kind: 'bank', state: 'stale', coveredUntil: '2026-11-05', days: 46 },
    { id: 'demo-2', name: 'Conto secondario', kind: 'bank', state: 'never', coveredUntil: null, days: null },
    { id: 'demo-3', name: 'PayPal', kind: 'paypal', state: 'fresh', coveredUntil: '2026-12-15', days: 6 },
  ],
};

const candidate = (id: string, clientName: string, fields: Partial<PaymentReminderCandidate>): PaymentReminderCandidate => ({
  clientId: id,
  clientName,
  overdueTotal: '1220.00',
  currency: 'EUR',
  invoiceCount: 1,
  installmentCount: 1,
  oldestDueDate: '2026-10-31',
  maxDaysOverdue: 51,
  recipient: { address: `amministrazione@${id}.example`, source: 'client', contactId: null },
  remindable: true,
  notRemindableReason: null,
  pendingReminder: null,
  lastSentReminder: null,
  sentRecently: false,
  bankCoverage: { state: 'covered_until', dueDate: '2026-10-31', coveredUntil: '2026-12-15', stale: false },
  possiblePayments: 0,
  ...fields,
});

export const DEMO_CANDIDATES: PaymentReminderCandidate[] = [
  candidate('rossi', 'Rossi Costruzioni Srl', {}),
  candidate('bianchi', 'Bianchi Impianti', {
    oldestDueDate: '2026-11-20',
    maxDaysOverdue: 31,
    bankCoverage: { state: 'not_covered', dueDate: '2026-11-20', coveredUntil: null, stale: false },
  }),
  candidate('verdi', 'Verdi & Figli', { bankCoverage: { state: 'covered_until', dueDate: '2026-10-31', coveredUntil: '2026-11-05', stale: true }, possiblePayments: 1 }),
];

export function BankCoveragePreview() {
  return (
    <>
      <Card title="Estratti conto vecchi: la fascia nelle pagine (demo)" className="span-12">
        <div className="conn-list">
          <BankCoverageBanner coverage={DEMO_COVERAGE} area="reminders" />
          <BankCoverageBanner coverage={DEMO_COVERAGE} area="accounts" />
          <BankCoverageBanner coverage={DEMO_COVERAGE} area="bank" />
          <BankCoverageBanner coverage={DEMO_COVERAGE} area="matches" />
        </div>
        <BankUploadCoverage coverage={DEMO_COVERAGE} />
      </Card>
      <Card title="Solleciti: fin dove si vede la banca (demo)" className="span-12">
        <ReminderPicker candidates={DEMO_CANDIDATES} selectable={false} allowSelectAll={false} matchesIncomplete />
        <Notice tone="info">In fondo alla conferma, scegliendoli tutti: {reminderBankWarning(DEMO_CANDIDATES)}</Notice>
      </Card>
    </>
  );
}
