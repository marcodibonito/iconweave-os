// Azioni proposte dagli agenti durante un compito (puntata 85), in parole: il permesso del compito, l'esito dell'email
// proposta (creata come richiesta di consenso o scartata col motivo), la nota della richiesta di consenso. Le regole le
// decidono il codice del worker e il database; qui solo come dirlo. Il testo dell'email l'ha scritto un modello: è un
// dato, sempre mostrato come testo semplice, e non parte senza il tuo consenso.
import type { AgentTaskActionProposalResponse, AgentTaskActionReasonCode, OutboundAgentTaskRef } from '@iconweave/contracts';
import type { ConfirmText } from '../components/form';
import type { PillTone } from '../components/ui';
import { agentTaskHref } from './agent-task-labels';

export const EMAIL_PERMISSION_FIELD = 'mayProposeEmail';
export const EMAIL_PERMISSION_LABEL = 'L’agente può proporre un’email al contatto collegato';
export const EMAIL_PERMISSION_HINT =
  'Spento per difetto. Acceso, l’agente può proporre al più un’email per volta al lead, al cliente o ai referenti del collegamento: ogni email diventa una richiesta di consenso sul testo esatto e parte solo se la approvi. Il permesso d’invio dell’agente resta quello di Impostazioni · Agenti.';
export const EMAIL_PERMISSION_DELEGATED_HINT =
  'Su un compito aperto dal CEO con una delega il permesso si accende solo dopo che l’hai preso in carico.';

/** Testo della conferma quando il permesso si accende (spento ⇒ acceso); `null` ⇒ nessuna conferma. */
export function emailPermissionConfirm(previous: boolean, data: FormData): ConfirmText | null {
  const next = data.get(EMAIL_PERMISSION_FIELD) === 'on';
  if (!next || previous) return null;
  return {
    title: 'Permetti all’agente di proporre email?',
    message:
      'L’agente potrà proporre un’email al contatto collegato a questo compito. Nessuna email parte da sola: ognuna diventa una richiesta di consenso sul testo esatto, che approvi o rifiuti in Approvazioni.',
    details: [
      'Al più un’email in attesa per compito.',
      'Mai prezzi, sconti, condizioni, scadenze promesse, impegni o rifiuti: un’email che li contiene è scartata.',
      'Il destinatario è solo tra quelli del collegamento del compito; l’agente non vede mai gli indirizzi.',
    ],
    confirmLabel: 'Sì, permetti',
  };
}

export const permissionText = (on: boolean): string => (on ? 'Sì, con il tuo consenso per ogni email' : 'No');

export const MODEL_EMAIL_WARNING =
  'Oggetto e testo li ha scritti un modello: sono un dato, mostrati come testo semplice. Non partono senza il tuo consenso: leggili nella richiesta prima di decidere.';

export const ACTION_REASON_TEXT: Readonly<Record<AgentTaskActionReasonCode, string>> = {
  PERMISSION_OFF: 'Nel compito il permesso di proporre email era spento.',
  NO_RECIPIENTS: 'Il collegamento del compito non ha indirizzi a cui scrivere.',
  TASK_NOT_ACTIVE: 'Il compito non era più aperto né in corso.',
  UNKNOWN_RECIPIENT: 'L’agente ha indicato un destinatario che non era tra quelli ricevuti.',
  RECIPIENTS_CHANGED: 'I destinatari del collegamento sono cambiati durante l’aggiornamento.',
  CHECKS_FAILED: 'I controlli dell’aggiornamento hanno trovato errori gravi (numeri inventati, azioni affermate, condizioni o recapiti nell’email).',
  FORM_INVALID: 'Oggetto o testo non rispettano le regole delle email (una riga, lunghezza, solo testo).',
  PENDING_EXISTS: 'C’era già un’email di questo compito in attesa del tuo consenso.',
  CAPABILITY_DENIED: 'L’agente non ha il permesso d’invio delle email (Impostazioni · Agenti).',
  EMERGENCY_STOP: 'L’arresto di emergenza era attivo.',
  GOVERNOR_DENIED: 'Il Governor ha negato la richiesta.',
  CREATE_FAILED: 'La richiesta non si è potuta preparare: l’aggiornamento resta valido.',
};

export interface ActionProposalSituation {
  label: string;
  tone: PillTone;
  text: string;
}

/** Esito dell'email proposta in parole, dai dati dell'API (mai dal testo del modello). */
export function actionProposalSituation(proposal: AgentTaskActionProposalResponse): ActionProposalSituation {
  if (proposal.outcome === 'created') {
    return proposal.approvalQueued
      ? {
          label: 'Richiesta in coda',
          tone: 'warning',
          text: 'La richiesta di consenso è nata in coda: il tetto delle decisioni di oggi è raggiunto e ti sarà presentata nei prossimi giorni. Finché non la approvi non parte nulla.',
        }
      : { label: 'In attesa del tuo consenso', tone: 'warning', text: 'È nata una richiesta di consenso sul testo esatto: finché non la approvi non parte nulla.' };
  }
  const reason = proposal.reasonCode ? ACTION_REASON_TEXT[proposal.reasonCode] : 'Motivo non indicato.';
  const rule = proposal.ruleCode ? ` (regola ${proposal.ruleCode})` : '';
  return { label: 'Scartata', tone: 'neutral', text: `Nessuna email e nessuna richiesta: ${reason}${rule}` };
}

export const outboundEmailHref = (id: string): string => `/posta/inviate/${encodeURIComponent(id)}`;
export const approvalHref = (id: string): string => `/approvazioni/${encodeURIComponent(id)}`;

const AGENT_NAMES: Readonly<Record<string, string>> = { ceo: 'CEO', cfo: 'CFO', cmo: 'CMO', cto: 'CTO', rnd: 'R&D' };

/** Nota della richiesta di consenso e della scheda dell'email: da quale compito nasce, a nome di quale agente. */
export function agentTaskOriginNote(ref: OutboundAgentTaskRef): { text: string; href: string } {
  return {
    text: `Proposta dall’agente ${AGENT_NAMES[ref.agentKey] ?? ref.agentKey} nel compito «${ref.title}».`,
    href: agentTaskHref(ref.agentTaskId),
  };
}
