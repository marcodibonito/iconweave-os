// Moduli dei backup (Impostazioni · Backup): «Copia adesso» e «Prova il ripristino» senza dati (l'autore è nella
// sessione, la copia nell'indirizzo), e le impostazioni a versioni dal modulo HTML al corpo di `PUT /backups/settings`
// (sostituzione completa, con la versione mostrata). Le regole sono quelle di @iconweave/contracts e dell'API; qui si
// traduce soltanto. Provato in backup-labels.test.ts.
import {
  type BackupSettingsUpdateInput,
  backupCreateSchema,
  backupRestoreTestSchema,
  backupSettingsUpdateSchema,
} from '@iconweave/contracts';
import { checked, type FormSpec, text } from './crm-forms';

export const backupCreateSpec: FormSpec<Record<string, never>> = { fields: [], schema: backupCreateSchema, read: () => ({}) };
export const backupRestoreTestSpec: FormSpec<Record<string, never>> = { fields: [], schema: backupRestoreTestSchema, read: () => ({}) };

/** Intero scritto nel campo; altrimenti un valore che lo schema rifiuta col suo messaggio. */
function integer(form: FormData, name: string): number {
  const value = text(form, name).trim();
  return /^\d{1,4}$/.test(value) ? Number(value) : Number.NaN;
}

function version(form: FormData): number {
  const value = text(form, 'expectedVersion').trim();
  return /^\d{1,9}$/.test(value) ? Number(value) : -1;
}

export const backupSettingsSpec: FormSpec<BackupSettingsUpdateInput> = {
  fields: ['enabled', 'dailyTime', 'keepCount', 'restoreTestEveryDays', 'reason'],
  schema: backupSettingsUpdateSchema,
  read: (form) => {
    const reason = text(form, 'reason').trim();
    return {
      expectedVersion: version(form),
      enabled: checked(form, 'enabled'),
      dailyTime: text(form, 'dailyTime').trim(),
      keepCount: integer(form, 'keepCount'),
      restoreTestEveryDays: integer(form, 'restoreTestEveryDays'),
      ...(reason === '' ? {} : { reason }),
    };
  },
};

export const BACKUP_FORM_SPECS = {
  backupCreate: backupCreateSpec,
  backupRestoreTest: backupRestoreTestSpec,
  backupSettings: backupSettingsSpec,
} as const;
