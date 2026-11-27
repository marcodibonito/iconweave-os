import type { ManualExpenseResponse } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ManualExpenseCancelForm, ManualExpenseDetails } from '../../../components/expenses';
import { ButtonLink, Card, Notice, PageHeader, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { expenseOutcome, MANUAL_EXPENSE_STATUS } from '../../../lib/expense-labels';
import { formatAmount, formatDate } from '../../../lib/format';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { cancelManualExpense } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Spesa · Iconweave OS' };

// Scheda di una spesa inserita a mano: dati, ricevuta (solo il riferimento), movimento di pagamento e annullamento con
// il motivo. Una spesa non si modifica: la correzione è una spesa nuova.
export default async function ManualExpensePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const raw = await searchParams;
  const href = `/spese/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ManualExpenseResponse>(`/manual-expenses/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const expense = result.data;
  const status = MANUAL_EXPENSE_STATUS[expense.status];
  const esito = Array.isArray(raw.esito) ? raw.esito[0] : raw.esito;
  const outcome = expenseOutcome(esito);

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Spesa a mano"
          title={`${formatAmount(expense.amount, expense.currency)} del ${formatDate(expense.spentOn)}`}
          back={{ href: '/spese', label: 'Spese' }}
          meta={<Pill tone={status.tone}>{status.label}</Pill>}
          actions={<ButtonLink href="/spese/nuova">Nuova spesa</ButtonLink>}
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {expense.status === 'cancelled' && (
        <Notice tone="info">Spesa annullata: non è più nell’elenco delle spese. Se andava corretta, inseriscine una nuova.</Notice>
      )}
      <Card title="Spesa">
        <ManualExpenseDetails expense={expense} />
      </Card>
      {expense.status === 'active' && (
        <Card title="Annulla la spesa">
          <ManualExpenseCancelForm action={cancelManualExpense.bind(null, expense.id)} />
        </Card>
      )}
    </WorkPage>
  );
}
