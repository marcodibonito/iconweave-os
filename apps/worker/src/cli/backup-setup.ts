import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { BACKUP_KEY_BYTES, backupKeyFingerprint, parseBackupKey } from '@iconweave/core';

// `pnpm backup:setup`: genera la chiave di cifratura dei backup se manca e la scrive in `.env` (permessi 600) senza
// toccare le altre righe. La chiave nuova si mostra UNA volta nel terminale del proprietario, con l'avviso di salvarla
// nel gestore delle password: senza di lei le copie non si ripristinano. Una chiave già presente non si mostra mai (nessun
// `--mostra`): se ne dice solo l'impronta. Da eseguire solo nel proprio terminale, mai in chat né in CI.

export interface BackupSetupOptions {
  envPath: string;
  print: (line: string) => void;
}

export type BackupSetupOutcome = 'GENERATED' | 'ALREADY_PRESENT' | 'INVALID_PRESENT';

export interface BackupSetupResult {
  outcome: BackupSetupOutcome;
  /** Impronta della chiave (mai la chiave). */
  fingerprint: string | null;
}

async function readOptional(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

const KEY = 'BACKUP_ENCRYPTION_KEY';

export async function runBackupSetup(options: BackupSetupOptions): Promise<BackupSetupResult> {
  const { print } = options;
  const existing = await readOptional(options.envPath);
  const lines = (existing ?? '').split('\n');
  const index = lines.findIndex((line) => line.startsWith(`${KEY}=`));
  const current = index >= 0 ? (lines[index] as string).slice(KEY.length + 1).trim() : '';
  if (current) {
    const parsed = parseBackupKey(current);
    if (!parsed) {
      print(`${KEY} è già nel .env ma non è valida (servono ${BACKUP_KEY_BYTES} byte in base64): non la sostituisco.`);
      print('Se non hai copie cifrate con lei, toglila dal .env e ripeti pnpm backup:setup.');
      return { outcome: 'INVALID_PRESENT', fingerprint: null };
    }
    const fingerprint = backupKeyFingerprint(parsed);
    print(`${KEY} è già presente (impronta ${fingerprint}): non la mostro e non la cambio.`);
    print('Cambiarla renderebbe illeggibili le copie fatte finora.');
    return { outcome: 'ALREADY_PRESENT', fingerprint };
  }

  const key = randomBytes(BACKUP_KEY_BYTES);
  const value = key.toString('base64');
  if (index >= 0) lines[index] = `${KEY}=${value}`;
  else {
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.push(`${KEY}=${value}`, '');
  }
  await writeFile(options.envPath, lines.join('\n'), { mode: 0o600 });
  await chmod(options.envPath, 0o600);
  const fingerprint = backupKeyFingerprint(key);
  print(`Scritta ${KEY} nel .env (permessi 600). Impronta: ${fingerprint}.`);
  print('');
  print('Chiave nuova (la mostro solo adesso):');
  print(`  ${value}`);
  print('');
  print('Salvala SUBITO nel tuo gestore delle password: senza questa chiave le copie non si possono ripristinare.');
  print('Non copiarla in chat, nel repository, nei log o nel vault. Poi riavvia il worker.');
  return { outcome: 'GENERATED', fingerprint };
}
