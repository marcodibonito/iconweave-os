'use client';

// Moduli della catena commerciale (puntata 82): avvio con il tetto in euro scritto dal proprietario (nessun valore
// proposto) e la conferma finale che ripete passi, costo massimo, tetto e che nulla parte verso il cliente; annullamento
// con il motivo e la conferma che dice che un passo già partito arriva in fondo. I valori si ricontrollano nella Server
// Action e nell'API.
import { normalizeChainCap, startConfirmText } from '../lib/commercial-chain-forms';
import { eurText } from '../lib/model-budget-labels';
import { ActionForm, CheckboxField, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

export function StartChainForm({
  action,
  opportunityId,
  stepLines,
  maxCostEur,
}: {
  action: ServerFormAction;
  opportunityId: string;
  stepLines: readonly string[];
  maxCostEur: string;
}) {
  return (
    <ActionForm
      action={action}
      spec="commercialChainStart"
      label="Prepara l’offerta per il consenso"
      confirm={(data) => {
        const capEur = normalizeChainCap(String(data.get('capEur') ?? ''));
        const text = startConfirmText({ stepLines, maxCostEur, capEur });
        return { title: 'Avviare la catena commerciale?', message: text.message, details: text.details, confirmLabel: 'Avvia la catena' };
      }}
    >
      <input type="hidden" name="opportunityId" value={opportunityId} />
      <input type="hidden" name="expectedMaxCostEur" value={maxCostEur} />
      <TextField
        name="capEur"
        label="Tetto della catena (euro)"
        required
        inputMode="decimal"
        hint={`Scrivilo tu: nessun valore è proposto. Un passo il cui costo massimo non ci sta più non parte e la catena si ferma. Costo massimo di tutti i passi: ${eurText(maxCostEur)}.`}
      />
      <CheckboxField
        name="acceptCapBelowMax"
        label="Parti anche se il tetto è sotto il costo massimo"
        hint="Serve solo con un tetto più basso del costo massimo: la catena potrebbe fermarsi prima della fine."
      />
      <FormActions>
        <SubmitButton pendingLabel="Avvio…">Prepara l’offerta per il consenso</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

export function CancelChainForm({ action, confirmText }: { action: ServerFormAction; confirmText: string }) {
  return (
    <ActionForm
      action={action}
      spec="commercialChainCancel"
      label="Annulla la catena"
      confirm={{ title: 'Annullare la catena?', message: `${confirmText} Non si annulla.`, confirmLabel: 'Annulla la catena', danger: true }}
    >
      <TextAreaField name="reason" label="Motivo dell’annullamento" required maxLength={500} hint="Finisce nell’audit insieme all’annullamento." />
      <FormActions>
        <SubmitButton variant="danger" size="sm" pendingLabel="Annullamento…">
          Annulla la catena
        </SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
