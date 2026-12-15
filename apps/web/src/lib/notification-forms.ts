// Modulo delle preferenze delle notifiche Telegram: dal modulo HTML al corpo di `PUT /notifications/settings`
// (sostituzione completa, con la versione mostrata dalla pagina). Le regole sono quelle di @iconweave/contracts e
// dell'API (riepilogo mai nel silenzio); qui si traduce soltanto. Provato in notification-forms.test.ts.
import { type NotificationSettingsUpdate, notificationSettingsUpdateSchema } from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';

export const NOTIFICATION_SETTINGS_FIELDS = [
  'approvalsEnabled',
  'uncertainEnabled',
  'failuresEnabled',
  'digestEnabled',
  'modelBudgetEnabled',
  'agentReportsEnabled',
  'modelOverridesEnabled',
  'backupsEnabled',
  'agentTasksEnabled',
  'quietStart',
  'quietEnd',
  'digestAt',
] as const;

/** Versione letta: un numero intero; altrimenti un valore che lo schema rifiuta (non 0, che vorrebbe dire «mai salvate»). */
function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

export const notificationSettingsSpec: FormSpec<NotificationSettingsUpdate> = {
  fields: NOTIFICATION_SETTINGS_FIELDS,
  schema: notificationSettingsUpdateSchema,
  read: (form) => ({
    expectedVersion: version(form),
    approvalsEnabled: checked(form, 'approvalsEnabled'),
    uncertainEnabled: checked(form, 'uncertainEnabled'),
    failuresEnabled: checked(form, 'failuresEnabled'),
    digestEnabled: checked(form, 'digestEnabled'),
    modelBudgetEnabled: checked(form, 'modelBudgetEnabled'),
    agentReportsEnabled: checked(form, 'agentReportsEnabled'),
    modelOverridesEnabled: checked(form, 'modelOverridesEnabled'),
    backupsEnabled: checked(form, 'backupsEnabled'),
    agentTasksEnabled: checked(form, 'agentTasksEnabled'),
    quietStart: text(form, 'quietStart').trim(),
    quietEnd: text(form, 'quietEnd').trim(),
    digestAt: text(form, 'digestAt').trim(),
  }),
};

/** Esiti mostrati dopo il ricaricamento della pagina (`?esito=`): solo questi valori. */
export const SETTINGS_OUTCOMES = {
  'preferenze-salvate': { tone: 'success', text: 'Preferenze salvate: valgono dal prossimo controllo del worker, entro un minuto.' },
  'preferenze-in-conflitto': {
    tone: 'error',
    text: "Le preferenze erano state cambiate da un'altra parte (per esempio un'altra scheda) dopo che le avevi aperte: le tue modifiche non sono state salvate. La pagina mostra ora quelle salvate: controllale e ripeti la modifica se serve ancora.",
  },
} as const satisfies Record<string, { tone: 'success' | 'error'; text: string }>;

export type SettingsOutcome = keyof typeof SETTINGS_OUTCOMES;

export function readSettingsOutcome(value: string | string[] | undefined): SettingsOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(SETTINGS_OUTCOMES, text) ? (text as SettingsOutcome) : null;
}

/**
 * Gruppi spenti con questo invio che prima erano accesi: per la conferma (gli avvisi in attesa di quei tipi non
 * partiranno più).
 */
export function groupsTurnedOff(before: Readonly<Record<EnabledField, boolean>>, form: FormData): EnabledField[] {
  return ENABLED_FIELDS.filter((field) => before[field] && !checked(form, field));
}

export const ENABLED_FIELDS = ['approvalsEnabled', 'uncertainEnabled', 'failuresEnabled', 'digestEnabled', 'modelBudgetEnabled', 'agentReportsEnabled', 'modelOverridesEnabled', 'backupsEnabled', 'agentTasksEnabled'] as const;
export type EnabledField = (typeof ENABLED_FIELDS)[number];

export const NOTIFICATION_FORM_SPECS = {
  notificationSettings: notificationSettingsSpec,
} as const;
