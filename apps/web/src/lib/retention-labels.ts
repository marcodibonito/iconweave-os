// Conservazione dei dati vista dall'interfaccia (Impostazioni · Conservazione, migrazione 0064): parole e toni di stati,
// errori, origini, righe della Home e del riepilogo di Impostazioni, testi delle conferme. Qui non si ricava nessuno
// stato: si traducono i numeri e i codici che l'API ha già calcolato. Logica pura, provata in retention-labels.test.ts.
import {
  RETENTION_RUN_STATUS_VALUES,
  type RetentionPreviewResponse,
  type RetentionRunErrorValue,
  type RetentionRunOriginValue,
  type RetentionRunResponse,
  type RetentionRunStatusValue,
  type RetentionSettingsResponse,
  type RetentionSummaryResponse,
} from '@iconweave/contracts';
import type { Label } from './crm-labels';
import { countLabel, formatDateTime } from './format';
import type { FilterSpec } from './list-params';

export const RETENTION_HREF = '/impostazioni/conservazione';

/** Che cosa la pulizia toglie (le sole due tabelle che può toccare). */
export const RETENTION_REMOVES: readonly string[] = [
  'Eventi di dominio più vecchi dei giorni che scegli: sono solo i segnali «è cambiato qualcosa» che aggiornano le pagine aperte, senza contenuti. Nessuna pagina li mostra come storia.',
  'Avvii del worker chiusi da oltre 90 giorni e non citati da nessuna esecuzione: servono solo a capire se un lavoro è stato interrotto. Regola tecnica fissa, uguale per tutte le aziende.',
];

/** Che cosa la pulizia non tocca mai. */
export const RETENTION_NEVER: readonly string[] = [
  'Audit, registro delle azioni, consensi, rapporti degli agenti e chiamate ai modelli: sono prove e restano.',
  'Fatture, movimenti, scadenze, provvigioni, anagrafiche, email e ogni altro dato dell’azienda.',
  'Gli avvii del worker citati da un rapporto, un confronto, un backup, un’importazione, una lettura della posta, una sincronizzazione o una pulizia: restano finché c’è chi li cita.',
];

/** Come funziona, in breve. */
export const RETENTION_NOTE =
  'La pulizia gira una volta al giorno dopo le 03:30 (fuso di Roma), a lotti di 5000 righe e al più 200.000 per volta: il resto la notte dopo. Senza giorni scelti da te nessun evento si toglie. L’arresto di emergenza non la ferma: non è un’azione verso l’esterno. Il database ricontrolla ogni riga tolta.';

/** Nota sul flusso degli eventi: chi riprende da prima ricarica la pagina. */
export const RETENTION_STREAM_NOTE =
  'Una pagina rimasta chiusa più a lungo dei giorni scelti, alla riapertura, si ricarica per intero invece di riprendere gli aggiornamenti persi.';

export const RETENTION_ORIGIN: Record<RetentionRunOriginValue, string> = { manual: 'Chiesta a mano', scheduled: 'Pianificata' };

export const RETENTION_STATUS: Record<RetentionRunStatusValue, Label> = {
  queued: { label: 'In coda', tone: 'neutral' },
  running: { label: 'In corso', tone: 'accent' },
  completed: { label: 'Finita', tone: 'success' },
  failed: { label: 'Non riuscita', tone: 'danger' },
};

export const RETENTION_STATUS_FILTER: Record<RetentionRunStatusValue, string> = {
  queued: 'In coda',
  running: 'In corso',
  completed: 'Finite',
  failed: 'Non riuscite',
};

export const RETENTION_FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: RETENTION_RUN_STATUS_VALUES }];

export const RETENTION_ERROR_TEXT: Record<RetentionRunErrorValue, string> = {
  SETTINGS_MISSING: 'L’azienda non aveva i giorni da tenere: nessun evento è stato tolto.',
  CLEANUP_FAILED: 'Un lotto non è riuscito (il database l’ha rifiutato o la connessione è caduta): le righe tolte prima restano tolte, il resto la volta dopo.',
  LEASE_EXPIRED: 'Il worker si è fermato a metà (riavvio o caduta): la pulizia è stata chiusa senza un nuovo tentativo. Riparte da sola la notte dopo.',
  QUEUE_EXPIRED: 'Il worker non l’ha presa in carico per un’ora: chiusa senza un nuovo tentativo. Controlla che il worker sia avviato.',
  WORKER_STOPPED: 'Il worker si è fermato in ordine durante la pulizia: chiusa subito, senza un nuovo tentativo.',
  WORKER_LOST: 'Il worker ha smesso di dare segni di vita durante la pulizia (arresto imprevisto): chiusa senza un nuovo tentativo.',
};

export const retentionErrorText = (code: string | null): string | null =>
  code === null ? null : (RETENTION_ERROR_TEXT[code as RetentionRunErrorValue] ?? `Errore ${code}`);

/** Righe tolte di una pulizia, in parole. */
export function retentionDeletedText(run: Pick<RetentionRunResponse, 'scope' | 'domainEventsDeleted' | 'workerInstancesDeleted' | 'moreRemaining'>): string {
  const main =
    run.scope === 'system'
      ? countLabel(run.workerInstancesDeleted, 'avvio del worker tolto', 'avvii del worker tolti')
      : countLabel(run.domainEventsDeleted, 'evento tolto', 'eventi tolti');
  return run.moreRemaining ? `${main}; altri la volta dopo (tetto raggiunto)` : main;
}

/** Spazio occupato, in parole (byte, kB, MB, GB). */
export function bytesText(bytes: number): string {
  if (bytes < 1024) return `${bytes} byte`;
  const units = ['kB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toLocaleString('it-IT', { maximumFractionDigits: value < 10 ? 1 : 0 })} ${units[unit]}`;
}

/** Stato delle impostazioni, in breve (pillola dell'intestazione). */
export function retentionHeadline(settings: Pick<RetentionSettingsResponse, 'current'>): Label {
  return settings.current
    ? { label: `Eventi tenuti ${countLabel(settings.current.domainEventsDays, 'giorno', 'giorni')}`, tone: 'success' }
    : { label: 'Giorni da tenere non scelti', tone: 'warning' };
}

/** Frase dello stato delle impostazioni. */
export function retentionSettingsText(settings: RetentionSettingsResponse): string {
  if (!settings.current) {
    return `Nessuna scelta salvata: nessun evento si toglie. Il valore proposto è ${settings.proposed.domainEventsDays} giorni: proposto, non approvato, vale solo se lo salvi.`;
  }
  return `Versione ${settings.version}, salvata il ${formatDateTime(settings.current.createdAt)}: si tengono gli eventi degli ultimi ${countLabel(settings.current.domainEventsDays, 'giorno', 'giorni')}.`;
}

/** «Pulisci adesso» spento: il motivo. */
export const RETENTION_BLOCK_TEXT: Record<NonNullable<RetentionSummaryResponse['runBlockedBy']>, string> = {
  SETTINGS_MISSING: 'Spento: prima scegli quanti giorni tenere gli eventi.',
  RUN_PENDING: 'Spento: una pulizia è già in coda o in corso. Se ne fa una alla volta.',
};

// ——— Conferme ———

/** Conferma della nuova versione: dice quante righe toglierebbe oggi (dall'anteprima dell'API). */
export function retentionSettingsConfirm(preview: RetentionPreviewResponse, current: number | null) {
  const change =
    current === null
      ? 'È la prima scelta: da stanotte la pulizia comincia a togliere gli eventi.'
      : preview.days === current
        ? `Resta ${countLabel(current, 'giorno', 'giorni')}, come adesso.`
        : preview.days < current
          ? `Scende da ${current} a ${preview.days} giorni: si tolgono più eventi.`
          : `Sale da ${current} a ${preview.days} giorni: si tengono più eventi (quelli già tolti non tornano).`;
  return {
    title: `Tenere gli eventi per ${countLabel(preview.days, 'giorno', 'giorni')}?`,
    message: `${change} Con questa scelta, oggi la pulizia toglierebbe ${countLabel(preview.wouldDelete, 'evento', 'eventi')} su ${preview.total.toLocaleString('it-IT')} (più vecchi del ${formatDateTime(preview.cutoffAt)}). Gli eventi tolti non si recuperano. La versione di prima resta nella storia.`,
    confirmLabel: 'Salva',
  };
}

/** Conferma di «Pulisci adesso»: quante righe toglierebbe oggi, con i giorni in uso. */
export function retentionRunConfirm(summary: Pick<RetentionSummaryResponse, 'domainEvents' | 'settings'>) {
  const days = summary.settings.current?.domainEventsDays;
  const would = summary.domainEvents.wouldDeleteNow ?? 0;
  return {
    title: 'Pulire adesso gli eventi vecchi?',
    message: `Con ${days === undefined ? 'i giorni in uso' : countLabel(days, 'giorno', 'giorni')} da tenere, oggi si toglierebbero ${countLabel(would, 'evento', 'eventi')} su ${summary.domainEvents.count.toLocaleString('it-IT')}. Gli eventi tolti non si recuperano; nient’altro si tocca. La esegue il worker, a lotti.`,
    confirmLabel: 'Pulisci adesso',
  };
}

// ——— Home e riepilogo di Impostazioni ———

/** Riga di «Da guardare» in Home: SOLO se l'ultima pulizia non è riuscita. */
export function retentionWatch(summary: Pick<RetentionSummaryResponse, 'lastFailed'>): { title: string; detail: string; tone: 'danger'; meta: string } | null {
  if (!summary.lastFailed) return null;
  return {
    title: 'Pulizia dei dati non riuscita',
    detail: retentionErrorText(summary.lastFailed.errorCode) ?? 'L’ultima pulizia non è riuscita.',
    tone: 'danger',
    meta: summary.lastFailed.finishedAt ? formatDateTime(summary.lastFailed.finishedAt) : 'Conservazione',
  };
}

/** Riga del riepilogo di Impostazioni: solo se l'ultima pulizia non è riuscita (altrimenti null). */
export function retentionSummaryText(summary: Pick<RetentionSummaryResponse, 'lastFailed'>): string | null {
  if (!summary.lastFailed) return null;
  return `Ultima pulizia non riuscita${summary.lastFailed.finishedAt ? ` il ${formatDateTime(summary.lastFailed.finishedAt)}` : ''}: ${retentionErrorText(summary.lastFailed.errorCode) ?? 'motivo non noto'}`;
}

// ——— Esiti dopo il ricaricamento (`?esito=`) ———

export const RETENTION_OUTCOMES = {
  'pulizia-accodata': { tone: 'success', text: 'Pulizia accodata: la esegue il worker, a lotti. La pagina si aggiorna da sola.' },
  'gia-in-corso': { tone: 'info', text: 'Una pulizia era già in coda o in corso: niente di nuovo è partito.' },
  'senza-impostazioni': { tone: 'error', text: 'Prima scegli quanti giorni tenere gli eventi: senza impostazioni la pulizia non parte.' },
  'impostazioni-salvate': { tone: 'success', text: 'Scelta salvata in una versione nuova: vale dalla prossima pulizia.' },
  'impostazioni-in-conflitto': {
    tone: 'error',
    text: 'Le impostazioni erano state cambiate da un’altra parte dopo che le avevi aperte: la tua scelta non è stata salvata. La pagina mostra ora quella in vigore.',
  },
} as const satisfies Record<string, { tone: 'success' | 'error' | 'info'; text: string }>;

export type RetentionOutcome = keyof typeof RETENTION_OUTCOMES;

export function readRetentionOutcome(value: string | string[] | undefined): RetentionOutcome | null {
  const text = Array.isArray(value) ? value[0] : value;
  return text !== undefined && Object.hasOwn(RETENTION_OUTCOMES, text) ? (text as RetentionOutcome) : null;
}

/** Esito di un rifiuto dell'API che chiede di ricaricare la pagina; null per gli altri (restano nel modulo). */
export function retentionConflictOutcome(code: string | undefined): RetentionOutcome | null {
  switch (code) {
    case 'RETENTION_RUN_PENDING':
      return 'gia-in-corso';
    case 'RETENTION_SETTINGS_MISSING':
      return 'senza-impostazioni';
    case 'RETENTION_SETTINGS_VERSION_CONFLICT':
      return 'impostazioni-in-conflitto';
    default:
      return null;
  }
}

/** Giorni scelti nel primo passo (`?giorni=`): solo un intero da 1 a 365, altrimenti null. */
export function readRetentionDays(value: string | string[] | undefined): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (text === undefined || !/^\d{1,3}$/.test(text)) return null;
  const days = Number(text);
  return days >= 1 && days <= 365 ? days : null;
}
