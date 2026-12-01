// Moduli della conservazione (Impostazioni · Conservazione): «Pulisci adesso» senza dati (l'autore è nella sessione) e la
// nuova versione dei giorni da tenere dal modulo HTML al corpo di `PUT /retention/settings`, con la versione mostrata. Le
// regole sono quelle di @iconweave/contracts e dell'API; qui si traduce soltanto. Provato in retention-labels.test.ts.
import { type RetentionSettingsUpdateInput, retentionRunCreateSchema, retentionSettingsUpdateSchema } from '@iconweave/contracts';
import { type FormSpec, text } from './crm-forms';

export const retentionRunSpec: FormSpec<Record<string, never>> = { fields: [], schema: retentionRunCreateSchema, read: () => ({}) };

function integer(form: FormData, name: string, fallback: number): number {
  const value = text(form, name).trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : fallback;
}

export const retentionSettingsSpec: FormSpec<RetentionSettingsUpdateInput> = {
  fields: ['domainEventsDays', 'reason'],
  schema: retentionSettingsUpdateSchema,
  read: (form) => {
    const reason = text(form, 'reason').trim();
    return {
      expectedVersion: integer(form, 'expectedVersion', -1),
      // un valore che lo schema rifiuta col suo messaggio
      domainEventsDays: integer(form, 'domainEventsDays', Number.NaN),
      ...(reason === '' ? {} : { reason }),
    };
  },
};

export const RETENTION_FORM_SPECS = {
  retentionRun: retentionRunSpec,
  retentionSettings: retentionSettingsSpec,
} as const;
