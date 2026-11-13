import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { F24_PDF_LIMITS } from '@iconweave/core';

// Estrazione del testo da un PDF non fidato (allegati della posta), con PDF.js (pdfjs-dist, Mozilla) in un processo
// separato e chiuso dal modello dei permessi di Node.js. Tetti: dimensione (prima di avviare il processo), pagine,
// tempo massimo (poi il processo si uccide), memoria. Ogni problema è un esito, mai un'eccezione: chi chiama crea
// comunque una bozza da compilare, con un avviso.

export type PdfTextResult =
  | { status: 'ok'; pages: number; text: string }
  | { status: 'too_large'; bytes: number }
  | { status: 'too_many_pages'; pages: number | null }
  | { status: 'encrypted' }
  | { status: 'unreadable' }
  | { status: 'timeout' };

export interface PdfLimits {
  maxBytes: number;
  maxPages: number;
  timeoutMs: number;
}

const here = fileURLToPath(import.meta.url);
/** Dai sorgenti (prove) si esegue il file TypeScript, dalla compilazione quello JavaScript. */
const childPath = join(dirname(here), here.endsWith('.ts') ? 'child.ts' : 'child.js');

function libraryPaths(): { entry: string; root: string } {
  const entry = realpathSync(fileURLToPath(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs')));
  return { entry, root: dirname(dirname(dirname(entry))) };
}

/** Argomenti del processo isolato: si possono controllare nelle prove. */
export function sandboxArguments(maxPages: number): string[] {
  const { entry, root } = libraryPaths();
  return [
    '--permission',
    `--allow-fs-read=${root}`,
    `--allow-fs-read=${realpathSync(childPath)}`,
    '--disallow-code-generation-from-strings',
    '--max-old-space-size=256',
    '--no-warnings',
    realpathSync(childPath),
    entry,
    String(maxPages),
  ];
}

const MAX_OUTPUT = 1_000_000;

export async function extractPdfText(bytes: Uint8Array, limits: PdfLimits = F24_PDF_LIMITS): Promise<PdfTextResult> {
  if (bytes.length > limits.maxBytes) return { status: 'too_large', bytes: bytes.length };
  let args: string[];
  try {
    args = sandboxArguments(limits.maxPages);
  } catch {
    return { status: 'unreadable' };
  }
  return new Promise<PdfTextResult>((resolve) => {
    // Nessuna variabile d'ambiente: il processo non vede credenziali né indirizzi.
    const child = spawn(process.execPath, args, { env: {}, stdio: ['pipe', 'pipe', 'ignore'], cwd: dirname(childPath) });
    let output = '';
    let settled = false;
    const finish = (result: PdfTextResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill('SIGKILL');
      resolve(result);
    };
    const timer = setTimeout(() => finish({ status: 'timeout' }), limits.timeoutMs);
    timer.unref?.();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output += chunk;
      if (output.length > MAX_OUTPUT) finish({ status: 'unreadable' });
    });
    child.on('error', () => finish({ status: 'unreadable' }));
    child.on('close', () => {
      try {
        const parsed = JSON.parse(output) as { status?: unknown; pages?: unknown; text?: unknown };
        if (parsed.status === 'ok' && typeof parsed.text === 'string' && typeof parsed.pages === 'number') {
          finish({ status: 'ok', pages: parsed.pages, text: parsed.text });
        } else if (parsed.status === 'too_many_pages') {
          finish({ status: 'too_many_pages', pages: typeof parsed.pages === 'number' ? parsed.pages : null });
        } else if (parsed.status === 'encrypted') {
          finish({ status: 'encrypted' });
        } else {
          finish({ status: 'unreadable' });
        }
      } catch {
        finish({ status: 'unreadable' });
      }
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(Buffer.from(bytes));
  });
}
