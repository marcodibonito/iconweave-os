// Email di clienti e fornitori lette da Fatture in Cloud (puntata 102): nella scheda si vede da dove viene l'indirizzo e se
// lì ce n'è un altro; nei solleciti a quanti clienti manca e che cosa fare. Gli indirizzi sono testo semplice.
import { FIC_CONTACT_OPERATIONS, FIC_CONTACT_SCOPES, FIC_RESOURCE, type FicConnectionResponse, type PaymentReminderCandidatesResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { contactEmailNote, contactReads, missingAddressTitle } from '../lib/fic-email-labels';
import { formatDateTime } from '../lib/format';
import { Notice, Pill } from './ui';

/** Valore del campo «Email» della scheda, con la provenienza. Null se non c'è nulla da mostrare (la scheda scrive «—»). */
export function contactEmailCell(email: string | null, ficEmail: string | null): ReactNode {
  const note = contactEmailNote(email, ficEmail);
  if (!email && !note) return null;
  return (
    <span className="ui-cell-stack">
      {email && <a href={`mailto:${email}`}>{email}</a>}
      {note && <span className="ui-item-detail mail-text">{note}</span>}
    </span>
  );
}

/** Letture facoltative dell'anagrafica: permesso dell'agente, permesso del token e com'è andata l'ultima importazione. */
export function ContactReadsStatus({ connection }: { connection: FicConnectionResponse }) {
  return (
    <>
      <p className="card-note">
        Dopo i documenti l&apos;importazione legge anche le email di clienti e fornitori e riempie quelle che mancano qui. Sono letture facoltative:
        senza, le fatture si importano lo stesso. Un indirizzo scritto o tolto da te non cambia.
      </p>
      <ul className="inv-issues">
        {contactReads(connection).map((read) => (
          <li key={read.operationType}>
            <p>
              <Pill tone={read.state.tone}>{read.state.label}</Pill> {read.label}
            </p>
            <p className="card-note mail-text">
              Operazione <code className="gov-code">{read.operationType}</code>, livello L0, agente {connection.agentKey}, risorsa{' '}
              <code className="gov-code">{connection.resource}</code>. Al token di Fatture in Cloud serve <code className="gov-code">{read.scope}</code>.
            </p>
            {read.toGrant && (
              <p className="card-note">
                Concedila da <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>.
              </p>
            )}
            {read.warning && <p className="card-note">{read.warning}</p>}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Nei solleciti: clienti con rate scadute senza indirizzo, e che cosa fare. */
export function MissingAddressNotice({ withoutAddress }: { withoutAddress: PaymentReminderCandidatesResponse['withoutAddress'] }) {
  if (withoutAddress.count === 0) return null;
  const operation = FIC_CONTACT_OPERATIONS.clients;
  return (
    <Notice tone="info">
      <strong>{missingAddressTitle(withoutAddress.count)}</strong>{' '}
      {withoutAddress.clientEmailsReadAt === null ? (
        <>
          Gli indirizzi dei clienti non sono ancora stati letti da Fatture in Cloud. Concedi all&apos;agente cfo{' '}
          <code className="gov-code">{operation}</code> (livello L0, risorsa <code className="gov-code">{FIC_RESOURCE}</code>) in{' '}
          <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>, controlla che il token abbia{' '}
          <code className="gov-code">{FIC_CONTACT_SCOPES[operation]}</code> e avvia una nuova{' '}
          <Link href="/fatture/importazioni">importazione</Link>. Oppure scrivi l&apos;indirizzo nella scheda del cliente, dall&apos;elenco qui sotto.
        </>
      ) : (
        <>
          I clienti di Fatture in Cloud sono stati letti il {formatDateTime(withoutAddress.clientEmailsReadAt)}: l&apos;indirizzo manca anche lì, non è
          utilizzabile (testo non valido, più indirizzi, solo la PEC) oppure l&apos;hai tolto tu. Scrivilo nella scheda del cliente, dall&apos;elenco qui
          sotto. I motivi, contati, sono negli avvisi delle <Link href="/fatture/importazioni">importazioni</Link>.
        </>
      )}
    </Notice>
  );
}
