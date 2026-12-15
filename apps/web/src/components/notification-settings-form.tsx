'use client';

// Modulo delle preferenze delle notifiche: i tipi con la spiegazione, il silenzio notturno e l'ora del
// riepilogo, nel fuso indicato dall'API. Si invia la versione mostrata; spegnere un tipo chiede conferma, perché gli
// avvisi in attesa di quel tipo non partiranno più. Le regole (riepilogo mai nel silenzio) le applica l'API.
import { NOTIFICATION_GROUP_VALUES, type NotificationSettingsResponse } from '@iconweave/contracts';
import { groupsTurnedOff } from '../lib/notification-forms';
import { GROUP_OFF_EFFECT, NOTIFICATION_GROUP } from '../lib/notification-labels';
import { ActionForm, CheckboxField, FieldGroup, FormActions, type ServerFormAction, SubmitButton, TextField } from './form';

export function NotificationSettingsForm({ settings, action }: { settings: NotificationSettingsResponse; action: ServerFormAction }) {
  const before = {
    approvalsEnabled: settings.approvalsEnabled,
    uncertainEnabled: settings.uncertainEnabled,
    failuresEnabled: settings.failuresEnabled,
    digestEnabled: settings.digestEnabled,
    modelBudgetEnabled: settings.modelBudgetEnabled,
    agentReportsEnabled: settings.agentReportsEnabled,
    modelOverridesEnabled: settings.modelOverridesEnabled,
    backupsEnabled: settings.backupsEnabled,
    agentTasksEnabled: settings.agentTasksEnabled,
  };
  const labelOf = (field: string) => NOTIFICATION_GROUP_VALUES.map((group) => NOTIFICATION_GROUP[group]).find((group) => group.field === field)?.label ?? field;
  return (
    <ActionForm
      action={action}
      spec="notificationSettings"
      label="Preferenze delle notifiche"
      confirm={(data) => {
        const off = groupsTurnedOff(before, data);
        if (off.length === 0) return null;
        return {
          title: off.length === 1 ? 'Spegnere questo tipo di avviso?' : 'Spegnere questi tipi di avviso?',
          message: `${off.map(labelOf).join(', ')}: gli avvisi di questo tipo ancora in attesa non partiranno più e i nuovi non arriveranno finché non lo riaccendi. Riaccenderlo non avvisa del passato. L'arresto di emergenza arriva comunque.`,
          confirmLabel: 'Salva',
        };
      }}
    >
      <input type="hidden" name="expectedVersion" value={settings.version} />
      <FieldGroup legend="Che cosa avvisare">
        {NOTIFICATION_GROUP_VALUES.map((group) => {
          const info = NOTIFICATION_GROUP[group];
          return (
            <CheckboxField
              key={group}
              name={info.field}
              label={info.label}
              defaultChecked={settings[info.field]}
              hint={info.text}
            />
          );
        })}
      </FieldGroup>
      <p className="card-note">{GROUP_OFF_EFFECT}</p>
      <FieldGroup legend={`Orari (ora di ${settings.timeZone === 'Europe/Rome' ? 'Roma' : settings.timeZone})`}>
        <TextField
          name="quietStart"
          label="Inizio del silenzio notturno"
          type="time"
          required
          defaultValue={settings.quietStart}
          hint="Da quest'ora gli avvisi aspettano e arrivano insieme, in un solo messaggio, alla fine del silenzio."
        />
        <TextField
          name="quietEnd"
          label="Fine del silenzio notturno"
          type="time"
          required
          defaultValue={settings.quietEnd}
          hint="Uguale all'inizio: nessun silenzio."
        />
        <TextField
          name="digestAt"
          label="Ora del riepilogo del mattino"
          type="time"
          required
          defaultValue={settings.digestAt}
          hint="Fuori dal silenzio notturno: un riepilogo dentro il silenzio non si può salvare."
        />
      </FieldGroup>
      <p className="card-note">
        L&apos;arresto di emergenza (attivato o tolto) e la notifica di prova arrivano sempre, anche di notte e con gli altri tipi spenti.
      </p>
      <FormActions>
        <SubmitButton>Salva le preferenze</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}
