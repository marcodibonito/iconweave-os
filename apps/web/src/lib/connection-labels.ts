// Collegamenti da rinnovare (puntata 97) in parole: che cosa è fermo, da quando, perché (per quanto se ne sa) e che cosa
// fare. Solo dai dati dell'API: nessuno stato si ricava qui. Le cause di un rifiuto di Google sono possibili, non provate:
// il servizio risponde solo «non valido». Logica pura, provata in connection-labels.test.ts.
import type { ConnectionHealthResponse, ConnectionKeyValue, ConnectionsResponse } from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDateTime } from './format';

/** Scheda dei collegamenti in Impostazioni: qui portano gli avvisi e «Da guardare». */
export const CONNECTIONS_ANCHOR = 'collegamenti';
export const CONNECTIONS_HREF = `/impostazioni#${CONNECTIONS_ANCHOR}`;

interface ConnectionText {
  name: string;
  page: { href: string; label: string };
  /** Che cosa non succede finché il collegamento è da rinnovare. */
  stopped: string;
  /** Come si prova che funziona di nuovo, dopo aver cambiato le credenziali e riavviato il worker. */
  retry: string;
}

export const CONNECTION_TEXT: Readonly<Record<ConnectionKeyValue, ConnectionText>> = {
  calendar: {
    name: 'Calendario delle scadenze',
    page: { href: '/calendario/sincronizzazioni', label: 'Calendario · Sincronizzazioni' },
    stopped: 'Le scadenze nuove e quelle cambiate non arrivano sul calendario Google. Lo scadenzario resta giusto.',
    retry: 'Premi «Sincronizza ora» in Calendario · Sincronizzazioni.',
  },
  mail: {
    name: 'Posta in lettura',
    page: { href: '/posta/letture', label: 'Posta · Letture' },
    stopped: 'Non arrivano candidati dalla posta né bozze di F24.',
    retry: 'Premi «Leggi ora» in Posta · Letture.',
  },
  fatture_in_cloud: {
    name: 'Fatture in Cloud in lettura',
    page: { href: '/fatture/importazioni', label: 'Fatture · Importazioni' },
    stopped: 'Fatture, rate e pagamenti restano quelli dell’ultima importazione riuscita.',
    retry: 'Premi «Importa ora» in Fatture · Importazioni.',
  },
  mail_send: {
    name: 'Invio di email',
    page: { href: '/posta/inviate', label: 'Posta · Email in uscita' },
    stopped: 'Le email con il tuo consenso non partono.',
    retry: 'Il ritorno si vede solo con la prossima email inviata dopo il tuo consenso: non c’è una prova da chiedere.',
  },
  fic_write: {
    name: 'Scrittura su Fatture in Cloud',
    page: { href: '/fatture/importazioni', label: 'Fatture · Importazioni' },
    stopped: 'Incassi, pagamenti e storni con il tuo consenso non si registrano su Fatture in Cloud.',
    retry: 'Il ritorno si vede solo con la prossima registrazione dopo il tuo consenso: non c’è una prova da chiedere.',
  },
};

export const CONNECTION_STATE: Readonly<Record<ConnectionHealthResponse['state'], Label>> = {
  to_renew: { label: 'Da rinnovare', tone: 'danger' },
  working: { label: 'Funziona', tone: 'success' },
  unknown: { label: 'Non ancora noto', tone: 'neutral' },
};

/** Un passo: testo, con il comando da scrivere nel proprio terminale se c'è. */
export interface ConnectionStep {
  before: string;
  command?: string;
  after?: string;
}

const TERMINAL = 'Nel tuo terminale esegui ';
const RESTART: ConnectionStep = { before: 'Riavvia il worker.' };
const GOOGLE_PROJECT: ConnectionStep = {
  before: 'Nella console di Google, nel progetto dell’app, controlla il tipo di utenti e lo stato di pubblicazione.',
};
const setup = (command: string, after: string): ConnectionStep => ({ before: TERMINAL, command, after });

/** Cause possibili di un rifiuto di Google (guida OAuth 2.0): quale sia, la risposta non lo dice. */
const googleCause = (password: boolean): string =>
  'Google non dice perché. Cause possibili: accesso revocato, permesso non usato per sei mesi, ' +
  (password ? 'password cambiata, ' : '') +
  'limite messo da un amministratore, oppure progetto «Esterno» ancora in prova, dove il permesso dura 7 giorni.';

const GOOGLE: Readonly<Record<'calendar' | 'mail' | 'mail_send', { command: string; scope: string }>> = {
  calendar: { command: 'pnpm calendar:setup', scope: 'i soli calendari creati dall’app' },
  mail: { command: 'pnpm mail:setup', scope: 'la sola lettura' },
  mail_send: { command: 'pnpm mail:send-setup', scope: 'il solo invio' },
};

/** Perché è stato rifiutato, dall'ultimo codice. Un codice che qui non c'è non inventa una causa. */
export function connectionCause(connection: ConnectionKeyValue, code: string | null): string {
  const google = connection === 'calendar' || connection === 'mail' || connection === 'mail_send';
  switch (code) {
    case 'UNAUTHORIZED':
      return google ? googleCause(connection !== 'calendar') : 'Il token è errato, scaduto o revocato, oppure l’ID dell’azienda non è il suo.';
    case 'FORBIDDEN':
      return google
        ? 'Google riconosce l’accesso ma nega l’operazione: manca il permesso, oppure un amministratore ha bloccato l’app.'
        : 'Al token mancano dei permessi, oppure la licenza di Fatture in Cloud è scaduta.';
    case 'MAILBOX_MISMATCH':
      return 'Il permesso è di una casella diversa da quella indicata in GMAIL_MAILBOX.';
    case 'CALENDAR_NOT_FOUND':
      return 'Il calendario dedicato non si trova: è stato cancellato, oppure GCAL_CALENDAR_ID non è quello creato dall’app.';
    default:
      return 'Il servizio ha rifiutato le credenziali.';
  }
}

/** Che cosa fare, in ordine. Comandi e file .env sono del proprietario: la dashboard non chiede né mostra segreti. */
export function connectionSteps(connection: ConnectionKeyValue, code: string | null): ConnectionStep[] {
  const retry: ConnectionStep = { before: CONNECTION_TEXT[connection].retry };
  if (connection === 'fatture_in_cloud' || connection === 'fic_write') {
    const variable = connection === 'fic_write' ? 'FIC_WRITE_ACCESS_TOKEN' : 'FIC_ACCESS_TOKEN';
    return [
      {
        before:
          connection === 'fic_write'
            ? 'In Fatture in Cloud crea un token nuovo con i permessi di scrittura su fatture, note di credito e documenti ricevuti.'
            : 'In Fatture in Cloud controlla la licenza e crea un token nuovo di sola lettura.',
      },
      { before: 'Mettilo nel file .env del worker, alla voce ', command: variable, after: '. Non scriverlo altrove.' },
      RESTART,
      retry,
    ];
  }
  const { command, scope } = GOOGLE[connection];
  if (code === 'CALENDAR_NOT_FOUND') {
    return [
      { before: 'Se il calendario è stato cancellato, svuota nel file .env la voce ', command: 'GCAL_CALENDAR_ID', after: ': ne nasce uno nuovo.' },
      setup(command, '.'),
      RESTART,
      retry,
    ];
  }
  if (code === 'MAILBOX_MISMATCH') return [setup(command, ' e accedi con la casella di GMAIL_MAILBOX.'), RESTART, retry];
  if (code === 'FORBIDDEN') return [setup(command, ` e concedi ${scope}.`), RESTART, retry];
  return [GOOGLE_PROJECT, setup(command, ` e concedi ${scope}.`), RESTART, retry];
}

/** «Rifiutato dal 25/11/2026, 07:15, per 10 tentativi di fila. Ha funzionato l'ultima volta il 19/11/2026, 07:15.» */
export function connectionSinceText(row: ConnectionHealthResponse): string {
  const worked = row.lastWorkedAt === null ? 'Nessun uso riuscito registrato prima.' : `Ha funzionato l’ultima volta il ${formatDateTime(row.lastWorkedAt)}.`;
  const attempts = row.attempts === 1 ? 'al primo tentativo' : `per ${row.attempts} tentativi di fila`;
  return `Credenziali rifiutate dal ${formatDateTime(row.since)}, ${attempts}. ${worked}`;
}

/** Riga di un collegamento che non è da rinnovare. */
export function connectionQuietText(row: ConnectionHealthResponse): string {
  if (row.state === 'working') return `Ultimo uso riuscito: ${formatDateTime(row.lastWorkedAt)}.`;
  return 'Nessun uso registrato che dica se le credenziali valgono.';
}

export const toRenew = (data: ConnectionsResponse): ConnectionHealthResponse[] => data.connections.filter((row) => row.state === 'to_renew');

/** Riga di «Da guardare» in Home: solo se c'è qualcosa da rinnovare. */
export function connectionWatch(data: ConnectionsResponse): { title: string; detail: string; meta: string } | null {
  const rows = toRenew(data);
  const [first] = rows;
  if (first === undefined) return null;
  const oldest = rows.reduce((min, row) => (row.since !== null && (min === null || Date.parse(row.since) < Date.parse(min)) ? row.since : min), null as string | null);
  return {
    title: 'Collegamenti da rinnovare',
    detail: rows.length === 1 ? `${CONNECTION_TEXT[first.connection].name}: credenziali rifiutate, resta fermo` : `${countLabel(rows.length, 'collegamento fermo', 'collegamenti fermi')}: ${rows.map((row) => CONNECTION_TEXT[row.connection].name).join(', ')}`,
    meta: `Dal ${formatDateTime(oldest)}`,
  };
}
