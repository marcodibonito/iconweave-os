// Processo isolato che estrae il testo da un PDF non fidato. Lo avvia solo `extractPdfText`, con il modello dei
// permessi di Node.js: lettura del disco limitata a questo file e alla libreria, nessuna scrittura, nessuna rete,
// nessun processo o thread figlio, nessun modulo nativo, nessuna generazione di codice da testo, nessuna variabile
// d'ambiente. Il PDF arriva da stdin, il risultato esce su stdout come JSON. Nessuno script del PDF viene eseguito:
// PDF.js non esegue JavaScript dei documenti senza un visualizzatore, e `isEvalSupported` è spento.
// Solo sintassi TypeScript cancellabile: si esegue anche dai sorgenti, con la rimozione dei tipi di Node.js.

interface TextItemLike {
  str?: unknown;
  hasEOL?: unknown;
}

const MAX_TEXT = 200_000;

function write(result: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(result));
}

async function main(): Promise<void> {
  const [libraryPath, maxPagesArg] = process.argv.slice(2);
  const maxPages = Number(maxPagesArg);
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const data = new Uint8Array(Buffer.concat(chunks));
  const pdfjs = (await import(libraryPath ?? '')) as {
    getDocument(options: Record<string, unknown>): {
      promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: TextItemLike[] }> }> }>;
    };
  };
  let document;
  try {
    document = await pdfjs.getDocument({
      data,
      isEvalSupported: false,
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      stopAtErrors: true,
      verbosity: 0,
    }).promise;
  } catch (error) {
    write({ status: (error as { name?: unknown } | null)?.name === 'PasswordException' ? 'encrypted' : 'unreadable' });
    return;
  }
  if (!Number.isInteger(document.numPages) || document.numPages < 1) {
    write({ status: 'unreadable' });
    return;
  }
  if (document.numPages > maxPages) {
    write({ status: 'too_many_pages', pages: document.numPages });
    return;
  }
  let text = '';
  for (let n = 1; n <= document.numPages && text.length < MAX_TEXT; n++) {
    const page = await document.getPage(n);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (typeof item.str === 'string') text += item.str + (item.hasEOL === true ? '\n' : ' ');
    }
    text += '\n';
  }
  write({ status: 'ok', pages: document.numPages, text: text.slice(0, MAX_TEXT) });
}

main().catch(() => {
  write({ status: 'unreadable' });
});
