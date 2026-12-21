// Fino a che giorno si vede la banca (puntata 104), in parole. Giorni, soglia e copertura li dà l'API. Un testo di qui non
// dice mai che un cliente ha pagato o non ha pagato: solo che cosa si vede negli estratti caricati. Logica pura, provata in
// bank-coverage-labels.test.ts.
import type { BankAccountCoverageResponse, BankCoverageResponse, PaymentReminderCandidate, ReminderBankCoverage } from '@iconweave/contracts';
import { countLabel, formatDate } from './format';

export const BANK_UPLOAD_HREF = '/banca/carica';
export const MATCHES_HREF = '/banca/riconciliazione';

/** Pagine con la fascia: che cosa comporta un estratto vecchio o mai caricato. */
export const BANK_COVERAGE_AREAS = {
  bank: 'i movimenti successivi mancano finché non carichi un estratto nuovo.',
  matches: 'un pagamento arrivato dopo non ha ancora una proposta.',
  accounts: 'cassa e saldi non contano i movimenti successivi. La copertura mese per mese è nella sezione Cassa.',
  reminders: 'un incasso arrivato dopo non si vede. Carica gli estratti prima di sollecitare.',
} as const;
export type BankCoverageArea = keyof typeof BANK_COVERAGE_AREAS;

const behind = (data: BankCoverageResponse): BankAccountCoverageResponse[] => data.accounts.filter((account) => account.state !== 'fresh');

/** Il periodo di un CSV o Excel va dal primo all'ultimo movimento: ripartendo dal giorno dopo può restare un buco. */
export const BANK_DOWNLOAD_ADVICE =
  'Fai partire il file nuovo dall’ultimo giorno già caricato, compreso: così non restano buchi, e i movimenti già presenti non si duplicano.';

const downloadAdvice = (accounts: readonly BankAccountCoverageResponse[]): string | null =>
  accounts.some((account) => account.coveredUntil !== null) ? BANK_DOWNLOAD_ADVICE : null;

/** Pagina di caricamento: l'ultimo giorno coperto di ogni conto attivo, anche recente, e il consiglio; null se non si sa. */
export function bankUploadCoverage(data: BankCoverageResponse | null): { accounts: string; advice: string | null } | null {
  if (data === null || data.accounts.length === 0) return null;
  const accounts = data.accounts.map((account) => `${account.name}: ${account.coveredUntil === null ? 'nessun estratto' : `fino al ${formatDate(account.coveredUntil)}`}`);
  return { accounts: accounts.join('; '), advice: downloadAdvice(data.accounts) };
}

/** Fascia di una pagina: una riga per conto vecchio o mai caricato; null se non ce ne sono o non si sa (`data` null). */
export function bankCoverageNotice(data: BankCoverageResponse | null, area: BankCoverageArea): { lines: string[]; missing: string; advice: string | null } | null {
  const accounts = data === null ? [] : behind(data);
  if (accounts.length === 0) return null;
  return {
    lines: accounts.map((account) =>
      account.state === 'never'
        ? `${account.name}: nessun estratto caricato`
        : `${account.name}: movimenti fino al ${formatDate(account.coveredUntil)}, ${countLabel(account.days ?? 0, 'giorno', 'giorni')} fa`,
    ),
    missing: BANK_COVERAGE_AREAS[area],
    advice: downloadAdvice(accounts),
  };
}

/** Riga di «Da guardare» in Home, o null (anche senza conti attivi). */
export function bankCoverageWatch(data: BankCoverageResponse | null): { title: string; detail: string; href: string } | null {
  const accounts = data === null ? [] : behind(data);
  if (accounts.length === 0) return null;
  const detail = accounts.map((account) => `${account.name}, ${account.state === 'never' ? 'mai caricato' : `fino al ${formatDate(account.coveredUntil)}`}`).join('; ');
  return { title: 'Estratti conto da caricare', detail, href: BANK_UPLOAD_HREF };
}

/** Riga di un cliente da sollecitare. */
export function reminderCoverageText(coverage: ReminderBankCoverage): string {
  if (coverage.state === 'no_account') return 'Nessun conto attivo in Banca: qui un pagamento non si vede.';
  if (coverage.state === 'covered_until') return `La banca si vede fino al ${formatDate(coverage.coveredUntil)}: un pagamento dopo quel giorno non compare.`;
  return `Gli estratti caricati non coprono la scadenza del ${formatDate(coverage.dueDate)} e i giorni subito dopo: un pagamento può non comparire.`;
}

/** «C'è un'entrata che potrebbe pagarla», o null. */
export function possiblePaymentsText(candidate: Pick<PaymentReminderCandidate, 'possiblePayments' | 'installmentCount'>): string | null {
  if (candidate.possiblePayments === 0) return null;
  if (candidate.possiblePayments > 1) return `${countLabel(candidate.possiblePayments, 'proposta', 'proposte')} di abbinamento da guardare: sono entrate che potrebbero pagare le sue rate.`;
  return `C’è un’entrata che potrebbe ${candidate.installmentCount === 1 ? 'pagarla' : 'pagare le sue rate'}.`;
}

export const POSSIBLE_PAYMENTS_INCOMPLETE =
  'I movimenti da abbinare sono troppi per confrontarli tutti: dove non è indicata un’entrata possibile, può esserci lo stesso.';

const MAX_NAMES = 3;

/** «questo cliente», «tutti i clienti scelti», «Alfa, Beta e altri 2» */
function whom(rows: readonly PaymentReminderCandidate[], chosen: number): string {
  if (rows.length === chosen) return chosen === 1 ? 'questo cliente' : 'tutti i clienti scelti';
  const names = rows.slice(0, MAX_NAMES).map((row) => row.clientName).join(', ');
  return rows.length > MAX_NAMES ? `${names} e altri ${rows.length - MAX_NAMES}` : names;
}

/** Avvertenza in fondo alla conferma, solo per i clienti scelti: una frase per gli estratti, una per le entrate da guardare. */
export function reminderBankWarning(chosen: readonly PaymentReminderCandidate[]): string | null {
  const blind = chosen.filter((row) => row.bankCoverage.state !== 'covered_until' || row.bankCoverage.stale);
  const possible = chosen.filter((row) => row.possiblePayments > 0);
  const parts = [
    blind.length > 0 && `Estratti conto vecchi o mancanti per ${whom(blind, chosen.length)}: un pagamento recente può non comparire.`,
    possible.length > 0 && `Entrate da guardare nella riconciliazione per ${whom(possible, chosen.length)}.`,
  ].filter((part): part is string => part !== false);
  return parts.length === 0 ? null : parts.join(' ');
}
