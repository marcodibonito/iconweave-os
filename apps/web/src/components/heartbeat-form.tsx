'use client';

// Modulo del battito dei compiti: acceso o spento, intervallo (nessuno predefinito né proposto: senza una versione il
// campo è vuoto) e motivo obbligatorio. La conferma dice che cosa cambia (`heartbeatConfirmText`); la stima del mese la
// calcola l'API.
import type { AgentTaskHeartbeatResponse } from '@iconweave/contracts';
import { HEARTBEAT_INTERVAL_OPTIONS, heartbeatConfirmText } from '../lib/agent-task-labels';
import { ActionForm, CheckboxField, FormActions, SelectField, type ServerFormAction, SubmitButton, TextAreaField } from './form';

const value = (data: FormData, name: string): string => {
  const raw = data.get(name);
  return typeof raw === 'string' ? raw : '';
};

export function HeartbeatForm({ heartbeat, action }: { heartbeat: Pick<AgentTaskHeartbeatResponse, 'version' | 'enabled' | 'interval'>; action: ServerFormAction }) {
  return (
    <ActionForm
      action={action}
      spec="agentTaskHeartbeat"
      label="Battito dei compiti"
      confirm={(data) =>
        heartbeatConfirmText(heartbeat, { enabled: value(data, 'enabled') === 'on', interval: value(data, 'interval') === '' ? null : value(data, 'interval') })
      }
    >
      <input type="hidden" name="expectedVersion" value={heartbeat.version} />
      <div className="ui-form-grid">
        <CheckboxField name="enabled" label="Battito acceso" defaultChecked={heartbeat.enabled} hint="Spento per difetto. Acceso, chiede da solo gli aggiornamenti." />
        <SelectField
          name="interval"
          label="Intervallo"
          options={HEARTBEAT_INTERVAL_OPTIONS}
          defaultValue={heartbeat.interval ?? ''}
          placeholder="Scegli l’intervallo"
          hint="Nessun intervallo è proposto: per accenderlo scegline uno."
        />
      </div>
      <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} counter={{ maxChars: 500 }} hint="Obbligatorio: resta nella storia delle versioni." />
      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">Salva una versione nuova</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
