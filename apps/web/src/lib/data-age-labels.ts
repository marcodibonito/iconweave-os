// Dati letti da tempo (puntata 101) in parole: quando è stata l'ultima lettura riuscita e che cosa può mancare. Se una
// lettura è vecchia lo dice l'API, dalla stessa risposta dei collegamenti. Logica pura, provata in data-age-labels.test.ts.
import { type ConnectionsResponse, DATA_READ_CONNECTION, type DataReadKeyValue, type DataReadResponse } from '@iconweave/contracts';
import { countLabel, formatDay } from './format';

/** Pagine con la fascia: le letture da cui dipendono e che cosa può mancare se sono vecchie. */
export const DATA_AGE_AREAS = {
  invoices: { reads: ['fatture_in_cloud'], missing: 'mancano i documenti, gli incassi e i pagamenti registrati dopo.' },
  dashboard: { reads: ['fatture_in_cloud'], missing: 'i numeri di questa pagina non contano i documenti, gli incassi e i pagamenti registrati dopo.' },
  accounts: {
    reads: ['fatture_in_cloud'],
    missing: 'competenza, crediti e debiti non contano ciò che è stato registrato dopo. La cassa viene dagli estratti conto.',
  },
  reminders: { reads: ['fatture_in_cloud'], missing: 'alcuni clienti potrebbero aver già pagato. Importa le fatture prima di sollecitare.' },
  mail: { reads: ['mail_leads', 'mail_f24'], missing: 'i messaggi arrivati dopo non compaiono.' },
  calendar: { reads: ['calendar'], missing: 'le scadenze nuove o cambiate dopo possono mancare sul calendario Google. Lo scadenzario resta giusto.' },
} as const satisfies Record<string, { reads: readonly DataReadKeyValue[]; missing: string }>;
export type DataAgeArea = keyof typeof DATA_AGE_AREAS;

const READ_TEXT: Readonly<Record<DataReadKeyValue, { name: string; last: string; href: string; label: string }>> = {
  fatture_in_cloud: { name: 'fatture', last: 'Fatture lette l’ultima volta', href: '/fatture/importazioni', label: 'Apri le importazioni' },
  mail_leads: { name: 'posta commerciale', last: 'Posta commerciale letta l’ultima volta', href: '/posta/letture', label: 'Apri le letture' },
  mail_f24: { name: 'F24 dalla posta', last: 'F24 cercati nella posta l’ultima volta', href: '/posta/letture', label: 'Apri le letture' },
  calendar: { name: 'calendario', last: 'Calendario sincronizzato l’ultima volta', href: '/calendario/sincronizzazioni', label: 'Apri le sincronizzazioni' },
};

/** Le tre pagine delle letture: che cosa succede a una lettura automatica persa. L'API non conosce gli orari. */
export const MISSED_READ_NOTE =
  'Se all’ora prevista il computer dorme o il worker è fermo, la lettura automatica parte appena tornano attivi: una volta sola, anche dopo ' +
  'più giorni. A computer spento non parte nulla. Dopo un errore di rete il worker riprova altre due volte, a distanza di 15 minuti.';

/** «Fatture lette l'ultima volta il 9 dic 2026, 10 giorni fa» */
const ageText = (row: DataReadResponse): string => `${READ_TEXT[row.read].last} il ${formatDay(row.lastSucceededAt)}, ${countLabel(row.days ?? 0, 'giorno', 'giorni')} fa`;

const toRenew = (data: ConnectionsResponse, read: DataReadKeyValue): boolean =>
  data.connections.some((row) => row.connection === DATA_READ_CONNECTION[read] && row.state === 'to_renew');

const staleReads = (data: ConnectionsResponse, reads: readonly DataReadKeyValue[]): DataReadResponse[] =>
  data.reads.filter((row) => row.state === 'stale' && reads.includes(row.read));

/**
 * Fascia di una pagina, o null se i dati sono recenti, mai letti o non si sa (`data` null). `renewalShown`: la pagina ha già
 * la fascia «da rinnovare» di quel collegamento, che dice già da quando è fermo.
 */
export function dataAgeNotice(
  data: ConnectionsResponse | null,
  area: DataAgeArea,
  options: { renewalShown?: boolean } = {},
): { lines: string[]; missing: string; href: string; label: string } | null {
  if (data === null) return null;
  const { reads, missing } = DATA_AGE_AREAS[area];
  const rows = staleReads(data, reads).filter((row) => !(options.renewalShown && toRenew(data, row.read)));
  const [first] = rows;
  if (first === undefined) return null;
  return { lines: rows.map(ageText), missing, href: READ_TEXT[first.read].href, label: READ_TEXT[first.read].label };
}

/** Riga di «Da guardare» in Home: solo le letture vecchie il cui collegamento non ha già la riga «da rinnovare». */
export function dataAgeWatch(data: ConnectionsResponse): { title: string; detail: string; href: string } | null {
  const rows = staleReads(data, data.reads.map((row) => row.read))
    .filter((row) => !toRenew(data, row.read))
    .sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  const [oldest] = rows;
  if (oldest === undefined) return null;
  const detail = rows.map((row) => `${READ_TEXT[row.read].name}, ${countLabel(row.days ?? 0, 'giorno', 'giorni')} fa`).join('; ');
  return { title: 'Letture ferme da tempo', detail: `Ultima riuscita: ${detail}`, href: READ_TEXT[oldest.read].href };
}

/** Avvertenza in fondo alla conferma dei solleciti, o null. */
export function reminderAgeWarning(data: ConnectionsResponse | null): string | null {
  const notice = dataAgeNotice(data, 'reminders');
  return notice === null ? null : `${notice.lines.join('. ')}: alcuni di questi clienti potrebbero aver già pagato.`;
}
