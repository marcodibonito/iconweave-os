import {
  type AgentReportListItem,
  type AgentReportResponse,
  type ListResponse,
  MAIL_RESOURCE,
  type MailSendConnectionResponse,
  type OpportunityDetailResponse,
  type OpportunityMarginResponse,
  OUTBOUND_MAIL_OPERATION,
  type OutboundRecipientsResponse,
  type ProposalEmailPreviewResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PermissionLine } from '../../../../../../../components/outbound-emails';
import { ProposalPdfPreview } from '../../../../../../../components/email-attachment';
import { ProposalTotals } from '../../../../../../../components/proposal-content';
import { ProposalSendPreview, previewBlockers } from '../../../../../../../components/proposal-send';
import { ProposalSendForm } from '../../../../../../../components/proposal-send-form';
import { Card, Notice, PageHeader, Pill } from '../../../../../../../components/ui';
import { WorkPage } from '../../../../../../../components/work-page';
import { apiGet, apiSend } from '../../../../../../../lib/api-data';
import { PROPOSAL_STATUS } from '../../../../../../../lib/crm-labels';
import { formatAmount, formatDate } from '../../../../../../../lib/format';
import { sendMarginWarning } from '../../../../../../../lib/margin-labels';
import { reportHref } from '../../../../../../../lib/agent-report-labels';
import { readAssessmentNote } from '../../../../../../../lib/offer-assessment-note';
import { opportunityHref } from '../../../../../../../lib/offer-draft-labels';
import { REVIEW_TASK, reviewSendNote } from '../../../../../../../lib/offer-review-labels';
import { addAddressHref, COUNTERPARTY_KIND, isUuid, proposalPdfPreviewHref, proposalSendHref } from '../../../../../../../lib/outbound-email-labels';
import { requireOwner } from '../../../../../../../lib/session';
import { ServiceUnavailable } from '../../../../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Prepara l’invio dell’offerta · Iconweave OS' };

/**
 * «Prepara l'invio» di una versione dell'offerta: anteprima esatta composta dall'API, destinatario scelto tra gli
 * indirizzi della trattativa, conferma. Non parte nulla: nasce la richiesta di consenso L2 sul testo esatto.
 */
export default async function ProposalSendPage({ params }: { params: Promise<{ id: string; proposalId: string }> }) {
  const { id, proposalId } = await params;
  if (!isUuid(id) || !isUuid(proposalId)) notFound();
  const href = proposalSendHref(id, proposalId);
  const back = opportunityHref(id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const opportunityRead = await apiGet<OpportunityDetailResponse>(`/opportunities/${encodeURIComponent(id)}`);
  if (opportunityRead.kind === 'not-found') notFound();
  if (opportunityRead.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const opportunity = opportunityRead.data;
  // La versione deve essere di questa trattativa: altrimenti la pagina non esiste.
  const proposal = opportunity.proposals.find((item) => item.id === proposalId);
  if (!proposal) notFound();
  const [preview, recipients, connection, marginRead, reviewList, assessmentNote] = await Promise.all([
    apiSend<ProposalEmailPreviewResponse>('/outbound-emails/proposal-preview', 'POST', { proposalId }, { fields: [] }),
    apiGet<OutboundRecipientsResponse>(`/outbound-emails/recipients?opportunityId=${encodeURIComponent(id)}`),
    apiGet<MailSendConnectionResponse>('/mail/send-connection'),
    // Margine calcolato dall'API: solo un avviso, mai un blocco dell'invio.
    apiGet<OpportunityMarginResponse>(`/opportunities/${encodeURIComponent(id)}/margin`),
    // Ultimo parere del CFO completato sulla trattativa: solo una nota, mai un blocco dell'invio.
    apiGet<ListResponse<AgentReportListItem>>(`/agent-reports?taskKey=${REVIEW_TASK}&opportunityId=${encodeURIComponent(id)}&status=completed&limit=1`),
    // Ultima valutazione del CEO completata sulla trattativa: solo una nota, mai un blocco dell'invio.
    readAssessmentNote(id, proposal.version),
  ]);
  const reviewItem = reviewList.kind === 'ok' ? (reviewList.data.items[0] ?? null) : null;
  const reviewRead = reviewItem ? await apiGet<AgentReportResponse>(`/agent-reports/${encodeURIComponent(reviewItem.id)}`) : null;
  // Senza lettura (API giù o errore) nessuna nota: non si dice «nessun parere» se non lo si sa.
  const reviewNote =
    reviewList.kind !== 'ok' || (reviewRead !== null && reviewRead.kind !== 'ok')
      ? null
      : reviewSendNote(reviewRead?.kind === 'ok' ? reviewRead.data : null, proposal.version);
  const marginWarning = marginRead.kind === 'ok' ? sendMarginWarning(marginRead.data, proposalId, marginRead.data.cost?.marginThresholdPercent ?? null) : null;
  if (recipients.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  const status = PROPOSAL_STATUS[proposal.status];
  const header = (
    <PageHeader
      eyebrow={`Offerta · versione ${proposal.version}`}
      title="Prepara l’invio"
      back={{ href: back, label: opportunity.title }}
      meta={
        <>
          <Pill tone={status.tone}>{status.label}</Pill>
          <span>
            imponibile {formatAmount(proposal.amount, proposal.currency)}
            {proposal.grossAmount !== null && ` · totale ${formatAmount(proposal.grossAmount, proposal.currency)} IVA inclusa`}
          </span>
          {proposal.validUntil && <span>valida fino al {formatDate(proposal.validUntil)}</span>}
        </>
      }
    />
  );
  if (!preview.ok) {
    return (
      <WorkPage section="crm" header={header}>
        <Notice tone="error">{preview.state.formError ?? 'Anteprima non disponibile: riprova più tardi.'}</Notice>
      </WorkPage>
    );
  }
  const blocked = previewBlockers(preview.data).length > 0;
  const options = recipients.kind === 'ok' ? recipients.data.options : [];
  const withoutAddress = recipients.kind === 'ok' ? recipients.data.withoutAddress : [];
  const sender = connection.kind === 'ok' ? connection.data.senders.find((item) => item.origin === 'proposal') : undefined;
  const operationType = connection.kind === 'ok' ? connection.data.operationType : OUTBOUND_MAIL_OPERATION;
  const resource = connection.kind === 'ok' ? connection.data.resource : MAIL_RESOURCE;

  return (
    <WorkPage section="crm" header={header}>
      {marginWarning && (
        <Notice tone={marginWarning.tone}>
          {marginWarning.text} <Link href={marginWarning.href}>{marginWarning.linkLabel}</Link>
        </Notice>
      )}
      {reviewNote && (
        <Notice tone={reviewNote.tone}>
          {reviewNote.text}{' '}
          {reviewNote.reportId ? <Link href={reportHref(reviewNote.reportId)}>Apri il parere</Link> : <Link href={`${back}#parere-cfo`}>Parere del CFO</Link>}
        </Notice>
      )}
      {assessmentNote && (
        <Notice tone={assessmentNote.tone}>
          {assessmentNote.text}{' '}
          {assessmentNote.reportId ? (
            <Link href={reportHref(assessmentNote.reportId)}>Apri la valutazione</Link>
          ) : (
            <Link href={`${back}#valutazione-ceo`}>Valutazione del CEO</Link>
          )}
        </Notice>
      )}
      <div className="grid">
        <Card title="Anteprima esatta" className="span-7">
          <p className="card-note">
            Ciò che riceverebbe il destinatario, come testo semplice: oggetto e testo li compone il sistema dal contenuto della versione (testo, voci
            con sconto e IVA, imponibile, IVA per aliquota, totale, valuta e validità), senza un modello, con il PDF dell&apos;offerta allegato. Per
            cambiare una virgola crea una nuova versione.
          </p>
          <ProposalSendPreview preview={preview.data} />
          <ProposalTotals proposal={proposal} />
          <ProposalPdfPreview preview={preview.data} previewHref={proposalPdfPreviewHref(opportunity.id, proposal.id)} />
        </Card>

        <Card title="A chi inviarla" className="span-5">
          {recipients.kind === 'error' ? (
            <Notice tone="error">{recipients.message}</Notice>
          ) : blocked ? (
            <p className="card-note">
              Finché c&apos;è un blocco l&apos;invio non si prepara. <Link href={back}>Torna alla trattativa</Link>.
            </p>
          ) : options.length === 0 ? (
            <p className="card-note">
              Né il cliente, né i suoi referenti, né il lead della trattativa hanno un indirizzo email in anagrafica: l&apos;offerta non si invia
              da qui. Aggiungi un indirizzo, poi torna su questa pagina.
            </p>
          ) : (
            <>
              {sender && !sender.allowed && connection.kind === 'ok' && (
                <div className="em-denied" role="note">
                  <p>Oggi questa email non nascerebbe: il Governor la nega. L&apos;API la rifiuterà finché la causa qui sotto resta.</p>
                  <ul className="inv-issues">
                    <PermissionLine permission={sender} resource={connection.data.resource} operationType={connection.data.operationType} />
                  </ul>
                </div>
              )}
              <ProposalSendForm
                opportunityId={opportunity.id}
                proposalId={proposal.id}
                version={proposal.version}
                options={options}
                operationType={operationType}
                resource={resource}
              />
            </>
          )}
          {withoutAddress.length > 0 && (
            <>
              <p className="card-note">Senza indirizzo, quindi non selezionabili:</p>
              <ul className="em-facts">
                {withoutAddress.map((item) => {
                  const link = addAddressHref(item, opportunity.clientId);
                  return (
                    <li key={`${item.counterpartyKind}:${item.counterpartyId}`}>
                      <span className="mail-text">{item.label}</span> ({COUNTERPARTY_KIND[item.counterpartyKind].toLowerCase()})
                      {link && (
                        <>
                          {' · '}
                          <Link href={link}>aggiungi l’indirizzo</Link>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </Card>

        <Card title="Come parte" className="span-12">
          <ul className="em-facts">
            <li>Un solo destinatario, scelto tra gli indirizzi della trattativa in anagrafica (cliente, suoi referenti, lead): nessun indirizzo scritto a mano.</li>
            <li>Testo semplice con un solo allegato, il PDF dell&apos;offerta generato dal sistema, dalla casella collegata, a nome dell&apos;agente commerciale (cmo).</li>
            <li>
              «Prepara per il consenso» crea una richiesta in <Link href="/approvazioni">Approvazioni</Link> e la versione passa «In approvazione»: parte
              solo se approvi, una volta sola, con questo testo esatto e questo PDF.
            </li>
            <li>Inviata davvero ⇒ la versione diventa «Inviata». Rifiutata, revocata, scaduta o non partita ⇒ torna in bozza. Esito incerto ⇒ resta in approvazione finché non si chiarisce.</li>
            <li>Prima di partire si ricontrolla che versione, trattativa e destinatario siano ancora quelli di adesso e che il PDF salvato sia quello approvato.</li>
          </ul>
        </Card>
      </div>
    </WorkPage>
  );
}
