// Presenza del computer (puntata 107): da quanto il worker è sveglio senza interruzioni e se ha dormito durante un
// lavoro. Il worker gira su un portatile che, a batteria, dorme e si sveglia per pochi secondi («DarkWake» del Mac):
// abbastanza per cominciare una lettura, non per finirla.
//
// Come si misura. Il worker prende un campione ogni `SYSTEM_PRESENCE_TICK_SECONDS` secondi: l'ora dell'orologio (che
// durante il sonno avanza) e, se c'è, un orologio monotono. Due regole, ognuna basta da sola:
// 1. buco tra due campioni: fra due campioni vicini passano molti più secondi di orologio dell'intervallo ⇒ il computer
//    dormiva (il timer non poteva scattare). Funziona con qualunque orologio monotono;
// 2. scarto tra i due orologi: il tempo d'orologio supera quello monotono di oltre la soglia ⇒ il monotono si è fermato
//    durante il sonno (CLOCK_UPTIME_RAW, `mach_absolute_time`). Su un Mac con Node 26 (libuv 1.52)
//    `process.hrtime`/`performance.now()` avanzano anche durante il sonno (provato: dall'avvio del sistema danno lo
//    stesso tempo dell'orologio dopo giorni con il computer addormentato), quindi oggi questa regola non scatta mai e
//    vale la prima; resta perché non costa nulla e copre una piattaforma con il monotono che si ferma.
// Un orologio che torna indietro di oltre la soglia si tratta come un sonno (conto da capo); uno scarto all'indietro più
// piccolo è un campione preso un attimo prima di un altro (due giri in parallelo) e non cambia nulla.
// Un ciclo d'eventi bloccato per oltre la soglia sembrerebbe un sonno: per il worker (letture di rete e database) non
// succede, e l'effetto sarebbe solo rimandare un lavoro pianificato.

/** Intervallo del campione. Scelta tecnica. */
export const SYSTEM_PRESENCE_TICK_SECONDS = 15;
/** Buco (o scarto tra gli orologi) oltre cui il computer si dice addormentato. Valore proposto, non approvato. */
export const SYSTEM_SLEEP_GAP_SECONDS = 60;
/**
 * Un lavoro pianificato parte solo col computer sveglio da almeno questi minuti: molto più dei 2–13 secondi di un
 * risveglio del sistema. Valore proposto, non approvato. Le richieste a mano non aspettano mai.
 */
export const SYSTEM_AWAKE_MIN_MINUTES = 3;

/** Un campione. `monoMs` null: orologio monotono non disponibile (per esempio un orario passato da chi chiama). */
export interface PresenceSample {
  wallMs: number;
  monoMs: number | null;
}

export interface SystemPresenceState {
  /** Inizio dell'ultimo tratto sveglio senza interruzioni (ora d'orologio). */
  awakeSinceMs: number;
  /** Ultimo campione accettato. */
  last: PresenceSample;
  /** Sonni visti finora: serve a dire se ce n'è stato uno dopo un istante. */
  sleeps: number;
}

const GAP_MS = SYSTEM_SLEEP_GAP_SECONDS * 1000;

/** Fra due campioni il computer ha dormito (buco, scarto tra gli orologi o orologio tornato indietro di molto). */
export function sleptBetween(previous: PresenceSample, next: PresenceSample): boolean {
  const wall = next.wallMs - previous.wallMs;
  if (wall > GAP_MS || wall < -GAP_MS) return true;
  if (previous.monoMs === null || next.monoMs === null) return false;
  return wall - (next.monoMs - previous.monoMs) > GAP_MS;
}

/** Aggiunge un campione. Un campione appena precedente all'ultimo (meno della soglia) non cambia nulla. */
export function observePresence(state: SystemPresenceState | null, sample: PresenceSample): SystemPresenceState {
  if (state === null) return { awakeSinceMs: sample.wallMs, last: sample, sleeps: 0 };
  if (sleptBetween(state.last, sample)) return { awakeSinceMs: sample.wallMs, last: sample, sleeps: state.sleeps + 1 };
  if (sample.wallMs < state.last.wallMs) return state;
  return { ...state, last: sample };
}

/** Da quando è sveglio, visto adesso; null senza campioni. Un sonno non ancora campionato vale come risveglio adesso. */
export function awakeSinceMs(state: SystemPresenceState | null, now: PresenceSample): number | null {
  if (state === null) return null;
  return sleptBetween(state.last, now) ? now.wallMs : state.awakeSinceMs;
}

/** Sveglio da abbastanza per far partire un lavoro pianificato. Senza campioni no: il primo giro arriva subito. */
export function awakeEnough(state: SystemPresenceState | null, now: PresenceSample): boolean {
  const since = awakeSinceMs(state, now);
  return since !== null && now.wallMs - since >= SYSTEM_AWAKE_MIN_MINUTES * 60_000;
}

/** Segno preso all'inizio di un lavoro: dove erano gli orologi e quanti sonni si erano visti. */
export interface PresenceMark {
  at: PresenceSample;
  sleeps: number;
}

export const presenceMark = (state: SystemPresenceState | null, now: PresenceSample): PresenceMark => ({ at: now, sleeps: state?.sleeps ?? 0 });

/**
 * Il computer ha dormito dal segno a adesso? Sì se un campione ha visto un sonno dopo il segno, se ce n'è uno non ancora
 * campionato (buco dall'ultimo campione) o se dal segno l'orologio è andato avanti molto più del monotono. Non guarda la
 * durata del lavoro: un lavoro lungo da sveglio non è un sonno.
 */
export function sleptSince(mark: PresenceMark, state: SystemPresenceState | null, now: PresenceSample): boolean {
  if (state !== null && (state.sleeps > mark.sleeps || sleptBetween(state.last, now))) return true;
  if (mark.at.monoMs === null || now.monoMs === null) return false;
  return now.wallMs - mark.at.wallMs - (now.monoMs - mark.at.monoMs) > GAP_MS;
}
