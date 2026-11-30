'use server';

// Server Actions dei backup: inoltrano all'API con il cookie del proprietario, dopo il controllo con gli schemi dei
// contratti. «Copia adesso» e «Prova il ripristino» si limitano ad accodare: le esegue il worker. Un rifiuto che dipende
// dallo stato di adesso (già in corso, non configurati, copia non provabile, versione cambiata) ricarica la pagina e lo
// dice in parole, senza ritentare.
import type { BackupRunResponse, BackupSettingsResponse } from '@iconweave/contracts';
import { redirect } from 'next/navigation';
import { backupCreateSpec, backupRestoreTestSpec, backupSettingsSpec } from '../../../lib/backup-forms';
import { BACKUP_HREF, backupConflictOutcome, backupHref } from '../../../lib/backup-labels';
import type { FormState } from '../../../lib/form-state';
import { refreshPages, submitForm } from '../../../lib/submit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function requestBackup(form: FormData): Promise<FormState> {
  const result = await submitForm<BackupRunResponse>(backupCreateSpec, form, '/backups', 'POST');
  if (!result.ok) {
    const outcome = backupConflictOutcome(result.code);
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${BACKUP_HREF}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${backupHref(result.data.id)}?esito=copia-accodata`);
}

export async function requestRestoreTest(backupId: string, form: FormData): Promise<FormState> {
  // La Server Action si può chiamare anche fuori dall'interfaccia: l'identificativo deve avere la forma giusta.
  if (!UUID.test(backupId)) return { status: 'error', formError: 'Copia non riconosciuta.', fieldErrors: {} };
  const result = await submitForm<BackupRunResponse>(backupRestoreTestSpec, form, `/backups/${encodeURIComponent(backupId)}/restore-test`, 'POST');
  if (!result.ok) {
    const outcome = backupConflictOutcome(result.code);
    if (outcome === null) return result.state;
    refreshPages();
    redirect(`${backupHref(backupId)}?esito=${outcome}`);
  }
  refreshPages();
  redirect(`${backupHref(result.data.id)}?esito=prova-accodata`);
}

export async function saveBackupSettings(form: FormData): Promise<FormState> {
  const result = await submitForm<BackupSettingsResponse>(backupSettingsSpec, form, '/backups/settings', 'PUT');
  if (!result.ok) {
    if (result.code === 'BACKUP_SETTINGS_VERSION_CONFLICT') {
      refreshPages();
      redirect(`${BACKUP_HREF}?esito=impostazioni-in-conflitto`);
    }
    return result.state;
  }
  refreshPages();
  redirect(`${BACKUP_HREF}?esito=impostazioni-salvate`);
}
