// Campi del contenuto di un compito, nel modulo di inserimento e in quello di modifica. Il collegamento è uno solo, scelto
// da un elenco; il battito del compito e il permesso di proporre email sono caselle (spente per difetto).
import type { AgentTaskDetailResponse } from '@iconweave/contracts';
import { CheckboxField, SelectField, TextAreaField, TextField } from '../../components/form';
import { Notice } from '../../components/ui';
import { EMAIL_PERMISSION_DELEGATED_HINT, EMAIL_PERMISSION_FIELD, EMAIL_PERMISSION_HINT, EMAIL_PERMISSION_LABEL } from '../../lib/agent-task-action-labels';
import { linkValue } from '../../lib/agent-task-forms';
import type { AgentTaskChoices } from './task-choices';

export function AgentTaskFields({
  task,
  choices,
  excludeAgent,
}: {
  task?: AgentTaskDetailResponse;
  choices: AgentTaskChoices;
  /** Agente da togliere dalla scelta (quello del compito principale, per un sotto-compito). */
  excludeAgent?: string;
}) {
  const current = task?.link ? linkValue(task.link) : '';
  // Il collegamento attuale resta scelto anche se non è fra le prime voci lette.
  const links =
    current !== '' && !choices.links.some((choice) => choice.value === current)
      ? [{ value: current, label: `${task?.link?.title ?? 'collegamento attuale'}` }, ...choices.links]
      : choices.links;
  return (
    <div className="ui-form-grid">
      {choices.partial && (
        <div className="ui-field-wide">
          <Notice tone="info">Alcuni elenchi di scelta non sono completi o non si leggono ora: se manca qualcosa, riprova più tardi.</Notice>
        </div>
      )}
      <TextField name="title" label="Titolo" required wide defaultValue={task?.title} maxLength={200} />
      <TextAreaField name="description" label="Descrizione" required defaultValue={task?.description} rows={5} maxLength={4000} hint="Che cosa chiedi all’agente. È un dato per l’agente, non un permesso: non cambia policy né capability." />
      <SelectField name="agentKey" label="Agente" required options={excludeAgent ? choices.agents.filter((agent) => agent.value !== excludeAgent) : choices.agents} defaultValue={task?.agentKey ?? ''} placeholder="Scegli l’agente" hint="Solo gli agenti attivi." />
      <TextField name="deadline" label="Scadenza" type="date" defaultValue={task?.deadline ?? undefined} hint="Facoltativa." />
      <TextField
        name="maxCostEur"
        label="Tetto di spesa dei modelli (€)"
        inputMode="decimal"
        defaultValue={task?.maxCostEur?.replace('.', ',') ?? undefined}
        hint="Facoltativo. Raggiunto il tetto, il battito non chiede più aggiornamenti per questo compito."
      />
      <SelectField name="link" label="Collegato a" options={links} defaultValue={current} placeholder="Nessun collegamento" hint="Facoltativo: un’iniziativa, una trattativa, un lead o un cliente." />
      <CheckboxField
        name="heartbeatEnabled"
        label="Battito acceso per questo compito"
        defaultChecked={task?.heartbeatEnabled ?? false}
        hint="Se il battito dell’azienda è acceso, l’agente ti dà un aggiornamento all’intervallo scelto in Impostazioni · Battito."
      />
      <CheckboxField
        name={EMAIL_PERMISSION_FIELD}
        label={EMAIL_PERMISSION_LABEL}
        defaultChecked={task?.mayProposeEmail ?? false}
        hint={task?.delegation?.outcome === 'allowed' && !task.delegation.takenOver ? `${EMAIL_PERMISSION_HINT} ${EMAIL_PERMISSION_DELEGATED_HINT}` : EMAIL_PERMISSION_HINT}
      />
    </div>
  );
}
