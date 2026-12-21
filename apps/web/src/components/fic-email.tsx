// Email di clienti e fornitori lette da Fatture in Cloud (puntate 102 e 103): nella scheda si vede da dove viene
// l'indirizzo, se lì ce n'è un altro o perché manca; quando lì ce n'è più d'uno il proprietario ne sceglie uno, dalla scheda
// o dai solleciti. Il programma non ne consiglia nessuno. Gli indirizzi sono testo semplice.
import { type ClientWithoutAddress, FIC_CONTACT_OPERATIONS, FIC_CONTACT_SCOPES, FIC_RESOURCE, type FicConnectionResponse, type FicEmailReadingResponse, type PaymentReminderCandidatesResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { contactEmailNote, contactReads, type FicEmailSubject, MISSING_EMAIL_HREF, missingAddressTitle, missingEmailReason } from '../lib/fic-email-labels';
import { formatAmount, formatDateTime } from '../lib/format';
import { ActionForm, type ServerFormAction, SubmitButton } from './form';
import { Card, Notice, Pill } from './ui';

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

interface ContactReading extends FicEmailReadingResponse {
  email: string | null;
}

const canChoose = (contact: ContactReading) => (contact.email ?? '').trim() === '' && contact.ficEmailOptions.length > 0;

/** Come `contactEmailCell`, e se l'email manca anche il motivo. Chi non è collegato a Fatture in Cloud resta «—». */
export function contactEmailWithReason(contact: ContactReading, linked: boolean): ReactNode {
  if ((contact.email ?? '').trim() !== '' || (!linked && contact.ficEmailState === null && !contact.ficEmail)) return contactEmailCell(contact.email, contact.ficEmail);
  const note = contactEmailNote(null, contact.ficEmail);
  return (
    <span className="ui-cell-stack">
      <span>{missingEmailReason(contact, linked).text}</span>
      {note && <span className="ui-item-detail mail-text">{note}</span>}
      {canChoose(contact) && <a href="#email">Scegli l&apos;indirizzo</a>}
    </span>
  );
}

/** Indirizzi trovati, nell'ordine in cui sono scritti in Fatture in Cloud, ciascuno col suo pulsante. */
export function FicEmailChoice({ name, options, action }: { name: string; options: readonly string[]; action: ServerFormAction }) {
  return (
    <div className="fe-choice">
      <p className="card-note">
        {options.length === 1
          ? 'In Fatture in Cloud c’è altro testo accanto a questo indirizzo: usalo solo se è quello giusto.'
          : 'Sono nell’ordine in cui li hai scritti in Fatture in Cloud: il programma non ne consiglia nessuno.'}
      </p>
      <ul className="fe-options" aria-label={`Indirizzi trovati per ${name}`}>
        {options.map((address) => (
          <li key={address} className="fe-option">
            <span className="fe-address">{address}</span>
            <ActionForm
              action={action}
              label={`Usa ${address} per ${name}`}
              confirm={{
                title: 'Usi questo indirizzo?',
                message: `L'email di ${name} diventa ${address}. Non parte nessuna email e Fatture in Cloud non cambia. Puoi modificarla dalla scheda.`,
                confirmLabel: 'Usa questo indirizzo',
              }}
            >
              <input type="hidden" name="address" value={address} />
              <SubmitButton variant="secondary" size="sm" pendingLabel="Salvataggio…">
                Usa questo indirizzo<span className="sr-only">: {address}</span>
              </SubmitButton>
            </ActionForm>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Nella scheda di cliente e fornitore, solo se l'email manca e c'è tra che cosa scegliere. */
export function FicEmailChoiceCard({ contact, action }: { contact: ContactReading & { name: string }; action: ServerFormAction }) {
  if (!canChoose(contact)) return null;
  return (
    <Card title="Scegli l'indirizzo email" className="span-12" id="email">
      <p>{missingEmailReason(contact).text}</p>
      <FicEmailChoice name={contact.name} options={contact.ficEmailOptions} action={action} />
    </Card>
  );
}

/** Negli elenchi filtrati per «senza email»: il motivo sotto il nome e, se c'è da scegliere, dove farlo. */
export function MissingEmailDetail({ contact, linked, href }: { contact: ContactReading; linked: boolean; href: string }) {
  return (
    <span className="ui-item-detail">
      {missingEmailReason(contact, linked).text} {canChoose(contact) ? <Link href={`${href}#email`}>Scegli l&apos;indirizzo</Link> : <Link href={`${href}/modifica`}>Scrivi l&apos;indirizzo</Link>}
    </span>
  );
}

/** Rimandi agli elenchi di chi è senza email. */
export function MissingEmailLinks() {
  const link = (subject: FicEmailSubject, label: string) => <Link href={MISSING_EMAIL_HREF[subject]}>{label}</Link>;
  return (
    <>
      Vedi quali: {link('clienti', 'clienti senza email')}, {link('fornitori', 'fornitori senza email')}.
    </>
  );
}

/** Letture facoltative dell'anagrafica: permesso dell'agente, permesso del token e com'è andata l'ultima importazione. */
export function ContactReadsStatus({ connection }: { connection: FicConnectionResponse }) {
  return (
    <>
      <p className="card-note">
        Dopo i documenti l&apos;importazione legge anche le email di clienti e fornitori e riempie quelle che mancano qui. Sono letture facoltative:
        senza, le fatture si importano lo stesso. Un indirizzo scritto o tolto da te non cambia. <MissingEmailLinks />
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
          <Link href="/fatture/importazioni">importazione</Link>. Oppure scrivi l&apos;indirizzo nella scheda del cliente.
        </>
      ) : (
        <>
          I clienti di Fatture in Cloud sono stati letti il {formatDateTime(withoutAddress.clientEmailsReadAt)}. Il motivo, cliente per cliente, e gli
          indirizzi tra cui scegliere sono in <a href="#senza-indirizzo">Clienti senza indirizzo</a>.
        </>
      )}
    </Notice>
  );
}

/** Nei solleciti: chi sono, quanto devono, perché manca l'indirizzo e, se lì ce n'è più d'uno, la scelta. */
export function ClientsWithoutAddressCard({ clients, action }: { clients: readonly ClientWithoutAddress[]; action: (clientId: string) => ServerFormAction }) {
  if (clients.length === 0) return null;
  return (
    <Card title="Clienti senza indirizzo" className="span-12" id="senza-indirizzo">
      <ul className="ui-list" aria-label="Clienti con rate scadute senza indirizzo">
        {clients.map((client) => {
          const reason = missingEmailReason(client);
          const href = `/clienti/${encodeURIComponent(client.clientId)}`;
          return (
            <li key={client.clientId} className="fe-client">
              <p className="fe-client-head">
                <Link href={href} className="ui-row-link">
                  {client.clientName}
                </Link>
                <Pill tone={reason.tone}>{reason.label}</Pill>
              </p>
              <p className="card-note">
                {formatAmount(client.overdueTotal, client.currency)} scaduti. {reason.text}
              </p>
              {client.ficEmailOptions.length > 0 && <FicEmailChoice name={client.clientName} options={client.ficEmailOptions} action={action(client.clientId)} />}
              <p className="card-note">
                <Link href={`${href}/modifica`}>
                  {client.ficEmailOptions.length > 0 ? 'Oppure scrivi un altro indirizzo' : 'Scrivi l’indirizzo'}
                  <span className="sr-only"> di {client.clientName}</span>
                </Link>
              </p>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
