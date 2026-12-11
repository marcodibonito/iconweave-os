'use client';

// Modulo del verbale di un gate: decisione, campi della sezione 28, per ogni evidenza del proprietario «Attesto» con la
// nota facoltativa e, solo con Go o Go limitato, per ogni evidenza del sistema non soddisfatta o non valutabile una
// casella di conferma; le condizioni per ripresentarsi solo con No-Go. La conferma ripete decisione ed evidenze. Qui
// non si decide nulla: l'API ricontrolla le evidenze di adesso e rifiuta un Go che non le conferma esattamente.
// Dalla puntata 83 il modulo offre, solo se ci sono, le note scritte nella guida al verbale: le inserisce un clic del
// proprietario nei soli campi delle note, mai le caselle né gli altri campi (components/gate-guide-notes.tsx).
import type { GateDecisionValue, GateDetailResponse } from '@iconweave/contracts';
import { useState } from 'react';
import { formatDate } from '../lib/format';
import { ackField, attestField, attestNoteField } from '../lib/gate-forms';
import { GATE_DECISION_TEXT, GATE_DOCUMENT_NOTE, gateConfirmText, gateEvidenceStatus, gateEvidenceText } from '../lib/gate-labels';
import type { FormState } from '../lib/form-state';
import {
  ActionForm,
  CheckboxField,
  FieldGroup,
  FieldMessage,
  FormActions,
  type ServerFormAction,
  SelectField,
  SubmitButton,
  TextAreaField,
  TextField,
} from './form';
import { GateGuideNotesImport } from './gate-guide-notes';

const value = (data: FormData, name: string): string => {
  const raw = data.get(name);
  return typeof raw === 'string' ? raw : '';
};

const codesFrom = (data: FormData, codes: readonly string[], field: (code: string) => string): string[] =>
  codes.filter((code) => data.get(field(code)) === 'on');

const DECISION_OPTIONS = (['go', 'go_limited', 'no_go'] as const).map((key) => ({ value: key, label: GATE_DECISION_TEXT[key].label }));

const isDecision = (raw: string): raw is GateDecisionValue => raw === 'go' || raw === 'go_limited' || raw === 'no_go';

export function GateDecisionForm({
  gate,
  action,
  initialState,
  today,
}: {
  gate: GateDetailResponse;
  action: ServerFormAction;
  initialState?: FormState;
  /** Oggi nel fuso Europe/Rome (minimo delle date). */
  today: string;
}) {
  const [decision, setDecision] = useState<string>('');
  const ownerCodes = gate.evidence.filter((item) => item.kind === 'owner').map((item) => item.code);
  const unmet = gate.unmetSystem;
  const go = decision === 'go' || decision === 'go_limited';
  const noGo = decision === 'no_go';
  const unmetEvidence = gate.evidence.filter((item) => unmet.includes(item.code));

  return (
    <ActionForm
      action={action}
      spec="gateDecision"
      label={`Verbale del gate ${gate.gateKey}`}
      {...(initialState ? { initialState } : {})}
      confirm={(data) => {
        const chosen = value(data, 'decision');
        return {
          ...gateConfirmText({
            gate: gate.gateKey,
            decision: isDecision(chosen) ? chosen : null,
            releasedVersion: value(data, 'releasedVersion'),
            attested: codesFrom(data, ownerCodes, attestField),
            acknowledged: chosen === 'no_go' ? [] : codesFrom(data, unmet, ackField),
          }),
          danger: false,
        };
      }}
    >
      <input type="hidden" name="expectedVersion" value={gate.version} />
      <p className="ui-hint">{GATE_DOCUMENT_NOTE} Nessun campo è precompilato: scrivi tu la decisione e il perché.</p>
      <div className="ui-form-grid">
        <SelectField
          name="decision"
          label="Decisione"
          required
          options={DECISION_OPTIONS}
          placeholder="Scegli la decisione"
          onValueChange={setDecision}
          hint="Go, Go con perimetro limitato o No-Go: è la tua decisione, il sistema non la propone."
        />
        <TextField name="releasedVersion" label="Versione rilasciata" required maxLength={100} hint="Per esempio il commit, il tag o il nome del rilascio." />
        <TextField name="ownerName" label="Owner (chi firma)" required maxLength={200} />
        <TextField name="reviewOn" label="Data di revisione" type="date" required hint={`Quando rivedere questa decisione: non prima di oggi (${formatDate(today)}).`} />
      </div>
      <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={2000} counter={{ maxChars: 2000 }} hint="Obbligatorio: finisce nell’audit." />

      <FieldGroup legend="Evidenze che attesti tu">
        <div className="ui-field-wide">
          <GateGuideNotesImport gate={gate.gateKey} codes={ownerCodes} />
        </div>
        {ownerCodes.length === 0 ? (
          <p className="card-note">Nessuna evidenza da attestare per questo gate.</p>
        ) : (
          ownerCodes.map((code) => {
            const text = gateEvidenceText(code);
            return (
              <div key={code} className="gate-attest ui-field-wide">
                <CheckboxField name={attestField(code)} label={`Attesto: ${text.title}`} hint={text.text} />
                <TextField name={attestNoteField(code)} label={`Nota su ${code} (facoltativa)`} maxLength={500} wide hint="Per esempio dove sta la prova." />
              </div>
            );
          })
        )}
        <p className="ui-hint ui-field-wide">Un’evidenza non attestata resta tale nel verbale: non blocca la firma, ma si vede.</p>
      </FieldGroup>

      {go && (
        <FieldGroup legend="Evidenze del sistema senza il dato">
          {unmetEvidence.length === 0 ? (
            <p className="card-note ui-field-wide">Adesso il sistema trova il dato per tutte le sue evidenze: non c’è nulla da confermare.</p>
          ) : (
            <>
              <p className="ui-hint ui-field-wide">
                Con un Go confermi una per una le evidenze che il sistema adesso non trova o non sa valutare. Se nel frattempo cambiano, l’API
                rifiuta la firma e lo dice.
              </p>
              {unmetEvidence.map((item) => {
                const status = gateEvidenceStatus(item);
                return (
                  <CheckboxField
                    key={item.code}
                    name={ackField(item.code)}
                    label={`Confermo di procedere: ${gateEvidenceText(item.code).title} (${status.label.toLowerCase()})`}
                  />
                );
              })}
            </>
          )}
          <div className="ui-field-wide">
            <FieldMessage name="acknowledgedUnmet" />
          </div>
        </FieldGroup>
      )}

      {noGo && (
        <TextAreaField
          name="resubmitConditions"
          label="Condizioni per ripresentarsi"
          required
          rows={3}
          maxLength={2000}
          counter={{ maxChars: 2000 }}
          hint="Obbligatorie con un No-Go: che cosa deve essere vero per ripresentare il rilascio."
        />
      )}

      <FieldGroup legend="Perimetro e condizioni (facoltativi)">
        <TextAreaField name="residualDefects" label="Difetti residui" rows={2} maxLength={2000} />
        <TextAreaField
          name="allowedCapabilities"
          label="Capability permesse"
          rows={2}
          maxLength={2000}
          hint="Solo testo del verbale: le capability si concedono in Impostazioni · Agenti, il verbale non le cambia."
        />
        <TextField
          name="approvedBudgetEur"
          label="Budget approvato (euro)"
          inputMode="decimal"
          placeholder="per esempio 400,00"
          hint="Solo testo del verbale: il tetto di spesa dei modelli non cambia."
        />
        <TextField name="delegationUntil" label="Durata della delega fino al" type="date" hint={`Dopo questo giorno le deleghe che chiedono questo gate si fermano; vuota, nessun limite. Non prima di oggi (${formatDate(today)}).`} />
        <TextAreaField name="revocationConditions" label="Condizioni di revoca" rows={2} maxLength={2000} />
      </FieldGroup>
      <FormActions>
        <SubmitButton pendingLabel="Firma in corso…">Firma il verbale</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
