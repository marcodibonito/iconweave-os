// PDF e messaggi di prova per la posta. Mai in produzione. Non avendo un F24 vero del commercialista, i modelli qui
// riproducono solo le etichette del modello ministeriale («SALDO FINALE», «Data del versamento»): il riconoscimento
// va tarato su un modello reale.

/** PDF minimo e valido (testo in Helvetica, una pagina per elemento), costruito a mano: nessuna libreria. */
export function makeTestPdf(pages: readonly (readonly string[])[], options: { encrypted?: boolean } = {}): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const contentIds: number[] = [];
  for (const lines of pages) {
    const ops = ['BT', '/F1 10 Tf', '40 800 Td', '12 TL'];
    for (const line of lines) ops.push(`(${line.replace(/[\\()]/g, (c) => `\\${c}`)}) Tj T*`);
    ops.push('ET');
    const stream = ops.join('\n');
    contentIds.push(add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`));
  }
  const pagesId = objects.length + pages.length + 1;
  const pageIds = contentIds.map((content) =>
    add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 1 0 R >> >> /Contents ${content} 0 R >>`,
    ),
  );
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);
  const catalog = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let encrypt: number | null = null;
  if (options.encrypted) {
    // Gestore standard con una password utente sconosciuta: il lettore chiede la password.
    const hex = (seed: string) => Buffer.from(seed.repeat(32).slice(0, 32), 'latin1').toString('hex');
    encrypt = add(`<< /Filter /Standard /V 1 /R 2 /Length 40 /P -44 /O <${hex('o')}> /U <${hex('u')}> >>`);
  }
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  const id = '<0123456789abcdef0123456789abcdef>';
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R${encrypt ? ` /Encrypt ${encrypt} 0 R /ID [${id} ${id}]` : ''} >>\n`;
  out += `startxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Un F24 di prova: saldo finale e data di versamento se indicati, più eventuali righe in più (anche ostili). */
export function f24Pdf(options: { amount?: string | null; dueOn?: string | null; extra?: readonly string[] } = {}): Buffer {
  const lines = [
    'MODELLO DI PAGAMENTO UNIFICATO F24',
    'CONTRIBUENTE  CODICE FISCALE 12345678903',
    'Data di nascita 01/02/1980',
    'SEZIONE ERARIO  1001  2026  250,00',
    ...(options.extra ?? []),
    `SALDO FINALE EURO ${options.amount ?? ''}`,
    ...(options.dueOn ? [`Data del versamento ${options.dueOn}`] : []),
  ];
  return makeTestPdf([lines]);
}

/** Codifica base64url come quella di Gmail. */
export const base64url = (data: Buffer | string): string => Buffer.from(data).toString('base64url');
