import { randomBytes } from 'node:crypto';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { base32Encode, TOTP_DIGITS, TOTP_PERIOD_SECONDS } from '../auth/totp.js';

// `pnpm owner:setup`: genera i segreti del proprietario se mancano e li scrive in .env (permessi 600).
// I valori nuovi si mostrano una volta nel terminale del proprietario; quelli esistenti solo con --mostra.

const ISSUER = 'Iconweave OS';

export interface OwnerSetupOptions {
  envPath: string;
  /** File di partenza se .env non esiste ancora (di solito .env.example). */
  examplePath?: string;
  print: (line: string) => void;
  /** Mostra anche i segreti già presenti. */
  show?: boolean;
}

export interface OwnerSetupResult {
  generated: Array<'OWNER_API_TOKEN' | 'OWNER_TOTP_SECRET'>;
}

async function readOptional(path: string | undefined): Promise<string | undefined> {
  if (!path) return undefined;
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function getValue(lines: string[], key: string): string {
  const line = lines.find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : '';
}

function setValue(lines: string[], key: string, value: string): void {
  const index = lines.findIndex((l) => l.startsWith(`${key}=`));
  if (index === -1) {
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.push(`${key}=${value}`, '');
  } else {
    lines[index] = `${key}=${value}`;
  }
}

/** Indirizzo otpauth:// da aggiungere all'app di autenticazione. */
export function otpauthUri(secret: string, account: string): string {
  const label = encodeURIComponent(`${ISSUER}:${account}`).replace('%3A', ':');
  const params = `secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
  return `otpauth://totp/${label}?${params}`;
}

export async function runOwnerSetup(options: OwnerSetupOptions): Promise<OwnerSetupResult> {
  const existing = await readOptional(options.envPath);
  const source = existing ?? (await readOptional(options.examplePath)) ?? '';
  const lines = source.split('\n');
  const generated: OwnerSetupResult['generated'] = [];

  let token = getValue(lines, 'OWNER_API_TOKEN');
  if (!token) {
    token = randomBytes(32).toString('base64url');
    setValue(lines, 'OWNER_API_TOKEN', token);
    generated.push('OWNER_API_TOKEN');
  }
  let secret = getValue(lines, 'OWNER_TOTP_SECRET');
  if (!secret) {
    secret = base32Encode(randomBytes(20));
    setValue(lines, 'OWNER_TOTP_SECRET', secret);
    generated.push('OWNER_TOTP_SECRET');
  }

  const output = lines.join('\n');
  if (output !== existing) await writeFile(options.envPath, output, { mode: 0o600 });
  await chmod(options.envPath, 0o600);

  const account = getValue(lines, 'OWNER_EMAIL') || 'proprietario';
  const print = options.print;
  print(`File: ${options.envPath} (permessi 600)`);
  if (generated.includes('OWNER_API_TOKEN') || options.show) {
    print('');
    print(`Token del proprietario${generated.includes('OWNER_API_TOKEN') ? ' (nuovo)' : ''}:`);
    print(`  ${token}`);
  } else {
    print('Token del proprietario: già presente, non lo mostro (usa --mostra per vederlo).');
  }
  if (generated.includes('OWNER_TOTP_SECRET') || options.show) {
    print('');
    print(`Indirizzo per l'app di autenticazione${generated.includes('OWNER_TOTP_SECRET') ? ' (nuovo)' : ''}:`);
    print(`  ${otpauthUri(secret, account)}`);
  } else {
    print("Segreto TOTP: già presente, non lo mostro (usa --mostra per vederlo).");
  }
  print('');
  if (account === 'proprietario' || account.endsWith('@example.com')) {
    print('Imposta OWNER_EMAIL in .env con la tua email, poi esegui `pnpm db:seed`.');
  }
  if (generated.length > 0) print("Riavvia l'API perché legga i valori nuovi.");
  print('Non copiare questi valori in chat, nel repository, nei log o nel vault: restano solo in .env.');
  return { generated };
}
