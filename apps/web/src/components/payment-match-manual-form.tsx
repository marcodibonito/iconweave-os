'use client';

// Abbinamento a mano dalla scheda del movimento (puntata 57): le rate che l'API dice compatibili (verso e valuta, con un
// residuo), ciascuna con la casella e l'importo (proposto il residuo, si può abbassare), una nota facoltativa e la
// conferma. La somma è un aiuto in centesimi; il controllo vero (residui del movimento e delle rate) lo fa l'API.
import { PAYMENT_MATCH_REASON_MAX } from '@iconweave/contracts';
import { pickedSum, type PickRow, PickRows, usePick } from '../app/provvigioni/pick-rows';
import { centsDecimal } from '../lib/commission-forms';
import { manualMatchConfirmWarnings } from '../lib/payment-match-forms';
import { formatAmount } from '../lib/format';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, TextAreaField } from './form';

export function ManualMatchForm({
  action,
  transactionId,
  rows,
  currency,
  residual,
  warnings = {},
}: {
  action: ServerFormAction;
  transactionId: string;
  rows: readonly PickRow[];
  currency: string;
  /** Quanto resta del movimento da abbinare, come lo dà l'API. */
  residual: string;
  /** Avviso in parole per rata (il movimento cita un'altra fattura, o precede l'emissione): ripetuto nella conferma. */
  warnings?: Readonly<Record<string, string>>;
}) {
  const [pick, actions] = usePick();
  const sum = pickedSum(pick);
  const warned = manualMatchConfirmWarnings(pick.checked, warnings);
  return (
    <ActionForm
      action={action}
      spec="paymentMatchConfirm"
      label="Abbinamento a mano"
      confirm={{
        title: 'Confermare l’abbinamento?',
        message: `Colleghi il movimento a ${sum.count === 1 ? '1 rata' : `${sum.count} rate`} per ${formatAmount(centsDecimal(sum.cents), currency)}.${warned ? ` ${warned} La scelta è tua: l’abbinamento si fa comunque.` : ''} Fatture in Cloud non cambia. Si può annullare dopo, con il motivo.`,
        confirmLabel: 'Conferma l’abbinamento',
      }}
    >
      <p className="ui-form-note">
        Restano da abbinare {formatAmount(residual, currency)}. Qui ci sono le rate ancora aperte del verso e della valuta del movimento, dalla più vicina per
        data. Fatture in Cloud non cambia: una rata pagata qui e non là resta da segnare a mano.
      </p>
      <input type="hidden" name="movement" value={transactionId} />
      <PickRows rows={rows} checkbox="rate" listName="rates" label="Rate da abbinare" amountLabel="Importo abbinato" currency={currency} state={pick} actions={actions} />
      <TextAreaField name="note" label="Nota (facoltativa)" rows={2} maxLength={PAYMENT_MATCH_REASON_MAX} />
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">Abbina</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
