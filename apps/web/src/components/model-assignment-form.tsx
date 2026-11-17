'use client';

// Cambio del modello di un agente, con «Annulla» e «Forza» (decisione del proprietario, 17/11/2026). Il modulo invia la
// voce principale, la riserva facoltativa, il livello di ragionamento e la versione letta. Se l'API risponde che la
// classe dei dati di un compito non ammette la voce (409 `MODEL_DATA_CLASS_VIOLATION`), il modulo resta com'è e mostra
// le violazioni in parole con due scelte: «Annulla» (nulla è salvato, si torna alla scelta) e «Forza» (motivo
// obbligatorio, poi una seconda conferma che ripete compito, dati, modello e regione). La forzatura parte con le
// violazioni esattamente come le ha date l'API; se nel frattempo l'elenco è cambiato (`MODEL_FORCE_MISMATCH`) il nuovo
// elenco sostituisce il vecchio e va confermato di nuovo. Cambiare una scelta del modulo toglie l'elenco: va risalvato.
// Testi dei dati sempre come testo semplice.
import type { ModelViolationResponse } from '@iconweave/contracts';
import { type FormEvent, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { type FormState, IDLE } from '../lib/form-state';
import { forceConfirmMessage, violationText } from '../lib/model-labels';
import {
  type AssignmentResult,
  CLOSED_VIOLATION_PANEL,
  FORCE_REASON_FIELD,
  FORCE_REASON_MAX,
  FORCE_VIOLATIONS_FIELD,
  violationPanelAfter,
  violationRefs,
} from '../lib/model-forms';
import { ActionForm, FormActions, type Option, SelectField, SubmitButton, TextAreaField } from './form';

const WATCHED = new Set(['primaryEntryId', 'fallbackEntryId', 'effort']);

export function ModelAssignmentForm({
  agentName,
  version,
  primaryId,
  fallbackId,
  effort,
  entries,
  efforts,
  action,
}: {
  agentName: string;
  /** Versione dell'assegnazione letta (0 se l'agente non ha mai avuto un modello). */
  version: number;
  primaryId: string | null;
  fallbackId: string | null;
  effort: string | null;
  /** Voci da scegliere, con la regione nel nome. */
  entries: readonly Option[];
  efforts: readonly Option[];
  action: (form: FormData) => Promise<AssignmentResult>;
}) {
  const [violations, setViolations] = useState<ModelViolationResponse[] | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [forcing, setForcing] = useState(false);
  const [round, setRound] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Elenco arrivato (o cambiato): il fuoco va al suo titolo, così il lettore di schermo lo legge.
  useEffect(() => {
    if (round > 0 && violations) headingRef.current?.focus();
  }, [round, violations]);

  async function submit(data: FormData): Promise<FormState> {
    const result = await action(data);
    const next = violationPanelAfter({ violations, mismatch, forcing }, result);
    setViolations(next.violations);
    setMismatch(next.mismatch);
    setForcing(next.forcing);
    if (result.kind === 'violations') {
      setRound((value) => value + 1);
      return IDLE;
    }
    // Riuscita: il pannello si chiude qui (la pagina vera poi reindirizza, l'anteprima no); il fuoco resta dov'è,
    // il messaggio di riuscita è annunciato da `role="status"`.
    return result.state;
  }

  function closePanel() {
    setViolations(CLOSED_VIOLATION_PANEL.violations);
    setForcing(CLOSED_VIOLATION_PANEL.forcing);
    setMismatch(CLOSED_VIOLATION_PANEL.mismatch);
  }

  function cancel() {
    closePanel();
    area.current?.querySelector<HTMLSelectElement>('select')?.focus();
  }

  function startForcing() {
    setForcing(true);
    // il campo del motivo compare al prossimo disegno
    requestAnimationFrame(() => area.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus());
  }

  // Una scelta cambiata rende vecchio l'elenco delle violazioni: si torna al salvataggio semplice.
  function onFieldChange(event: FormEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement & { name?: string };
    if (violations && target.name && WATCHED.has(target.name)) cancel();
  }

  const confirm = (data: FormData) =>
    data.get(FORCE_VIOLATIONS_FIELD) && violations
      ? {
          title: 'Confermi la forzatura della classe dei dati?',
          message: forceConfirmMessage(agentName, violations),
          confirmLabel: 'Forza per 30 giorni',
          danger: true,
        }
      : null;

  return (
    <ActionForm action={submit} spec="modelAssignment" label={`Cambia il modello di ${agentName}`} confirm={confirm}>
      <div ref={area} className="model-assignment">
        <div className="ui-form-grid" onChange={onFieldChange}>
          <input type="hidden" name="expectedVersion" value={version} />
          <SelectField
            name="primaryEntryId"
            label="Modello principale"
            required
            options={entries}
            defaultValue={primaryId}
            placeholder="Scegli una voce del catalogo"
          />
          <SelectField
            name="fallbackEntryId"
            label="Modello di riserva"
            options={entries}
            defaultValue={fallbackId}
            placeholder="Nessuna riserva"
            hint="Facoltativo: si usa se la principale non risponde. Anche la riserva deve rispettare la classe dei dati."
          />
          <SelectField name="effort" label="Livello di ragionamento" required options={efforts} defaultValue={effort} placeholder="Scegli il livello" />
        </div>

        {violations === null ? (
          <FormActions>
            <SubmitButton pendingLabel="Salvataggio…">Salva il modello</SubmitButton>
          </FormActions>
        ) : (
          <ModelViolationsPanel
            violations={violations}
            mismatch={mismatch}
            forcing={forcing}
            onCancel={cancel}
            onForce={startForcing}
            headingRef={headingRef}
          />
        )}
      </div>
    </ActionForm>
  );
}

/**
 * Violazioni della classe dei dati in parole, con «Annulla» e «Forza»; dopo «Forza», motivo obbligatorio e le violazioni
 * da confermare (campo nascosto, esattamente come le ha date l'API). Dentro il modulo del cambio di modello.
 */
export function ModelViolationsPanel({
  violations,
  mismatch,
  forcing,
  onCancel,
  onForce,
  headingRef,
}: {
  violations: readonly ModelViolationResponse[];
  mismatch: boolean;
  forcing: boolean;
  onCancel: () => void;
  onForce: () => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const headingId = useId();
  return (
    <section className="model-violations" aria-labelledby={headingId}>
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="model-violations-title">
        {mismatch ? 'L’elenco è cambiato: conferma di nuovo' : 'Il modello scelto non è ammesso per alcuni compiti'}
      </h3>
      <p className="model-violations-text">
        {mismatch
          ? 'Mentre confermavi, il sistema ha calcolato un elenco diverso da quello che avevi visto. Niente è stato salvato: leggi l’elenco nuovo e, se vuoi ancora forzare, conferma di nuovo.'
          : 'Niente è stato salvato. La classe dei dati di ogni compito la fissa il codice:'}
      </p>
      <ul className="model-violations-list">
        {violations.map((violation) => (
          <li key={`${violation.taskKey}-${violation.role}-${violation.entryId}`}>{violationText(violation)}</li>
        ))}
      </ul>
      {forcing ? (
        <>
          <p className="model-violations-text">
            La forzatura vale 30 giorni solo per questi compiti con questa voce, resta nell&apos;audit con il tuo motivo e si può
            revocare in ogni momento. Non rende lecito il trattamento: servono il DPA del fornitore e la valutazione d&apos;impatto.
          </p>
          <input type="hidden" name={FORCE_VIOLATIONS_FIELD} value={JSON.stringify(violationRefs(violations))} />
          <TextAreaField
            name={FORCE_REASON_FIELD}
            label="Motivo della forzatura"
            required
            rows={3}
            maxLength={FORCE_REASON_MAX}
            counter={{ maxChars: FORCE_REASON_MAX }}
            hint="Obbligatorio: finisce nell'audit e nella storia dell'agente."
          />
          <FormActions>
            <button type="button" className="ui-button ui-button-secondary" onClick={onCancel}>
              Annulla
            </button>
            <SubmitButton variant="danger" pendingLabel="Salvataggio…">
              Forza e salva
            </SubmitButton>
          </FormActions>
        </>
      ) : (
        <FormActions>
          <button type="button" className="ui-button ui-button-secondary" onClick={onCancel}>
            Annulla
          </button>
          <button type="button" className="ui-button ui-button-danger" onClick={onForce}>
            Forza
          </button>
        </FormActions>
      )}
    </section>
  );
}
