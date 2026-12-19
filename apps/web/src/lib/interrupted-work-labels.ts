// Lavoro interrotto (Impostazioni · Ripresa, puntata 65): parole, rimandi e regole pure della scheda, della riga del
// riepilogo, della Home e della scheda di un rapporto. Tutto dai dati dell'API (stato, chi riprende, effetto possibile
// sono calcolati lì): qui si traduce soltanto. Provato in interrupted-work-labels.test.ts.
import type {
  AgentReportPreflightResponse,
  AgentReportResponse,
  InterruptedWorkCodeValue,
  InterruptedWorkEffectValue,
  InterruptedWorkItem,
  InterruptedWorkKindValue,
  InterruptedWorkPickerValue,
  InterruptedWorkStateValue,
  InterruptedWorkSummaryResponse,
} from '@iconweave/contracts';
import { INTERRUPTED_WORK_KIND_VALUES, INTERRUPTED_WORK_STATE_VALUES } from '@iconweave/contracts';
import { reportTask } from './agent-report-labels';
import { BACKUP_KIND } from './backup-labels';
import type { Label } from './crm-labels';
import { countLabel } from './format';
import { operationLabel } from './governance-labels';
import type { FilterSpec } from './list-params';
import { MAIL_PURPOSE } from './mail-labels';

export const INTERRUPTED_WORK_HREF = '/impostazioni/ripresa';

export const INTERRUPTED_WORK_FILTERS: readonly FilterSpec[] = [
  { param: 'tipo', apiParam: 'kind', values: INTERRUPTED_WORK_KIND_VALUES },
  { param: 'stato', apiParam: 'state', values: INTERRUPTED_WORK_STATE_VALUES },
];

/** Codici d'interruzione dei rapporti: «Chiedi di nuovo» vale solo per questi. */
export const REPORT_INTERRUPTION_CODES: readonly string[] = ['WORKER_STOPPED', 'WORKER_LOST', 'LEASE_EXPIRED'];
export const isInterruptedReport = (report: Pick<AgentReportResponse, 'status' | 'outcomeCode'>): boolean =>
  report.status === 'failed' && report.outcomeCode !== null && REPORT_INTERRUPTION_CODES.includes(report.outcomeCode);

/** Spiegazione fissa in cima alla scheda. */
export const INTERRUPTED_WORK_INTRO =
  'Qui compare il lavoro che si è fermato a metà negli ultimi 30 giorni: worker fermato in ordine (riavvio, aggiornamento), ' +
  'worker perso (nessun segno di vita per oltre un minuto) o presa in carico scaduta; e ogni azione esterna con esito incerto. ' +
  'Si riprovano da sole solo le letture pianificate di fatture, posta e calendario, perché rifarle non ripete nulla; il resto ' +
  'no, perché un nuovo tentativo potrebbe ripetere un effetto o una spesa. Per ognuno trovi chi lo ' +
  'riprende, quale effetto potrebbe essere già avvenuto e che cosa puoi fare.';

export const INTERRUPTED_KIND: Readonly<Record<InterruptedWorkKindValue, string>> = {
  agent_report: 'Rapporto di un agente',
  model_comparison: 'Confronto tra modelli',
  backup: 'Backup',
  import: 'Importazione',
  mail: 'Lettura della posta',
  calendar: 'Sincronizzazione del calendario',
  ledger: 'Azione esterna',
};

export const INTERRUPTED_CODE: Readonly<Record<InterruptedWorkCodeValue, Label & { text: string }>> = {
  WORKER_STOPPED: {
    label: 'Worker fermato',
    tone: 'warning',
    text: 'Il worker si è fermato in ordine (riavvio o aggiornamento) e ha chiuso subito il lavoro in corso.',
  },
  WORKER_LOST: {
    label: 'Worker perso',
    tone: 'danger',
    text: 'Il worker ha smesso di dare segni di vita per oltre un minuto (arresto imprevisto): un altro giro di controllo ha chiuso il suo lavoro.',
  },
  LEASE_EXPIRED: {
    label: 'Presa in carico scaduta',
    tone: 'warning',
    text: 'Il lavoro è rimasto in corso oltre il tempo massimo previsto: è stato chiuso senza un nuovo tentativo.',
  },
  UNKNOWN: {
    label: 'Esito incerto',
    tone: 'danger',
    text: 'La chiamata al fornitore non ha dato un esito certo: l’effetto può essere avvenuto o no. Si verifica presso il fornitore, mai con un nuovo invio.',
  },
  RECONCILING: {
    label: 'Verifica in corso',
    tone: 'medium',
    text: 'La verifica presso il fornitore è in coda o in corso: l’esito arriva con la prova.',
  },
};

export const INTERRUPTED_PICKER: Readonly<Record<InterruptedWorkPickerValue, string>> = {
  owner: 'Tu: niente riparte da solo',
  schedule: 'La prossima esecuzione pianificata (o tu, a mano)',
};

export const INTERRUPTED_EFFECT: Readonly<Record<InterruptedWorkEffectValue, Label & { text: string }>> = {
  none: { label: 'Nessun effetto esterno', tone: 'neutral', text: 'Nulla è uscito dal sistema: si può rifare senza rischi.' },
  model_cost: {
    label: 'Possibile costo del modello',
    tone: 'medium',
    text: 'Può essere partita una chiamata al modello: resta nel registro delle chiamate con la sua prenotazione sul tetto di spesa. Nessun testo è stato salvato né usato.',
  },
  external_uncertain: {
    label: 'Possibile effetto esterno',
    tone: 'danger',
    text: 'Può essere avvenuto un effetto presso il fornitore (un evento, un invio, una scrittura): va verificato con la prova prima di fare altro.',
  },
};

export const INTERRUPTED_STATE: Readonly<Record<InterruptedWorkStateValue, Label>> = {
  open: { label: 'Da riprendere', tone: 'warning' },
  resumed: { label: 'Ripreso', tone: 'success' },
};

export const INTERRUPTED_STATE_FILTER: Readonly<Record<InterruptedWorkStateValue, string>> = { open: 'Da riprendere', resumed: 'Ripresi' };

/** Che cosa si è interrotto, in parole: compito del rapporto, tipo del backup, scopo della lettura, operazione. */
export function interruptedSubjectText(item: Pick<InterruptedWorkItem, 'kind' | 'subject'>): string {
  const key = item.subject.key;
  switch (item.kind) {
    case 'agent_report':
      return reportTask(key).title;
    case 'model_comparison':
      return `Caso «${key}»`;
    case 'backup':
      return Object.hasOwn(BACKUP_KIND, key) ? BACKUP_KIND[key as keyof typeof BACKUP_KIND] : key;
    case 'import':
      return key === 'fatture_in_cloud' ? 'Fatture in Cloud' : key;
    case 'mail':
      return Object.hasOwn(MAIL_PURPOSE, key) ? MAIL_PURPOSE[key as keyof typeof MAIL_PURPOSE].label : key;
    case 'calendar':
      return 'Calendario delle scadenze';
    case 'ledger':
      return operationLabel(key);
  }
}

const enc = encodeURIComponent;

/** Pagina dell'esecuzione (o della riga del registro) di un tipo. */
export function interruptedKindHref(kind: InterruptedWorkKindValue, id: string): string {
  switch (kind) {
    case 'agent_report':
      return `/rapporti/${enc(id)}`;
    case 'model_comparison':
      return `/impostazioni/modelli/confronto/${enc(id)}`;
    case 'backup':
      return `/impostazioni/backup/${enc(id)}`;
    case 'import':
      return `/fatture/importazioni/${enc(id)}`;
    case 'mail':
      return `/posta/letture/${enc(id)}`;
    case 'calendar':
      return `/calendario/sincronizzazioni/${enc(id)}`;
    case 'ledger':
      return `/impostazioni/registro/${enc(id)}`;
  }
}

/** Rimando della riga: per un confronto la scheda del confronto (l'identificativo della riga non ha pagina). */
export function interruptedItemHref(item: Pick<InterruptedWorkItem, 'kind' | 'id' | 'subject'>): string {
  if (item.kind === 'model_comparison') return interruptedKindHref('model_comparison', item.subject.subjectId ?? item.id);
  return interruptedKindHref(item.kind, item.id);
}

/** Dove si chiede di nuovo ciò che non è un rapporto (dalla sua pagina, mai da qui). */
const RESUME_ELSEWHERE: Readonly<Record<Exclude<InterruptedWorkKindValue, 'agent_report'>, { text: string; href: string; linkLabel: string }>> = {
  model_comparison: {
    text: 'Il confronto prosegue con le righe rimaste; la riga interrotta resta chiusa. Per rifarla crea un confronto nuovo.',
    href: '/impostazioni/modelli/confronto',
    linkLabel: 'Apri i confronti',
  },
  backup: { text: 'Chiedi una copia nuova da Backup, oppure aspetta il prossimo turno pianificato.', href: '/impostazioni/backup', linkLabel: 'Apri Backup' },
  import: { text: 'Se era pianificata si riprova da sola dopo 15 minuti, al più tre volte; altrimenti chiedila di nuovo: è ripetibile, nessun documento si duplica.', href: '/fatture/importazioni', linkLabel: 'Apri le importazioni' },
  mail: { text: 'Se era pianificata si riprova da sola dopo 15 minuti, al più tre volte; altrimenti chiedila di nuovo: riparte dal punto salvato.', href: '/posta/letture', linkLabel: 'Apri le letture' },
  calendar: {
    text: 'Se era pianificata si riprova da sola dopo 15 minuti, al più tre volte; altrimenti chiedila di nuovo. Se è rimasta un’azione incerta, prima si riconcilia.',
    href: '/calendario/sincronizzazioni',
    linkLabel: 'Apri le sincronizzazioni',
  },
  ledger: {
    text: 'Si chiude con la verifica presso il fornitore o, se non conclude, a mano con la prova. Mai un nuovo invio.',
    href: '/impostazioni/registro',
    linkLabel: 'Apri il registro',
  },
};

export type ResumeAvailability =
  | { kind: 'resume' }
  | { kind: 'resumed'; href: string }
  | { kind: 'blocked'; reason: string }
  | { kind: 'elsewhere'; text: string; href: string; linkLabel: string };

/** «Chiedi di nuovo» per la riga: disponibile, già ripresa, spenta con il motivo, oppure da fare altrove. */
export function resumeAvailability(item: Pick<InterruptedWorkItem, 'kind' | 'state' | 'resumable' | 'resumedBy' | 'ledgerId' | 'id'>): ResumeAvailability {
  if (item.resumedBy !== null) return { kind: 'resumed', href: interruptedKindHref(item.resumedBy.kind, item.resumedBy.id) };
  if (item.kind !== 'agent_report') {
    const where = RESUME_ELSEWHERE[item.kind];
    return { kind: 'elsewhere', ...where, ...(item.kind === 'ledger' ? { href: interruptedKindHref('ledger', item.id) } : {}) };
  }
  if (item.resumable) return { kind: 'resume' };
  return { kind: 'blocked', reason: 'C’è già un rapporto dello stesso compito in coda o in preparazione: aspetta il suo esito.' };
}

/** Conferma di «Chiedi di nuovo»: dice che parte una chiamata nuova, con il suo costo. */
export function resumeConfirm(taskKey: string): { title: string; message: string; confirmLabel: string } {
  return {
    title: 'Chiedere di nuovo il rapporto?',
    message:
      `Parte un rapporto nuovo, «${reportTask(taskKey).title}», con lo stesso compito e lo stesso soggetto, collegato a quello interrotto ` +
      'e letto con i dati di adesso. Il worker chiamerà di nuovo il modello: è una chiamata nuova, con la sua prenotazione sul tetto di spesa. ' +
      'Il rapporto interrotto resta com’è, e la chiamata eventualmente partita resta nel registro.',
    confirmLabel: 'Chiedi di nuovo',
  };
}

/** Esiti dopo «Chiedi di nuovo» (`?esito=`). */
export const RESUME_OUTCOMES = {
  ripreso: { tone: 'success', text: 'Rapporto chiesto di nuovo: è in coda e lo prepara il worker. La pagina si aggiorna da sola.' },
  'gia-ripreso': { tone: 'info', text: 'Il rapporto era già stato chiesto di nuovo: niente di nuovo è partito. Il rimando porta al rapporto che l’ha ripreso.' },
  'in-corso': { tone: 'info', text: 'C’è già un rapporto dello stesso compito in coda o in preparazione: niente di nuovo è partito.' },
  'non-interrotto': { tone: 'error', text: 'Questo rapporto non risulta interrotto: niente è partito.' },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;
export type ResumeOutcome = keyof typeof RESUME_OUTCOMES;

/** Codice d'errore dell'API ⇒ esito da mostrare dopo il ricaricamento; null = errore da mostrare nel modulo. */
export function resumeConflictOutcome(code: string | null | undefined): ResumeOutcome | null {
  switch (code) {
    case 'AGENT_REPORT_ALREADY_RESUMED':
      return 'gia-ripreso';
    case 'AGENT_REPORT_PENDING':
      return 'in-corso';
    case 'AGENT_REPORT_NOT_INTERRUPTED':
      return 'non-interrotto';
    default:
      return null;
  }
}

/** Riga del riepilogo di Impostazioni e della Home. */
export function interruptedSummaryText(summary: Pick<InterruptedWorkSummaryResponse, 'total' | 'open' | 'resumed' | 'staleOpen' | 'windowDays'>): string {
  if (summary.total === 0) return `Nessun lavoro interrotto negli ultimi ${summary.windowDays} giorni`;
  const parts = [countLabel(summary.open, 'da riprendere', 'da riprendere'), countLabel(summary.resumed, 'ripreso', 'ripresi')];
  const stale = summary.staleOpen > 0 ? `, ${countLabel(summary.staleOpen, 'aperto', 'aperti')} da oltre 24 ore` : '';
  return `${parts.join(', ')} negli ultimi ${summary.windowDays} giorni${stale}`;
}

/** Riga di «Da guardare» in Home: solo con qualcosa da riprendere; rossa se qualcosa è aperto da oltre 24 ore. */
export function interruptedWatch(
  summary: Pick<InterruptedWorkSummaryResponse, 'open' | 'staleOpen'>,
): { title: string; detail: string; tone: 'warning' | 'danger'; meta: string } | null {
  if (summary.open === 0) return null;
  return {
    title: 'Lavoro interrotto da riprendere',
    detail:
      summary.staleOpen > 0
        ? `${countLabel(summary.open, 'interruzione aperta', 'interruzioni aperte')}, ${countLabel(summary.staleOpen, 'da oltre 24 ore', 'da oltre 24 ore')}: niente riparte da solo.`
        : `${countLabel(summary.open, 'interruzione aperta', 'interruzioni aperte')}: niente riparte da solo.`,
    tone: summary.staleOpen > 0 ? 'danger' : 'warning',
    meta: 'Impostazioni · Ripresa',
  };
}

/** Secondi in parole: «2 minuti», «22 minuti», «45 secondi». */
export function secondsText(seconds: number): string {
  if (seconds < 60 || seconds % 60 !== 0) return countLabel(seconds, 'secondo', 'secondi');
  return countLabel(seconds / 60, 'minuto', 'minuti');
}

/** Riga dei tempi nella verifica preventiva: la durata massima di una chiamata e della presa in carico. */
export function preflightTimingText(preflight: Pick<AgentReportPreflightResponse, 'timeoutSeconds' | 'leaseSeconds'>): string {
  return (
    `Ogni chiamata al modello dura al più ${secondsText(preflight.timeoutSeconds)}; la presa in carico al più ${secondsText(preflight.leaseSeconds)} ` +
    '(poi il rapporto si chiude come interrotto, mai riprovato da solo). Se il worker si ferma prima, lo chiude subito.'
  );
}
