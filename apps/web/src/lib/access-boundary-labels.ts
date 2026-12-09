// Confini dei permessi degli agenti (puntata 78; baseline sezione 31, «Accessi non delimitati»; regole 5 e 12): parole e
// piccole regole di presentazione per Impostazioni · Agenti. I casi li calcola l'API con la regola pura di core
// (`GET /policy`, campo `access`), la stessa dell'evidenza «Accessi delimitati» del gate G4: qui non si ricalcola nulla.
// La pagina non cambia la policy: restringere resta una modifica del proprietario, una restrizione con il suo motivo.
// Logica pura, provata in access-boundary-labels.test.ts.
import type { AccessInfoReasonValue, AccessUnboundedReasonValue, PolicyAccessResponse } from '@iconweave/contracts';

export const ACCESS_UNBOUNDED_TEXT: Record<AccessUnboundedReasonValue, { label: string; text: string }> = {
  UNBOUNDED_RESOURCE: {
    label: 'Senza confini sulla risorsa',
    text: 'Nessuna risorsa è elencata: il permesso vale su qualunque risorsa dell’operazione (qualunque casella, calendario, azienda o conversazione), non solo su quelle configurate.',
  },
  UNBOUNDED_RECIPIENTS: {
    label: 'Senza confini sui destinatari',
    text: 'Nessun indirizzo né dominio è elencato: il permesso vale verso qualunque destinatario. Un’azione L2 aspetta comunque il tuo consenso, ma il permesso non la limita.',
  },
};

export const ACCESS_INFO_TEXT: Record<AccessInfoReasonValue, { label: string; text: (days: number) => string }> = {
  NO_EXPIRY: {
    label: 'Senza scadenza',
    text: () => 'Il permesso non ha una scadenza: vale finché non lo sospendi o lo revochi. Solo per informazione.',
  },
  UNUSED_RECENTLY: {
    label: 'Non usato di recente',
    text: (days) =>
      `Negli ultimi ${days} giorni il Governor non ha mai ammesso un’azione con questo permesso (le richieste negate non contano). Solo per informazione: forse non serve più.`,
  },
};

/** Segno breve nella riga chiusa del permesso. */
export const ACCESS_UNBOUNDED_MARK = 'Senza confini';

/**
 * Come si restringe oggi, in parole. Non c'è un comando apposta per cambiare solo risorse o destinatari: «Concedi un
 * permesso» sulla stessa operazione sostituisce i limiti, e la policy lo registra come restrizione se nulla si allarga
 * (`classifyPolicyChange` del Governor). Altrimenti restano «Sospendi» e «Revoca».
 */
export const ACCESS_RESTRICT_HOW =
  'Per restringerlo non c’è un comando solo per risorse o destinatari: usa «Concedi un permesso» di questo agente sulla stessa operazione, con gli stessi livello, tetto di costo e scadenza ed elencando le risorse o i destinatari ammessi. I nuovi limiti sostituiscono quelli di adesso e la nuova versione della policy è una restrizione. Puoi anche sospenderlo o revocarlo qui sotto. Niente cambia da solo.';

export interface CapabilityAccessMarks {
  unbounded: AccessUnboundedReasonValue[];
  informative: AccessInfoReasonValue[];
}

/** I casi di un permesso (agente e operazione) dai dati dell'API; vuoto se non è attivo o non ha casi. */
export function capabilityAccessMarks(access: PolicyAccessResponse | undefined, agentKey: string, operationType: string): CapabilityAccessMarks {
  if (!access) return { unbounded: [], informative: [] };
  const same = (item: { agentKey: string; operationType: string }) => item.agentKey === agentKey && item.operationType === operationType;
  return {
    unbounded: access.unbounded.filter(same).map((item) => item.reason),
    informative: access.informative.filter(same).map((item) => item.reason),
  };
}

/** Riepilogo in cima alla pagina: quanti permessi restringere, poi i conteggi informativi. Null senza permessi attivi. */
export function accessSummaryText(access: PolicyAccessResponse): { tone: 'error' | 'info'; text: string } | null {
  const { counts } = access;
  if (counts.active === 0) return null;
  const info: string[] = [];
  if (counts.noExpiry > 0) info.push(counts.noExpiry === 1 ? '1 senza scadenza' : `${counts.noExpiry} senza scadenza`);
  if (counts.unusedRecently > 0) {
    info.push(
      counts.unusedRecently === 1
        ? `1 non usato negli ultimi ${access.unusedDays} giorni`
        : `${counts.unusedRecently} non usati negli ultimi ${access.unusedDays} giorni`,
    );
  }
  const infoText = info.length > 0 ? ` Solo per informazione: ${info.join(', ')}.` : '';
  const active = counts.active === 1 ? '1 permesso attivo' : `${counts.active} permessi attivi`;
  if (counts.unboundedCapabilities === 0) {
    return { tone: 'info', text: `${active}: ${counts.active === 1 ? 'con' : 'tutti con'} risorse e destinatari delimitati.${infoText}` };
  }
  const parts: string[] = [];
  if (counts.unboundedResource > 0) parts.push(`${counts.unboundedResource} sulla risorsa`);
  if (counts.unboundedRecipients > 0) parts.push(`${counts.unboundedRecipients} sui destinatari`);
  const toRestrict =
    counts.unboundedCapabilities === 1 ? '1 permesso da restringere' : `${counts.unboundedCapabilities} permessi da restringere`;
  return {
    tone: 'error',
    text: `${toRestrict} su ${counts.active === 1 ? '1 attivo' : `${counts.active} attivi`}, segnati «${ACCESS_UNBOUNDED_MARK}» (${parts.join(', ')}). Restringerli è una tua modifica della policy: la pagina non cambia nulla da sola.${infoText}`,
  };
}
