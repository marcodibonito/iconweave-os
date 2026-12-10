'use client';

// Concessione e modifica di una delega al CEO (puntata 80). I valori proposti si precompilano e si dicono «proposti, non
// approvati»; gli agenti no: nessuna casella è spuntata all'apertura. Sotto i campi l'anteprima in parole di ciò che il
// CEO potrà fare da solo, che la conferma ripete. La modifica dice mentre si scrive se allarga o restringe. L'autorità è
// il Governor: qui non si decide nulla.
import { DELEGATION_TARGET_AGENT_VALUES, type DelegationActivityResponse, type DelegationsResponse, type DelegationStateResponse } from '@iconweave/contracts';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { readDelegationTerms, targetField } from '../lib/delegation-forms';
import {
  addDays,
  delegationAgentName,
  delegationChangeConfirm,
  delegationChangeDirection,
  delegationGrantConfirm,
  type DelegationTerms,
  delegationTermsText,
  directionText,
  endOfRomeDay,
  lastExpiryDay,
  romeDayOf,
} from '../lib/delegation-labels';
import { formatDate } from '../lib/format';
import { centsToEuroInput } from '../lib/governance-forms';
import { centsText } from '../lib/governance-labels';
import { ActionForm, CheckboxField, DialogCancel, FieldGroup, FieldMessage, FormActions, type ServerFormAction, SubmitButton, TextAreaField, TextField } from './form';

/** Valori scritti adesso nel modulo che contiene `ref`; prima di ogni modifica, quelli iniziali. */
function useTerms(initial: DelegationTerms): { ref: RefObject<HTMLDivElement | null>; terms: DelegationTerms } {
  const ref = useRef<HTMLDivElement>(null);
  const [terms, setTerms] = useState(initial);
  useEffect(() => {
    const form = ref.current?.closest('form');
    if (!form) return undefined;
    const update = () => setTerms(readDelegationTerms(new FormData(form)));
    form.addEventListener('input', update);
    return () => form.removeEventListener('input', update);
  }, []);
  return { ref, terms };
}

function TermFields({ terms, lastDay, bounds, stopMax }: { terms: DelegationTerms; lastDay: string; bounds: DelegationsResponse['bounds']; stopMax: number }) {
  return (
    <>
      <FieldGroup legend="Per quali agenti può aprire compiti">
        {DELEGATION_TARGET_AGENT_VALUES.map((key) => (
          <CheckboxField key={key} name={targetField(key)} label={delegationAgentName(key)} defaultChecked={terms.targetAgents.includes(key)} />
        ))}
        <div className="ui-field-wide">
          <FieldMessage name="targetAgents" />
        </div>
      </FieldGroup>
      <FieldGroup legend="Limiti">
        <TextField
          name="maxPerDay"
          label="Compiti al giorno"
          required
          inputMode="numeric"
          defaultValue={String(terms.maxPerDay)}
          hint={`Da ${bounds.maxPerDay.min} a ${bounds.maxPerDay.max}, nel giorno di Roma.`}
        />
        <TextField
          name="maxCost"
          label="Tetto per compito (euro)"
          required
          inputMode="decimal"
          defaultValue={centsToEuroInput(Number(terms.maxCostCentsPerTask))}
          hint={`Spesa dei modelli di ogni compito aperto: al massimo ${centsText(bounds.maxCostCentsPerTask.max)}.`}
        />
        <TextField
          name="plafond"
          label="Plafond in tutto (euro)"
          required
          inputMode="decimal"
          defaultValue={centsToEuroInput(Number(terms.plafondCents))}
          hint={`Somma dei tetti dei compiti aperti, mai liberata: al massimo ${centsText(bounds.plafondCents.max)}.`}
        />
        <TextField
          name="stopAfterCancelled"
          label="Compiti annullati prima dell’arresto"
          required
          inputMode="numeric"
          defaultValue={String(terms.stopAfterCancelled)}
          hint={
            stopMax < bounds.stopAfterCancelled.max
              ? `Da ${bounds.stopAfterCancelled.min} a ${stopMax}: si può solo stringere.`
              : `Da ${bounds.stopAfterCancelled.min} a ${bounds.stopAfterCancelled.max}: raggiunto il numero, la delega è ferma per sempre.`
          }
        />
        <TextField
          name="expiresOn"
          label="Vale fino al"
          type="date"
          required
          defaultValue={romeDayOf(terms.expiresAt)}
          hint={`Fine di quella giornata, ora di Roma. Al più tardi il ${formatDate(lastDay)}.`}
        />
        <CheckboxField
          name="heartbeatAllowed"
          label="Il battito può lavorare sui compiti aperti"
          defaultChecked={terms.heartbeatAllowed}
          hint="Se lo ammetti, gli agenti spendono per i modelli su quei compiti senza altre tue conferme, entro il tetto di ogni compito. Se no, il battito aspetta la tua presa in carico."
        />
      </FieldGroup>
    </>
  );
}

function ReasonFields({ evidenceRequired }: { evidenceRequired: boolean }) {
  return (
    <>
      <TextAreaField name="reason" label="Motivo" required rows={2} maxLength={1000} hint="Resta nella storia della policy e nell’audit." />
      <TextAreaField
        name="evidence"
        label="Evidenze"
        required={evidenceRequired}
        rows={3}
        maxLength={4000}
        hint={evidenceRequired ? 'Su che cosa ti basi: dai più autonomia al CEO.' : 'Obbligatorie solo se la modifica allarga la delega.'}
      />
    </>
  );
}

function PreviewLines({ lines }: { lines: readonly string[] }) {
  return (
    <ul className="em-steps">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/** Concessione del grado B, con i valori proposti (non approvati) precompilati. */
export function DelegationGrantForm({ overview, activity, action }: { overview: DelegationsResponse; activity: DelegationActivityResponse; action: ServerFormAction }) {
  const { proposed, bounds, evaluatedAt, maxDays } = overview;
  const initial: DelegationTerms = {
    targetAgents: [],
    maxPerDay: proposed.maxPerDay,
    maxCostCentsPerTask: proposed.maxCostCentsPerTask,
    plafondCents: proposed.plafondCents,
    heartbeatAllowed: proposed.heartbeatAllowed,
    expiresAt: endOfRomeDay(addDays(romeDayOf(evaluatedAt), proposed.durationDays)),
    stopAfterCancelled: proposed.stopAfterCancelled,
  };
  const { ref, terms } = useTerms(initial);
  return (
    <ActionForm
      action={action}
      spec="delegationGrant"
      label="Concedi la delega al CEO"
      confirm={(data) => delegationGrantConfirm(delegationTermsText(readDelegationTerms(data), activity.gates))}
    >
      <input type="hidden" name="expectedVersion" value={String(overview.policyVersion)} />
      <p className="ui-hint">
        Numeri e scadenza qui sotto sono <strong>proposti, non approvati</strong>: valgono solo se li confermi. Gli agenti li scegli tu.
      </p>
      <TermFields terms={initial} lastDay={lastExpiryDay(evaluatedAt, maxDays)} bounds={bounds} stopMax={bounds.stopAfterCancelled.max} />
      <ReasonFields evidenceRequired />
      <div ref={ref} role="region" aria-label="Anteprima della delega">
        <h3 className="ui-step-title">Con questi valori</h3>
        <PreviewLines lines={delegationTermsText(terms, activity.gates)} />
      </div>
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">Concedi la delega</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

/** Modifica dei limiti di una delega in vigore: dice se allarga o restringe. */
export function DelegationUpdateForm({
  overview,
  delegation,
  activity,
  action,
}: {
  overview: Pick<DelegationsResponse, 'policyVersion' | 'bounds' | 'maxDays'>;
  delegation: DelegationStateResponse;
  activity: DelegationActivityResponse;
  action: ServerFormAction;
}) {
  const { ref, terms } = useTerms(delegation);
  const direction = delegationChangeDirection(delegation, terms);
  return (
    <ActionForm
      action={action}
      spec="delegationUpdate"
      label="Modifica la delega"
      confirm={(data) => {
        const next = readDelegationTerms(data);
        return delegationChangeConfirm(delegationChangeDirection(delegation, next), delegationTermsText(next, activity.gates));
      }}
    >
      <input type="hidden" name="expectedVersion" value={String(overview.policyVersion)} />
      <input type="hidden" name="delegationId" value={delegation.id} />
      <input type="hidden" name="currentExpiresAt" value={delegation.expiresAt} />
      <TermFields terms={delegation} lastDay={lastExpiryDay(delegation.grantedAt, overview.maxDays)} bounds={overview.bounds} stopMax={delegation.stopAfterCancelled} />
      <ReasonFields evidenceRequired={direction.looser.length > 0} />
      <div ref={ref}>
        <p className="card-note" role="status">
          {directionText(direction)}
        </p>
      </div>
      <FormActions>
        <SubmitButton pendingLabel="Attendi…">Salva la modifica</SubmitButton>
        <DialogCancel />
      </FormActions>
    </ActionForm>
  );
}
