import {
  type AgentReportResponse,
  MAIL_RESOURCE,
  type MailSendConnectionResponse,
  OUTBOUND_MAIL_OPERATION,
  type OutboundRecipientsResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MailTabs } from '../../../components/mail';
import { OutboundEmailForm } from '../../../components/outbound-email-form';
import { PermissionLine } from '../../../components/outbound-emails';
import { Card, Notice, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { MODEL_TEXT_NOTE, reportHref } from '../../../lib/agent-report-labels';
import { apiGet } from '../../../lib/api-data';
import { draftUse, readDraftParam, usableDraft } from '../../../lib/lead-qualification-labels';
import type { SearchParams } from '../../../lib/list-params';
import {
  addAddressHref,
  COMPOSE_API_PARAM,
  composeBackHref,
  COUNTERPARTY_KIND,
  readComposeTarget,
} from '../../../lib/outbound-email-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Scrivi una email · Iconweave OS' };

const KIND_LABEL = { cliente: 'cliente', lead: 'lead', fornitore: 'fornitore' } as const;

export default async function ComposePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const search = await searchParams;
  const target = readComposeTarget(search);
  // Si scrive solo dalla scheda di un record: senza un record valido la pagina non esiste.
  if (!target) notFound();
  // Bozza della qualificazione del CMO (`?bozza=<rapporto>`): solo per un lead; la pagina rilegge il rapporto dall'API e
  // controlla che sia una qualificazione completata di QUESTO lead, con una bozza e i controlli superati.
  const draftId = target.kind === 'lead' ? readDraftParam(search) : null;
  const href = `/posta/scrivi?${target.kind}=${encodeURIComponent(target.id)}${draftId ? `&bozza=${encodeURIComponent(draftId)}` : ''}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const [recipients, connection, draftReport] = await Promise.all([
    apiGet<OutboundRecipientsResponse>(`/outbound-emails/recipients?${COMPOSE_API_PARAM[target.kind]}=${encodeURIComponent(target.id)}`),
    apiGet<MailSendConnectionResponse>('/mail/send-connection'),
    draftId ? apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(draftId)}`) : Promise.resolve(null),
  ]);
  const report = draftReport?.kind === 'ok' ? draftReport.data : null;
  const draft = draftId ? usableDraft(report, target.id) : null;
  const use = report ? draftUse(report, target.id) : null;
  const draftProblem =
    draftId && draft === null ? (use !== null && !use.usable ? use.reason : 'Non riesco a leggere la qualificazione del CMO (o non è di questa azienda).') : null;
  if (recipients.kind === 'not-found') notFound();
  if (recipients.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  const back = { href: composeBackHref(target), label: `Scheda del ${KIND_LABEL[target.kind]}` };
  if (recipients.kind === 'error') {
    return (
      <WorkPage section="posta" header={<PageHeader eyebrow="Email in uscita" title="Scrivi una email" back={back} />}>
        <Notice tone="error">{recipients.message}</Notice>
      </WorkPage>
    );
  }
  const { options, withoutAddress } = recipients.data;
  // Nome del record: quello dell'indirizzo principale, altrimenti quello del record senza indirizzo.
  const mainKind = target.kind === 'cliente' ? 'client' : target.kind === 'lead' ? 'lead' : 'supplier';
  const name =
    options.find((option) => option.counterpartyKind === mainKind)?.label ??
    withoutAddress.find((item) => item.counterpartyKind === mainKind)?.label ??
    COUNTERPARTY_KIND[mainKind];
  const clientId = target.kind === 'cliente' ? target.id : null;
  const sender = connection.kind === 'ok' ? connection.data.senders.find((item) => item.origin === 'manual') : undefined;

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow={`Email in uscita · ${COUNTERPARTY_KIND[mainKind].toLowerCase()}`}
          title={`Scrivi a ${name}`}
          back={back}
          meta={<MailTabs active={null} />}
        />
      }
    >
      {options.length === 0 ? (
        <Card title="Nessun indirizzo">
          <p className="card-note">
            {target.kind === 'cliente'
              ? 'Né il cliente né i suoi referenti hanno un indirizzo email in anagrafica: a loro non si scrive. Aggiungi un indirizzo, poi torna qui.'
              : `Il ${KIND_LABEL[target.kind]} non ha un indirizzo email in anagrafica: non gli si scrive. Aggiungilo, poi torna qui.`}
          </p>
          <WithoutAddress items={withoutAddress} clientId={clientId} />
        </Card>
      ) : (
        <div className="grid">
          <Card title="Nuova email" className="span-7">
            {draft && draftId && (
              <div className="em-denied" role="note">
                <p>
                  Oggetto e testo vengono dalla bozza della <Link href={reportHref(draftId)}>qualificazione del CMO</Link>. {MODEL_TEXT_NOTE} Rileggili e
                  cambiali come vuoi: parte solo il testo che approvi.
                </p>
              </div>
            )}
            {draftProblem && <Notice tone="error">{`La bozza del CMO non si usa: ${draftProblem} Il modulo è vuoto.`}</Notice>}
            {sender && !sender.allowed && connection.kind === 'ok' && (
              <div className="em-denied" role="note">
                <p>
                  Oggi questa email non nascerebbe: il Governor la nega. Puoi scriverla lo stesso; l&apos;API la rifiuterà finché la causa
                  qui sotto resta, e il testo resterà nel modulo.
                </p>
                <ul className="inv-issues">
                  <PermissionLine permission={sender} resource={connection.data.resource} operationType={connection.data.operationType} />
                </ul>
              </div>
            )}
            <OutboundEmailForm
              options={options}
              operationType={connection.kind === 'ok' ? connection.data.operationType : OUTBOUND_MAIL_OPERATION}
              resource={connection.kind === 'ok' ? connection.data.resource : MAIL_RESOURCE}
              draft={draft}
            />
          </Card>
          <Card title="Come parte" className="span-5">
            <ul className="em-facts">
              <li>Un solo destinatario, scelto tra gli indirizzi in anagrafica: nessun indirizzo scritto a mano.</li>
              <li>Testo semplice, senza allegati, dalla casella collegata, a nome dell&apos;agente commerciale (cmo).</li>
              <li>
                «Prepara per il consenso» crea una richiesta in <Link href="/approvazioni">Approvazioni</Link>: la email parte solo se approvi, una
                volta sola, con questo testo esatto. Per cambiare una virgola serve una nuova email.
              </li>
              <li>Prima di partire si ricontrolla che l&apos;indirizzo sia ancora quello in anagrafica.</li>
            </ul>
            {withoutAddress.length > 0 && (
              <>
                <p className="card-note">Senza indirizzo, quindi non selezionabili:</p>
                <WithoutAddress items={withoutAddress} clientId={clientId} />
              </>
            )}
          </Card>
        </div>
      )}
    </WorkPage>
  );
}

function WithoutAddress({ items, clientId }: { items: OutboundRecipientsResponse['withoutAddress']; clientId: string | null }) {
  if (items.length === 0) return null;
  return (
    <ul className="em-facts">
      {items.map((item) => {
        const link = addAddressHref(item, clientId);
        return (
          <li key={`${item.counterpartyKind}:${item.counterpartyId}`}>
            <span className="mail-text">{item.label}</span> ({COUNTERPARTY_KIND[item.counterpartyKind].toLowerCase()})
            {link && (
              <>
                {' · '}
                <Link href={link}>{item.counterpartyKind === 'client_contact' ? 'aggiungi l’indirizzo dalla scheda del cliente' : 'aggiungi l’indirizzo'}</Link>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}
