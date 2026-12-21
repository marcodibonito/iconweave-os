// Fascia «estratti conto vecchi» (puntata 104): in cima alle pagine che dipendono dai movimenti della banca. Avvisa e basta,
// non blocca nulla. Server Component, solo testo e un rimando.
import type { BankCoverageResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { BANK_UPLOAD_HREF, type BankCoverageArea, bankCoverageNotice, bankUploadCoverage } from '../lib/bank-coverage-labels';

export function BankCoverageBanner({ coverage, area }: { coverage: BankCoverageResponse | null; area: BankCoverageArea }) {
  const notice = bankCoverageNotice(coverage, area);
  if (notice === null) return null;
  return (
    <section className="conn-banner conn-banner-aged" aria-label="Estratti conto vecchi o mancanti">
      <p>
        <strong className="mail-text">{notice.lines.join('; ')}</strong>. In questa pagina {notice.missing} <Link href={BANK_UPLOAD_HREF}>Carica un estratto</Link>
        {notice.advice !== null && `. ${notice.advice}`}
      </p>
    </section>
  );
}

/** Riga della pagina di caricamento: fino a che giorno arriva ogni conto attivo e da quando far partire il file nuovo. */
export function BankUploadCoverage({ coverage }: { coverage: BankCoverageResponse | null }) {
  const text = bankUploadCoverage(coverage);
  if (text === null) return null;
  return (
    <p className="card-note mail-text">
      Già caricati: {text.accounts}.{text.advice !== null && ` ${text.advice}`}
    </p>
  );
}
