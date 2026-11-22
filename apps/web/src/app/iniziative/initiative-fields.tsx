// Campi del contenuto di un'iniziativa, nel modulo di inserimento e in quello di modifica. Il tipo si sceglie solo alla
// creazione. Rischi e alternative una per riga; le evidenze hanno righe numerate (quelle già scritte più tre vuote, al più
// venti): una riga lasciata vuota non si manda.
import type { InitiativeDetailResponse } from '@iconweave/contracts';
import { FieldGroup, FieldMessage, SelectField, TextAreaField, TextField } from '../../components/form';
import { CERTAINTY_OPTIONS, INITIATIVE_KIND_HINT, KIND_OPTIONS } from '../../lib/initiative-labels';
import { EMPTY_EVIDENCE_ROWS, MAX_EVIDENCE_ROWS } from '../../lib/initiative-forms';
import type { InitiativeChoices } from './initiative-choices';

export function InitiativeFields({ initiative, choices }: { initiative?: InitiativeDetailResponse; choices: InitiativeChoices }) {
  const evidence = initiative?.evidence ?? [];
  const rows = Math.min(MAX_EVIDENCE_ROWS, evidence.length + EMPTY_EVIDENCE_ROWS);
  return (
    <div className="ui-form-grid">
      {!initiative && (
        <SelectField
          name="kind"
          label="Tipo"
          required
          wide
          options={KIND_OPTIONS}
          defaultValue=""
          placeholder="Scegli strategica o ricerca"
          hint={`Strategica: ${INITIATIVE_KIND_HINT.strategic}. Ricerca: ${INITIATIVE_KIND_HINT.research}. Il tipo non cambia più.`}
        />
      )}
      <TextField name="title" label="Titolo" required wide defaultValue={initiative?.title} maxLength={200} />
      <TextAreaField name="objective" label="Obiettivo" required defaultValue={initiative?.objective} rows={3} maxLength={1000} hint="Che cosa si vuole ottenere, misurabile se si può." />
      <SelectField
        name="responsibleAgentKey"
        label="Agente responsabile"
        required
        options={choices.agents}
        defaultValue={initiative?.responsibleAgentKey ?? ''}
        placeholder="Scegli l’agente"
        hint="L’agente che seguirà il lavoro: oggi nessuno lo fa da sé (grado A)."
      />
      <TextField name="maxCostEur" label="Costo massimo (€)" inputMode="decimal" defaultValue={initiative?.maxCostEur?.replace('.', ',')} hint="Oltre questa cifra ci si ferma. Serve per autorizzare." />
      <TextField name="deadline" label="Scadenza" type="date" defaultValue={initiative?.deadline} hint="Serve per autorizzare, e non deve essere passata." />
      <TextAreaField name="completionCriterion" label="Criterio di completamento" defaultValue={initiative?.completionCriterion} rows={2} maxLength={1000} hint="Come si capisce che è fatta. Serve per autorizzare." />
      <TextAreaField name="stopRule" label="Regola di stop" defaultValue={initiative?.stopRule} rows={2} maxLength={1000} hint="Quando ci si ferma anche prima della scadenza. Serve per autorizzare." />
      <TextAreaField name="environment" label="Ambiente" defaultValue={initiative?.environment} rows={2} maxLength={1000} hint="Dove si prova (per esempio solo dati inventati, un cliente pilota)." />
      <TextAreaField
        name="alternatives"
        label="Alternative considerate"
        defaultValue={initiative?.alternatives.join('\n')}
        rows={4}
        hint="Una per riga, al più 10. Per autorizzare ne servono almeno tre (anche «non fare nulla»)."
      />
      <TextAreaField name="risks" label="Rischi" defaultValue={initiative?.risks.join('\n')} rows={3} hint="Uno per riga, al più 10." />
      <SelectField name="leadId" label="Lead collegato" options={choices.leads} defaultValue={initiative?.leadId ?? ''} placeholder="Nessun lead" />
      <SelectField name="opportunityId" label="Trattativa collegata" options={choices.opportunities} defaultValue={initiative?.opportunityId ?? ''} placeholder="Nessuna trattativa" />
      <div className="ui-field-wide">
        <FieldGroup legend="Evidenze">
          <p className="ui-hint ui-field-wide">Fonte e quanto è certa: un fatto verificato, un’inferenza dai dati o un’ipotesi. Per autorizzare ne serve almeno una.</p>
          <div className="ui-field-wide">
            <FieldMessage name="evidence" />
          </div>
          {Array.from({ length: rows }, (_, index) => {
            const item = evidence[index];
            return (
              <div key={index} className="ini-evidence-row ui-field-wide">
                <TextField name={`evidence.${index}.source`} label={`Fonte ${index + 1}`} defaultValue={item?.source} maxLength={500} />
                <SelectField name={`evidence.${index}.certainty`} label="Certezza" options={CERTAINTY_OPTIONS} defaultValue={item?.certainty ?? 'hypothesis'} />
                <TextField name={`evidence.${index}.note`} label="Nota" defaultValue={item?.note} maxLength={1000} />
              </div>
            );
          })}
        </FieldGroup>
      </div>
      {choices.partial && <p className="ui-hint ui-field-wide">Alcuni elenchi di scelta non sono completi: mostrano al più 100 voci.</p>}
    </div>
  );
}
