import { EXPENSE_TEXT_LIMITS, type ExpenseCategoriesResponse, type UnclassifiedListResponse } from '@iconweave/contracts';
import { ActionForm, FieldGroup, FormActions, SelectField, SubmitButton, TextAreaField, TextField } from '../../../components/form';
import { Card, Notice, PageHeader, buttonClass } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { formatSignedAmount } from '../../../lib/commission-labels';
import { categoriesNotice, categoryOptions, expenseOutcome, MANUAL_PAYMENT_NOTE, RECEIPT_NOTE } from '../../../lib/expense-labels';
import { paymentCandidatesQuery } from '../../../lib/expense-params';
import { formatDate } from '../../../lib/format';
import type { SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createManualExpense } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuova spesa · Iconweave OS' };

const BASE = '/spese/nuova';

const first = (value: string | string[] | undefined): string => (Array.isArray(value) ? (value[0] ?? '') : (value ?? '')).trim();

// Spesa inserita a mano, in euro, con il riferimento della ricevuta (il file non si conserva). Il pagamento si sceglie
// facoltativamente tra le uscite da classificare dello stesso importo: prima si cerca con l'importo (modulo GET), poi si
// sceglie. La categoria la sceglie il proprietario tra quelle lette da Fatture in Cloud.
export default async function NewExpensePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const raw = await searchParams;
  const amountInput = first(raw.importo).slice(0, 20);
  const candidatesQuery = amountInput === '' ? null : paymentCandidatesQuery(amountInput);
  const [categories, candidates] = await Promise.all([
    apiGet<ExpenseCategoriesResponse>('/expenses/categories'),
    candidatesQuery === null ? Promise.resolve(null) : apiGet<UnclassifiedListResponse>(`/expenses/unclassified${candidatesQuery}`),
  ]);
  if (categories.kind === 'unreachable') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = expenseOutcome(first(raw.esito) || undefined);
  const options = categories.kind === 'ok' ? categoryOptions(categories.data) : [];
  const notice = categories.kind === 'ok' ? categoriesNotice(categories.data) : 'Le categorie non si leggono in questo momento: riprova tra poco.';
  const movementOptions =
    candidates?.kind === 'ok'
      ? candidates.data.items.map((row) => ({
          value: row.transactionId,
          label: `${formatDate(row.bookingDate)} · ${formatSignedAmount(row.amount, row.currency)} · ${row.accountName}${row.counterpartyName ? ` · ${row.counterpartyName}` : ''}`,
        }))
      : [];

  return (
    <WorkPage
      section="spese"
      header={
        <PageHeader
          eyebrow="Spese"
          title="Nuova spesa"
          back={{ href: '/spese', label: 'Spese' }}
          meta={<span>Una spesa senza fattura (per esempio uno scontrino), in euro. Per correggerla dopo si annulla e se ne inserisce una nuova.</span>}
        />
      }
    >
      {outcome && <Notice tone={outcome.tone}>{outcome.text}</Notice>}
      {notice && <Notice tone="info">{notice}</Notice>}
      <Card title="Pagamento (facoltativo)">
        <p className="card-note">{MANUAL_PAYMENT_NOTE}</p>
        <form className="gov-filters" action={BASE} method="get" aria-label="Cerca il pagamento per importo">
          <div className="ui-field">
            <label className="ui-label" htmlFor="cerca-importo">
              Importo della spesa
            </label>
            <input id="cerca-importo" name="importo" className="ui-input" inputMode="decimal" defaultValue={amountInput} placeholder="per esempio 12,50" maxLength={20} />
          </div>
          <div className="gov-filters-actions">
            <button type="submit" className={buttonClass('secondary')}>
              Cerca le uscite
            </button>
          </div>
        </form>
        {amountInput !== '' && candidatesQuery === null && <Notice tone="error">Importo non valido: per esempio 12,50 (maggiore di zero, al massimo 2 decimali).</Notice>}
        {candidates?.kind === 'error' && <Notice tone="error">{candidates.message}</Notice>}
        {candidates?.kind === 'ok' && (
          <p className="card-note">
            {movementOptions.length === 0
              ? 'Nessuna uscita da classificare con questo importo: puoi registrare la spesa senza pagamento collegato.'
              : `${movementOptions.length === 1 ? 'Un’uscita' : `${movementOptions.length} uscite`} con questo importo: scegli quella giusta qui sotto, se c’è.`}
          </p>
        )}
      </Card>
      <Card title="Spesa">
        <ActionForm
          action={createManualExpense}
          spec="manualExpense"
          label="Nuova spesa"
          confirm={{
            title: 'Registrare la spesa?',
            message: 'La spesa entra nell’elenco delle spese. Non si modifica: per correggerla si annulla e se ne inserisce una nuova.',
            confirmLabel: 'Registra la spesa',
          }}
        >
          <div className="ui-form-grid">
            <TextField name="spentOn" label="Giorno della spesa" type="date" required hint="Non nel futuro." />
            <TextField name="amount" label="Importo in euro" required inputMode="decimal" defaultValue={candidatesQuery === null ? '' : amountInput} placeholder="12,50" />
            <TextField name="counterparty" label="Controparte" required maxLength={EXPENSE_TEXT_LIMITS.counterparty} hint="Chi l’ha incassata: il negozio, il fornitore." />
            {options.length > 0 ? (
              <SelectField name="categoryId" label="Categoria" required options={options} placeholder="Scegli la categoria" />
            ) : (
              <p className="ui-form-note">Nessuna categoria da scegliere: senza categoria la spesa non si registra.</p>
            )}
            <TextAreaField name="description" label="Descrizione" required wide rows={2} maxLength={EXPENSE_TEXT_LIMITS.description} />
          </div>
          <FieldGroup legend="Ricevuta">
            <p className="ui-form-note ui-field-wide">{RECEIPT_NOTE}</p>
            <TextField name="receiptNumber" label="Numero" maxLength={EXPENSE_TEXT_LIMITS.receiptNumber} />
            <TextField name="receiptDate" label="Data" type="date" />
            <TextField name="receiptIssuer" label="Emittente" maxLength={EXPENSE_TEXT_LIMITS.receiptIssuer} />
          </FieldGroup>
          {movementOptions.length > 0 && (
            <SelectField
              name="bankTransactionId"
              label="Movimento di pagamento"
              options={movementOptions}
              placeholder="Nessun movimento collegato"
              hint="Deve avere lo stesso importo della spesa."
            />
          )}
          <FormActions>
            <SubmitButton pendingLabel="Registrazione…">Registra la spesa</SubmitButton>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
