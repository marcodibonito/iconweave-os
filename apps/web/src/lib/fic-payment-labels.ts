// Parole della registrazione su Fatture in Cloud di incassi, pagamenti e storni delle rate (puntata 58). Logica pura,
// provata in fic-payment-labels.test.ts. Lo stato lo calcola l'API (`invoicePaymentUpdateState`); qui solo le parole, i
// toni, i testi delle conferme e lo stato onesto del collegamento di scrittura. Il sistema non esegue pagamenti:
// registra su Fatture in Cloud un incasso o un pagamento già avvenuto, solo dopo il tuo consenso.
import type {
  FicPaymentAccountResponse,
  FicPaymentActionValue,
  FicWriteConnectionResponse,
  InvoiceDirection,
  InvoicePaymentUpdateResponse,
  InvoicePaymentUpdateStateCode,
} from '@iconweave/contracts';
import type { PillTone } from '../components/ui';
import { formatAmount, formatDate } from './format';

/** Il pulsante e il nome dell'azione, secondo il verso del documento. */
export function ficActionLabel(direction: InvoiceDirection, action: FicPaymentActionValue): string {
  if (action === 'reversed') return 'Segna stornata';
  return direction === 'issued' ? 'Registra l’incasso' : 'Registra il pagamento';
}

/** L'azione detta come fatto (nelle schede e negli elenchi). */
export function ficActionText(direction: InvoiceDirection, action: FicPaymentActionValue): string {
  if (action === 'reversed') return 'Rata stornata';
  return direction === 'issued' ? 'Incasso' : 'Pagamento';
}

/** Tono del distintivo dello stato. */
export const FIC_STATE_TONE: Record<InvoicePaymentUpdateStateCode, PillTone> = {
  awaiting_approval: 'accent',
  queued_for_review: 'neutral',
  rejected: 'neutral',
  approval_expired: 'neutral',
  approval_revoked: 'neutral',
  approved_queued: 'accent',
  not_registered: 'warning',
  writing: 'accent',
  registered: 'success',
  registered_manual: 'success',
  uncertain: 'danger',
  failed: 'danger',
  not_registered_manual: 'neutral',
  cancelled: 'neutral',
};

/** Che cosa fare adesso, in una riga, secondo lo stato. Null quando non c'è niente da fare. */
export function ficStateHint(update: Pick<InvoicePaymentUpdateResponse, 'state' | 'ledgerId'>): string | null {
  switch (update.state.code) {
    case 'awaiting_approval':
      return 'Decidi dalla richiesta di consenso: niente cambia su Fatture in Cloud finché non approvi.';
    case 'queued_for_review':
      return 'Oggi il tetto delle richieste presentate è raggiunto: la richiesta arriverà nei prossimi giorni, oppure «Guarda adesso».';
    case 'approved_queued':
    case 'writing':
      return 'La scrive il worker: la rata qui cambia solo quando Fatture in Cloud conferma.';
    case 'not_registered':
      return 'Approvata ma non scritta: guarda il motivo nella richiesta. Il consenso non è stato usato.';
    case 'uncertain':
      return 'Non si sa se Fatture in Cloud l’ha registrata: non si riscrive da sola. Verificala o chiudila a mano dal registro.';
    case 'failed':
      return 'Errore certo: la rata non è cambiata su Fatture in Cloud. Se serve, prepara una nuova richiesta.';
    default:
      return null;
  }
}

/** Indirizzo della riconciliazione di un esito incerto (registro), altrimenti della richiesta di consenso. */
export function ficUpdateHref(update: Pick<InvoicePaymentUpdateResponse, 'state' | 'ledgerId' | 'approvalId'>): string {
  if (update.state.code === 'uncertain' && update.ledgerId) return `/impostazioni/registro/${encodeURIComponent(update.ledgerId)}`;
  return `/approvazioni/${encodeURIComponent(update.approvalId)}`;
}

/** Il conto di Fatture in Cloud in breve: nome e, se c'è, IBAN mascherato. */
export function ficAccountLabel(account: Pick<FicPaymentAccountResponse, 'name' | 'ibanMasked'>): string {
  return account.ibanMasked ? `${account.name} (${account.ibanMasked})` : account.name;
}

/** Le scelte del conto: solo i conti ancora presenti in Fatture in Cloud. */
export function ficAccountOptions(accounts: readonly FicPaymentAccountResponse[]): Array<{ value: string; label: string }> {
  return accounts.filter((account) => account.missingSince === null).map((account) => ({ value: account.id, label: ficAccountLabel(account) }));
}

export interface FicConfirmInput {
  direction: InvoiceDirection;
  action: FicPaymentActionValue;
  invoiceNumber: string;
  amount: string;
  currency: string;
  dueDate: string | null;
  /** Solo dall'abbinamento: data e conto vengono dal movimento. */
  fromMatch?: boolean;
}

/** La conferma prima di preparare la richiesta: che cosa cambierà su Fatture in Cloud, e che adesso non cambia niente. */
export function ficConfirmText(input: FicConfirmInput): { title: string; message: string; confirmLabel: string } {
  const rate = `la rata di ${formatAmount(input.amount, input.currency)}${input.dueDate ? ` con scadenza ${formatDate(input.dueDate, 'long')}` : ''}`;
  const document = `${input.direction === 'issued' ? 'della fattura emessa' : 'della fattura ricevuta'} ${input.invoiceNumber}`;
  const change =
    input.action === 'reversed'
      ? `${rate} ${document} diventerà stornata`
      : `${rate} ${document} diventerà ${input.direction === 'issued' ? 'incassata' : 'pagata'}, ${
          input.fromMatch ? 'con la data e il conto del movimento abbinato' : 'con la data e il conto che hai scelto'
        }`;
  return {
    title: ficActionLabel(input.direction, input.action),
    message: `Su Fatture in Cloud ${change}; le altre rate restano come sono. Adesso non cambia nulla: nasce una richiesta di consenso, e si scrive solo dopo che l’avrai approvata. La rata qui cambia quando Fatture in Cloud conferma.`,
    confirmLabel: 'Prepara per il consenso',
  };
}

/** L'ultima richiesta di ogni rata (le richieste arrivano dall'API dalla più recente). */
export function latestUpdateByInstallment(updates: readonly InvoicePaymentUpdateResponse[]): Map<string, InvoicePaymentUpdateResponse> {
  const latest = new Map<string, InvoicePaymentUpdateResponse>();
  for (const update of updates) {
    const current = latest.get(update.invoicePaymentId);
    if (!current || update.createdAt > current.createdAt) latest.set(update.invoicePaymentId, update);
  }
  return latest;
}

/** Logica azione `fic:payment:<id>` ⇒ identificativo della richiesta (per la scheda del consenso). */
export function ficUpdateIdOf(logicalActionId: string): string | null {
  const match = /^fic:payment:([0-9a-f-]{36})$/i.exec(logicalActionId);
  return match?.[1] ?? null;
}

export interface HonestLine {
  tone: 'success' | 'error' | 'info';
  text: string;
}

/** Lo stato vero del collegamento di scrittura, in righe: configurato sì/no/non ancora noto, permessi, conti collegati. */
export function ficWriteConnectionLines(connection: FicWriteConnectionResponse): HonestLine[] {
  const lines: HonestLine[] = [];
  if (connection.configured === 'yes') {
    lines.push({ tone: 'success', text: 'Il worker ha il collegamento di scrittura con Fatture in Cloud (visto all’ultima scrittura approvata).' });
  } else if (connection.configured === 'no') {
    lines.push({
      tone: 'error',
      text: 'Il worker non ha il collegamento di scrittura: manca FIC_WRITE_ACCESS_TOKEN nel suo .env. Le richieste approvate restano non registrate finché non lo aggiungi e riavvii il worker.',
    });
  } else {
    lines.push({
      tone: 'info',
      text: 'Non ancora noto se il worker ha il collegamento di scrittura: si sa alla prima scrittura approvata. Serve FIC_WRITE_ACCESS_TOKEN, un token distinto da quello della lettura.',
    });
  }
  const denied = connection.permissions.filter((permission) => !permission.allowed);
  if (denied.length === 0) {
    lines.push({ tone: 'success', text: 'Il CFO ha il permesso (L2, con il tuo consenso) di registrare incassi, pagamenti e storni.' });
  } else {
    lines.push({
      tone: 'error',
      text: `Al CFO manca il permesso per ${denied.length === connection.permissions.length ? 'entrambe le operazioni' : 'una delle due operazioni'}: concedilo da Impostazioni › Agenti e permessi (livello L2, risorsa ${connection.resource}).`,
    });
  }
  if (connection.ficAccounts === 0) {
    lines.push({ tone: 'info', text: 'Nessun conto di pagamento letto da Fatture in Cloud: arrivano con la prossima importazione.' });
  } else {
    lines.push({
      tone: connection.linkedBankAccounts > 0 ? 'success' : 'info',
      text: `${connection.ficAccounts} ${connection.ficAccounts === 1 ? 'conto di pagamento' : 'conti di pagamento'} in Fatture in Cloud; ${connection.linkedBankAccounts} di ${connection.bankAccounts} ${connection.bankAccounts === 1 ? 'conto collegato' : 'conti collegati'} qui.`,
    });
  }
  return lines;
}
