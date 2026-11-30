import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, rename, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  BACKUP_HEADER_BYTES,
  BACKUP_IV_BYTES,
  BACKUP_TAG_BYTES,
  backupKeyFingerprint,
  decodeBackupHeader,
  encodeBackupHeader,
  type BackupErrorCode,
} from '@iconweave/core';

// Cifratura delle copie: AES-256-GCM in streaming, il database non passa mai intero in memoria né in chiaro su disco
// durante la copia. Formato del file (`.iwbk`): intestazione di 25 byte (`IWBK`, versione, impronta della chiave, IV),
// che è anche il dato autenticato aggiuntivo; poi il testo cifrato; in fondo il tag di 16 byte. Un byte cambiato in
// qualunque punto ⇒ il tag non torna ⇒ `FILE_TAMPERED`. Una chiave diversa ⇒ l'impronta non coincide ⇒ `KEY_MISMATCH`,
// detto prima di provare a decifrare.

export class BackupFailure extends Error {
  constructor(readonly code: BackupErrorCode) {
    super(`Backup non riuscito: ${code}`);
    this.name = 'BackupFailure';
  }
}

export interface EncryptedFile {
  sizeBytes: number;
  /** SHA-256 del file cifrato, intestazione e tag compresi. */
  sha256: string;
}

/** Conta e calcola l'impronta dei byte che passano, senza cambiarli. */
function hashing(hash: ReturnType<typeof createHash>, counter: { bytes: number }): Transform {
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      counter.bytes += chunk.length;
      callback(null, chunk);
    },
  });
}

/**
 * Cifra `input` in `finalPath` passando da `finalPath + '.part'` (600, creato in esclusiva), poi fsync e rename atomico,
 * e fsync della cartella. In caso d'errore il `.part` si cancella. Lancia `BackupFailure('ENCRYPTION_FAILED')` per un
 * errore della cifratura o della scrittura; l'errore della sorgente si propaga com'è (il chiamante lo traduce).
 */
export async function encryptToFile(input: Readable, finalPath: string, key: Buffer): Promise<EncryptedFile> {
  const partPath = `${finalPath}.part`;
  const iv = randomBytes(BACKUP_IV_BYTES);
  const header = encodeBackupHeader({ fingerprint: backupKeyFingerprint(key), iv });
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const hash = createHash('sha256');
  const counter = { bytes: 0 };
  const handle = await open(partPath, 'wx', 0o600);
  let sourceFailed: unknown = null;
  input.once('error', (error) => {
    sourceFailed = error;
  });
  try {
    hash.update(header);
    counter.bytes += header.length;
    await handle.write(header);
    const out = createWriteStream('', { fd: handle.fd, autoClose: false });
    await pipeline(input, cipher, hashing(hash, counter), out);
    const tag = cipher.getAuthTag();
    hash.update(tag);
    counter.bytes += tag.length;
    await handle.write(tag);
    await handle.sync();
    await handle.close();
    await rename(partPath, finalPath);
    await fsyncDir(dirname(finalPath));
    return { sizeBytes: counter.bytes, sha256: hash.digest('hex') };
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(partPath).catch(() => undefined);
    if (sourceFailed !== null) throw sourceFailed;
    if (error instanceof BackupFailure) throw error;
    throw new BackupFailure('ENCRYPTION_FAILED');
  }
}

async function fsyncDir(path: string): Promise<void> {
  const dir = await open(path, 'r');
  try {
    await dir.sync();
  } catch {
    // alcuni file system non permettono l'fsync di una cartella: il rename resta atomico
  } finally {
    await dir.close();
  }
}

/** SHA-256 del file (cifrato). `FILE_MISSING` se non c'è. */
export async function fileSha256(path: string): Promise<string> {
  try {
    await stat(path);
  } catch {
    throw new BackupFailure('FILE_MISSING');
  }
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), new Transform({ transform(chunk: Buffer, _e, cb) { hash.update(chunk); cb(); } }));
  return hash.digest('hex');
}

/**
 * Decifra `encryptedPath` in `outPath` (600, creato in esclusiva) verificando il tag. Errori chiusi: `FILE_MISSING`,
 * `FILE_TAMPERED` (intestazione illeggibile, file troncato, tag sbagliato), `KEY_MISMATCH` (impronta della chiave
 * diversa). Con un errore `outPath` non resta su disco.
 */
export async function decryptToFile(encryptedPath: string, outPath: string, key: Buffer): Promise<void> {
  let size: number;
  try {
    size = (await stat(encryptedPath)).size;
  } catch {
    throw new BackupFailure('FILE_MISSING');
  }
  if (size < BACKUP_HEADER_BYTES + BACKUP_TAG_BYTES) throw new BackupFailure('FILE_TAMPERED');
  const source = await open(encryptedPath, 'r');
  let header: Buffer;
  let tag: Buffer;
  try {
    header = Buffer.alloc(BACKUP_HEADER_BYTES);
    tag = Buffer.alloc(BACKUP_TAG_BYTES);
    await source.read(header, 0, BACKUP_HEADER_BYTES, 0);
    await source.read(tag, 0, BACKUP_TAG_BYTES, size - BACKUP_TAG_BYTES);
  } finally {
    await source.close();
  }
  const decoded = decodeBackupHeader(header);
  if (!decoded.ok) throw new BackupFailure('FILE_TAMPERED');
  if (decoded.fingerprint !== backupKeyFingerprint(key)) throw new BackupFailure('KEY_MISMATCH');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(decoded.iv));
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const end = size - BACKUP_TAG_BYTES - 1;
  const out = await open(outPath, 'wx', 0o600);
  try {
    const writer = createWriteStream('', { fd: out.fd, autoClose: false });
    if (end >= BACKUP_HEADER_BYTES) {
      await pipeline(createReadStream(encryptedPath, { start: BACKUP_HEADER_BYTES, end }), decipher, writer);
    } else {
      // copia vuota: solo la verifica del tag
      decipher.final();
    }
    await out.sync();
    await out.close();
  } catch {
    await out.close().catch(() => undefined);
    await unlink(outPath).catch(() => undefined);
    throw new BackupFailure('FILE_TAMPERED');
  }
}
