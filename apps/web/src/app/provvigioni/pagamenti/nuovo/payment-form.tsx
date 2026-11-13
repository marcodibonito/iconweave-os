'use client';

// Registrazione di un pagamento già eseguito dal proprietario: agente, data, importo, prova, documento dell'agente
// facoltativo e righe liquidabili coperte con l'importo di ciascuna. Il sistema non paga nessuno (pagare è L3, fuori
// dal sistema). La somma delle righe è un aiuto alla compilazione in centesimi; il controllo vero lo fa l'API.
import { useState } from 'react';
import {
  ActionForm,
  FieldGroup,
  FormActions,
  type Option,
  SelectField,
  type ServerFormAction,
  SubmitButton,
  TextField,
} from '../../../../components/form';
import { amountInputOf, centsDecimal, inputCents } from '../../../../lib/commission-forms';
import { formatAmount } from '../../../../lib/format';
import { pickedSum, type PickRow, PickRows, usePick } from '../../pick-rows';

export function PaymentForm({
  action,
  agentId,
  agentName,
  currency,
  rows,
  invoices,
  invoicesHint,
  today,
  cancelHref,
}: {
  action: ServerFormAction;
  agentId: string;
  agentName: string;
  currency: string;
  rows: readonly PickRow[];
  invoices: readonly Option[];
  invoicesHint: string;
  today: string;
  cancelHref: string;
}) {
  const [pick, actions] = usePick();
  const [total, setTotal] = useState('');
  const sum = pickedSum(pick);
  const totalCents = inputCents(total);
  const sumText = formatAmount(centsDecimal(sum.cents), currency);
  const matches = totalCents !== null && sum.invalid === 0 && sum.count > 0 && totalCents === sum.cents;
  const amountText = totalCents === null ? 'l’importo indicato' : formatAmount(centsDecimal(totalCents), currency);

  return (
    <ActionForm
      action={action}
      spec="commissionPaymentCreate"
      label="Registrazione del pagamento"
      confirm={{
        title: 'Registri il pagamento?',
        message: `Registri che hai già pagato ${amountText} a ${agentName}, a copertura di ${sum.count === 1 ? '1 riga' : `${sum.count} righe`}. Il sistema non esegue pagamenti: prende nota di quello che hai fatto tu, con la prova. Un pagamento registrato non si annulla e non si cancella.`,
        confirmLabel: 'Registra il pagamento',
      }}
    >
      <p className="ui-form-note">
        Il sistema non paga nessuno: pagare un agente lo fai tu, fuori dal sistema (bonifico o altro). Qui registri il pagamento
        già eseguito, con la prova, e le righe che copre. I campi con * sono obbligatori.
      </p>
      <input type="hidden" name="supplierId" value={agentId} />
      <input type="hidden" name="currency" value={currency} />

      <PickRows
        rows={rows}
        checkbox="cover"
        listName="items"
        label="Righe liquidabili coperte"
        amountLabel="Importo coperto"
        currency={currency}
        state={pick}
        actions={actions}
      />

      <FieldGroup legend="Pagamento">
        <TextField name="paidOn" label="Pagato il" type="date" required defaultValue={today} hint="Il giorno in cui hai pagato: non nel futuro." />
        <TextField
          name="total"
          label={`Importo pagato (${currency})`}
          required
          inputMode="decimal"
          value={total}
          onValueChange={setTotal}
          hint="Deve essere uguale alla somma delle righe coperte."
        />
        <div className="ui-field ui-field-wide">
          <p className="cm-sum" aria-live="polite">
            <span>
              Somma delle righe: <strong>{sumText}</strong>
            </span>
            {sum.count > 0 && sum.invalid === 0 && (
              matches ? (
                <span className="cm-sum-ok">Uguale all&apos;importo pagato.</span>
              ) : (
                <>
                  <span className="cm-sum-diff">
                    {totalCents === null ? 'Importo pagato da indicare.' : 'Diversa dall’importo pagato: l’API la rifiuterebbe.'}
                  </span>
                  <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={() => setTotal(amountInputOf(centsDecimal(sum.cents)))}>
                    Usa la somma come importo
                  </button>
                </>
              )
            )}
          </p>
        </div>
        <TextField
          name="proofRef"
          label="Prova del pagamento"
          required
          wide
          maxLength={200}
          hint="Riferimento che lo dimostra, per esempio il CRO o TRN del bonifico. È unico: la stessa prova non si registra due volte."
        />
        <SelectField
          name="supplierInvoiceId"
          label="Documento dell'agente"
          wide
          placeholder="Nessun documento"
          options={invoices}
          hint={invoicesHint}
        />
      </FieldGroup>

      <FormActions>
        <SubmitButton pendingLabel="Registrazione…">Registra il pagamento</SubmitButton>
        <a className="ui-button ui-button-secondary" href={cancelHref}>
          Annulla
        </a>
      </FormActions>
    </ActionForm>
  );
}
