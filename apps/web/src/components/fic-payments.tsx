// Registrazione su Fatture in Cloud di incassi, pagamenti e storni delle rate (puntata 58): stato della richiesta, comandi
// della rata (dalla scheda della fattura e dalla riconciliazione), collegamento del conto e stato onesto del collegamento
// di scrittura. Nessuna regola di dominio: lo stato lo dà l'API, le parole lib/fic-payment-labels.ts. Le azioni arrivano
// dal chiamante (le Server Actions vere o quelle dell'anteprima).
import type {
  FicPaymentAccountResponse,
  FicWriteConnectionResponse,
  InvoiceDirection,
  InvoicePaymentResponse,
  InvoicePaymentUpdateResponse,
  PaymentMatchInstallmentView,
} from '@iconweave/contracts';
import Link from 'next/link';
import { ActionForm, DialogButton, DialogCancel, FormActions, type ServerFormAction, SelectField, SubmitButton, TextAreaField, TextField } from './form';
import { DataList, Notice, Pill } from './ui';
import { formatAmount, formatDate, formatDateTime } from '../lib/format';
import {
  FIC_STATE_TONE,
  ficAccountLabel,
  ficAccountOptions,
  ficActionLabel,
  ficActionText,
  ficConfirmText,
  ficStateHint,
  ficUpdateHref,
  ficWriteConnectionLines,
} from '../lib/fic-payment-labels';

export function FicUpdateStatePill({ update }: { update: Pick<InvoicePaymentUpdateResponse, 'state'> }) {
  return <Pill tone={FIC_STATE_TONE[update.state.code]}>{update.state.label}</Pill>;
}

/** L'ultima richiesta della rata in breve: azione, stato, motivo, che cosa fare e il rimando giusto. */
export function FicUpdateSummary({ update }: { update: InvoicePaymentUpdateResponse }) {
  const hint = ficStateHint(update);
  return (
    <span className="ui-cell-stack">
      <span>
        {ficActionText(update.direction, update.action)} su Fatture in Cloud <FicUpdateStatePill update={update} />
      </span>
      {update.state.reason && update.state.code !== 'awaiting_approval' && <span className="ui-item-detail">{update.state.reason.text}</span>}
      {hint && <span className="ui-item-detail">{hint}</span>}
      <Link href={ficUpdateHref(update)}>{update.state.code === 'uncertain' ? 'Apri la riconciliazione' : 'Apri la richiesta di consenso'}</Link>
    </span>
  );
}

/** Si può preparare una registrazione sulla rata: non rimossa, da pagare in Fatture in Cloud, documento presente e non stornato. */
export function ficRegistrable(payment: Pick<InvoicePaymentResponse, 'removedAt' | 'status' | 'reconciliation'>): boolean {
  return payment.removedAt === null && payment.status === 'not_paid' && payment.reconciliation.notOpenReasons.length === 0;
}

interface InstallmentFicProps {
  direction: InvoiceDirection;
  invoiceNumber: string;
  payment: InvoicePaymentResponse;
  accounts: readonly FicPaymentAccountResponse[];
  /** L'ultima richiesta della rata, se c'è. */
  latest: InvoicePaymentUpdateResponse | null;
  /** Oggi a Roma: tetto del campo data. */
  today: string;
  create: ServerFormAction;
  /** Solo per una rata coperta per intero da un abbinamento: data e conto dal movimento. */
  fromMatch?: ServerFormAction | null;
}

/**
 * Comandi della rata: «Registra l'incasso» o «Registra il pagamento» (data, conto, nota), «Segna stornata» (nota) e, se la
 * rata è pagata in banca e non in Fatture in Cloud, la registrazione dall'abbinamento. Con una richiesta ancora attiva
 * mostra solo il suo stato.
 */
export function InstallmentFicActions({ direction, invoiceNumber, payment, accounts, latest, today, create, fromMatch = null }: InstallmentFicProps) {
  if (latest?.state.active) return <FicUpdateSummary update={latest} />;
  const previous = latest ? <FicUpdateSummary update={latest} /> : null;
  if (!ficRegistrable(payment)) return previous ?? <span className="ui-item-detail">Rata non aperta: niente da registrare.</span>;
  const options = ficAccountOptions(accounts);
  const base = { direction, invoiceNumber, amount: payment.amount, currency: payment.currency, dueDate: payment.dueDate };
  const allocated = payment.reconciliation.allocated !== '0.00' && payment.reconciliation.allocated !== '0';
  const paidLabel = ficActionLabel(direction, 'paid');
  return (
    <div className="ui-cell-stack">
      {previous}
      <div className="ui-button-row">
        {fromMatch && payment.reconciliation.situation === 'paid_at_bank_not_in_fic' && (
          <ActionForm action={fromMatch} label={`${paidLabel} dall’abbinamento`} confirm={ficConfirmText({ ...base, action: 'paid', fromMatch: true })}>
            <SubmitButton size="sm" pendingLabel="Preparazione…">
              Registra in Fatture in Cloud
            </SubmitButton>
          </ActionForm>
        )}
        <DialogButton
          label={paidLabel}
          title={`${paidLabel}: rata di ${formatAmount(payment.amount, payment.currency)}`}
          description={`Scadenza ${formatDate(payment.dueDate, 'long')}. Si registra un ${direction === 'issued' ? 'incasso' : 'pagamento'} già avvenuto, per l’intera rata: il sistema non esegue pagamenti.`}
        >
          {options.length === 0 ? (
            <Notice tone="info">
              Nessun conto di pagamento letto da Fatture in Cloud: arrivano con la prossima importazione. Senza un conto non si registra.
            </Notice>
          ) : (
            <ActionForm action={create} spec="ficPaymentCreate" label={paidLabel} confirm={ficConfirmText({ ...base, action: 'paid' })}>
              <input type="hidden" name="invoicePaymentId" value={payment.id} />
              <input type="hidden" name="action" value="paid" />
              <TextField
                name="paidOn"
                type="date"
                label={direction === 'issued' ? 'Data dell’incasso' : 'Data del pagamento'}
                required
                hint={`Non nel futuro (oggi è ${formatDate(today, 'long')}) e non prima dell’emissione del documento.`}
              />
              <SelectField
                name="ficPaymentAccountId"
                label="Conto di Fatture in Cloud"
                required
                options={options}
                placeholder="Scegli il conto"
                hint="Il conto su cui Fatture in Cloud registra il movimento."
              />
              <TextAreaField name="note" label="Nota (solo qui, non va a Fatture in Cloud)" rows={2} />
              <FormActions>
                <SubmitButton pendingLabel="Preparazione…">Prepara per il consenso</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          )}
        </DialogButton>
        {!allocated && (
          <DialogButton
            label="Segna stornata"
            title={`Segna stornata la rata di ${formatAmount(payment.amount, payment.currency)}`}
            description="Su Fatture in Cloud la rata diventa stornata: non entra più nel saldo. Non è una nota di credito e non annulla un incasso."
            variant="ghost"
          >
            <ActionForm action={create} spec="ficPaymentCreate" label="Segna stornata" confirm={ficConfirmText({ ...base, action: 'reversed' })}>
              <input type="hidden" name="invoicePaymentId" value={payment.id} />
              <input type="hidden" name="action" value="reversed" />
              <TextAreaField name="note" label="Nota (solo qui, non va a Fatture in Cloud)" rows={2} />
              <FormActions>
                <SubmitButton pendingLabel="Preparazione…">Prepara per il consenso</SubmitButton>
                <DialogCancel />
              </FormActions>
            </ActionForm>
          </DialogButton>
        )}
      </div>
    </div>
  );
}

/** Nella scheda della richiesta di consenso: rata, azione, data, conto e documento, dai dati della richiesta. */
export function FicUpdateFacts({ update }: { update: InvoicePaymentUpdateResponse }) {
  return (
    <DataList
      items={[
        {
          label: 'Documento',
          value: (
            <Link href={`/fatture/${encodeURIComponent(update.invoiceId)}`}>
              {update.direction === 'issued' ? 'Fattura emessa' : 'Fattura ricevuta'} {update.invoiceNumber}
              {update.counterpartyName ? ` · ${update.counterpartyName}` : ''}
            </Link>
          ),
        },
        { label: 'Rata', value: `${formatAmount(update.amount, update.currency)} · scadenza ${formatDate(update.dueDate, 'long')}` },
        { label: 'Che cosa cambia', value: update.action === 'reversed' ? 'La rata diventa stornata' : `La rata diventa ${update.direction === 'issued' ? 'incassata' : 'pagata'}` },
        { label: update.direction === 'issued' ? 'Data dell’incasso' : 'Data del pagamento', value: update.paidOn ? formatDate(update.paidOn, 'long') : null },
        { label: 'Conto di Fatture in Cloud', value: update.ficPaymentAccount ? `${update.ficPaymentAccount.name} (n. ${update.ficPaymentAccount.ficAccountId})` : null },
        { label: 'Origine', value: update.origin === 'match' ? 'Dall’abbinamento con i movimenti: data e conto del movimento' : 'Dalla scheda della fattura' },
        { label: 'Nota', value: update.note },
        { label: 'Stato', value: <FicUpdateStatePill update={update} /> },
        { label: 'Preparata il', value: formatDateTime(update.createdAt) },
      ]}
    />
  );
}

/** Collegamento di un conto di Iconweave OS a un conto di Fatture in Cloud, con la proposta (stesso IBAN o PayPal). */
export function BankAccountFicLink({
  bankAccountId,
  accounts,
  action,
}: {
  bankAccountId: string;
  accounts: readonly FicPaymentAccountResponse[];
  action: ServerFormAction;
}) {
  const current = accounts.find((account) => account.linkedBankAccountIds.includes(bankAccountId)) ?? null;
  const proposed = current ? null : (accounts.find((account) => account.proposedBankAccountIds.includes(bankAccountId)) ?? null);
  const options = ficAccountOptions(accounts);
  if (current && current.missingSince !== null) options.unshift({ value: current.id, label: `${ficAccountLabel(current)} — non più presente` });
  if (accounts.length === 0) {
    return <p className="card-note">Nessun conto di pagamento letto da Fatture in Cloud: arrivano con la prossima importazione delle fatture.</p>;
  }
  return (
    <>
      <p className="card-note">
        {current
          ? `Collegato a «${ficAccountLabel(current)}»: gli incassi e i pagamenti registrati da un abbinamento con i movimenti di questo conto vanno su quel conto di Fatture in Cloud.`
          : 'Non collegato: dagli abbinamenti con i movimenti di questo conto non si può registrare in Fatture in Cloud finché non scegli il conto.'}
      </p>
      {proposed && (
        <Notice tone="info">
          Proposta: «{ficAccountLabel(proposed)}» ({proposed.ibanMasked ? 'stesso IBAN' : 'per il nome'}). È solo una proposta: la applichi tu salvando.
        </Notice>
      )}
      <ActionForm key={current?.id ?? 'nessuno'} action={action} spec="bankAccountFicLink" label="Conto di Fatture in Cloud">
        <SelectField
          name="ficPaymentAccountId"
          label="Conto di Fatture in Cloud"
          wide
          options={options}
          placeholder="Nessun collegamento"
          defaultValue={current?.id ?? proposed?.id ?? null}
        />
        <FormActions>
          <SubmitButton size="sm">Salva il collegamento</SubmitButton>
        </FormActions>
      </ActionForm>
    </>
  );
}

/** Stato vero del collegamento di scrittura, in righe (Impostazioni e importazioni). */
export function FicWriteStatus({ connection }: { connection: FicWriteConnectionResponse | null }) {
  if (!connection) return <Notice tone="error">Lo stato della scrittura su Fatture in Cloud non si legge in questo momento.</Notice>;
  return (
    <ul className="ui-list">
      {ficWriteConnectionLines(connection).map((line) => (
        <li key={line.text}>
          <Pill tone={line.tone === 'success' ? 'success' : line.tone === 'error' ? 'danger' : 'neutral'}>
            {line.tone === 'success' ? 'Fatto' : line.tone === 'error' ? 'Manca' : 'Da sapere'}
          </Pill>{' '}
          {line.text}
        </li>
      ))}
    </ul>
  );
}

/**
 * In «Da guardare», per una rata pagata in banca e non in Fatture in Cloud: la registrazione dall'abbinamento (data e
 * conto dal movimento, li mette l'API). Con una richiesta ancora attiva sulla rata mostra solo il suo stato.
 */
export function MatchFicRegister({
  installment,
  active,
  action,
}: {
  installment: Pick<PaymentMatchInstallmentView, 'direction' | 'invoiceNumber' | 'amount' | 'currency' | 'dueDate' | 'situation'>;
  active: InvoicePaymentUpdateResponse | null;
  action: ServerFormAction;
}) {
  if (active) return <FicUpdateSummary update={active} />;
  if (installment.situation !== 'paid_at_bank_not_in_fic') return null;
  const confirm = ficConfirmText({
    direction: installment.direction,
    action: 'paid',
    invoiceNumber: installment.invoiceNumber,
    amount: installment.amount,
    currency: installment.currency,
    dueDate: installment.dueDate,
    fromMatch: true,
  });
  return (
    <ActionForm action={action} label="Registra in Fatture in Cloud" confirm={confirm}>
      <SubmitButton size="sm" variant="secondary" pendingLabel="Preparazione…">
        Registra in Fatture in Cloud
      </SubmitButton>
    </ActionForm>
  );
}
