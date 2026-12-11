import type { ListResponse, OpportunityDetailResponse, OutboundEmailResponse, ProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../../components/form';
import { NoteIcon } from '../../../../components/icons';
import { ButtonLink, Card, DataList, EmptyState, Notice, PageHeader, Pill } from '../../../../components/ui';
import { CommercialChainSection } from '../../../../components/commercial-chain-section';
import { OfferDraftSection } from '../../../../components/offer-draft-section';
import { OfferEstimateSection } from '../../../../components/offer-estimate-section';
import { OfferAssessmentSection } from '../../../../components/offer-assessment-section';
import { OfferReviewSection } from '../../../../components/offer-review-section';
import { OpportunityOutcomeSection } from '../../../../components/opportunity-outcome';
import { ProposalContent } from '../../../../components/proposal-content';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import {
  canAddProposal,
  isOpportunityOpen,
  OPPORTUNITY_STAGE,
  outcomeMessage,
  PROPOSAL_STATUS,
  proposalMoves,
} from '../../../../lib/crm-labels';
import { formatAmount, formatDate, formatDateTime, formatDay, formatOptionalAmount } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { clientNames, supplierNames } from '../../../../lib/lookups';
import { newProposalHref } from '../../../../lib/offer-draft-labels';
import {
  latestEmailByProposal,
  opportunityEmailsHref,
  proposalSendHref,
  proposalSendReadiness,
  proposalSendSituation,
} from '../../../../lib/outbound-email-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { closeOpportunity, setProposalStatus } from '../../actions';
import { CrmTabs } from '../../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Trattativa · Iconweave OS' };

export default async function OpportunityPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/crm/trattative/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<OpportunityDetailResponse>(`/opportunities/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const opportunity = result.data;
  const [clients, agents, emailsRead] = await Promise.all([
    clientNames([opportunity.clientId]),
    opportunity.salesAgentId ? supplierNames([opportunity.salesAgentId]) : Promise.resolve(new Map<string, string>()),
    // Email delle versioni (dalla più recente): dicono a che punto è l'invio di ciascuna.
    opportunity.proposals.length > 0
      ? apiGet<ListResponse<OutboundEmailResponse>>(`/outbound-emails?origin=proposal&opportunityId=${encodeURIComponent(opportunity.id)}&limit=100`)
      : Promise.resolve(null),
  ]);
  const emails = emailsRead?.kind === 'ok' ? latestEmailByProposal(emailsRead.data.items) : new Map<string, OutboundEmailResponse>();
  const emailsUnknown = emailsRead !== null && emailsRead.kind !== 'ok';
  const clientName = clients.get(opportunity.clientId) ?? 'Cliente';
  const agentName = opportunity.salesAgentId ? (agents.get(opportunity.salesAgentId) ?? 'Agente di vendita') : null;
  const open = isOpportunityOpen(opportunity.stage);
  const stage = OPPORTUNITY_STAGE[opportunity.stage];
  const search = await searchParams;
  const outcome = outcomeMessage(search.esito);
  // Le versioni dalla più recente: è quella su cui si lavora.
  const proposals = [...opportunity.proposals].reverse();

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="Trattativa"
          title={opportunity.title}
          back={{ href: '/crm/trattative', label: 'Trattative' }}
          meta={
            <>
              <Pill tone={stage.tone}>{stage.label}</Pill>
              <Link href={`/clienti/${opportunity.clientId}`}>{clientName}</Link>
              <CrmTabs active="trattative" />
            </>
          }
          actions={open ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Dati" className="span-5">
          <DataList
            items={[
              { label: 'Cliente', value: <Link href={`/clienti/${opportunity.clientId}`}>{clientName}</Link> },
              { label: 'Valore stimato', value: formatOptionalAmount(opportunity.estimatedValue, opportunity.currency) },
              { label: 'Chiusura prevista', value: formatDate(opportunity.expectedCloseDate, 'long') },
              {
                label: 'Agente di vendita',
                value: opportunity.salesAgentId ? <Link href={`/fornitori/${opportunity.salesAgentId}`}>{agentName}</Link> : null,
              },
              { label: 'Dal lead', value: opportunity.leadId ? <Link href={`/crm/lead/${opportunity.leadId}`}>Apri il lead</Link> : null },
              { label: 'Aperta il', value: formatDay(opportunity.createdAt) },
              ...(opportunity.stage === 'lost' ? [{ label: 'Motivo della perdita', value: opportunity.lostReason }] : []),
            ]}
          />
          {open && (
            <div className="ui-close-actions">
              <p className="card-note">Chiudi la trattativa quando il cliente ha deciso. La chiusura non si annulla.</p>
              <div className="ui-button-row">
                <DialogButton label="Segna come vinta" variant="primary" title="Trattativa vinta" description="La trattativa si chiude come vinta: non riceve più offerte e non si modifica più.">
                  <ActionForm action={closeOpportunity.bind(null, opportunity.id)} spec="opportunityClose" label="Chiudi come vinta">
                    <input type="hidden" name="outcome" value="won" />
                    <FormActions>
                      <SubmitButton pendingLabel="Attendi…">Chiudi come vinta</SubmitButton>
                      <DialogCancel />
                    </FormActions>
                  </ActionForm>
                </DialogButton>
                <DialogButton label="Segna come persa" variant="ghost" title="Trattativa persa" description="La trattativa si chiude come persa, con il motivo: non si modifica più.">
                  <ActionForm action={closeOpportunity.bind(null, opportunity.id)} spec="opportunityClose" label="Chiudi come persa">
                    <input type="hidden" name="outcome" value="lost" />
                    <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} />
                    <FormActions>
                      <SubmitButton pendingLabel="Attendi…">Chiudi come persa</SubmitButton>
                      <DialogCancel />
                    </FormActions>
                  </ActionForm>
                </DialogButton>
              </div>
            </div>
          )}
        </Card>

        <Card
          title="Offerta"
          className="span-7"
          action={
            canAddProposal(opportunity.stage) ? (
              <ButtonLink href={newProposalHref(opportunity.id)} variant="primary">
                {proposals.length === 0 ? 'Prima offerta' : 'Nuova versione'}
              </ButtonLink>
            ) : undefined
          }
        >
          {proposals.length === 0 ? (
            <EmptyState icon={<NoteIcon size={26} />} title="Nessuna offerta">
              {open
                ? 'Crea la prima versione: nasce come bozza; da lì prepari l\'invio con il tuo consenso, o la segni come inviata se l\'hai mandata tu.'
                : 'La trattativa è chiusa senza offerte.'}
            </EmptyState>
          ) : (
            <ol className="ui-versions" aria-label="Versioni dell'offerta, dalla più recente">
              {proposals.map((proposal, index) => (
                <ProposalItem key={proposal.id} proposal={proposal} latest={index === 0} opportunity={opportunity} email={emails.get(proposal.id)} />
              ))}
            </ol>
          )}
          {emailsUnknown && <Notice tone="error">Stato degli invii non disponibile adesso: riprova più tardi.</Notice>}
          <p className="card-note">
            «Prepara l&apos;invio» fa partire una bozza dalla casella collegata, solo dopo il tuo consenso sul testo esatto; «Segna come inviata»
            registra invece un invio già fatto da te fuori dal sistema.{' '}
            {emails.size > 0 && <Link href={opportunityEmailsHref(opportunity.id)}>Email delle offerte di questa trattativa</Link>}
          </p>
        </Card>

        <Card title="Catena commerciale" className="span-12" id="catena">
          <CommercialChainSection opportunityId={opportunity.id} open={open} outcome={search.esito} />
        </Card>

        <Card title="Bozza d’offerta del CMO" className="span-12">
          <OfferDraftSection opportunityId={opportunity.id} open={open} />
        </Card>

        <Card title="Stima del CTO e margine" className="span-12" id="stima-cto">
          <OfferEstimateSection opportunityId={opportunity.id} open={open} />
        </Card>

        <Card title="Parere del CFO" className="span-12" id="parere-cfo">
          <OfferReviewSection opportunityId={opportunity.id} open={open} />
        </Card>

        <Card title="Valutazione del CEO" className="span-12" id="valutazione-ceo">
          <OfferAssessmentSection opportunityId={opportunity.id} open={open} />
        </Card>

        <Card title="Consuntivo" className="span-12" id="consuntivo">
          <OpportunityOutcomeSection opportunityId={opportunity.id} />
        </Card>
      </div>
    </WorkPage>
  );
}

function ProposalItem({
  proposal,
  latest,
  opportunity,
  email,
}: {
  proposal: ProposalResponse;
  latest: boolean;
  opportunity: OpportunityDetailResponse;
  email: OutboundEmailResponse | undefined;
}) {
  const status = PROPOSAL_STATUS[proposal.status];
  const moves = proposalMoves(proposal.status, opportunity.stage);
  const readiness = proposalSendReadiness(proposal, isOpportunityOpen(opportunity.stage));
  const situation = proposalSendSituation(proposal.status, email);
  const approvalId = proposal.approvalRequestId ?? email?.approvalId ?? null;
  const details = [
    proposal.validUntil ? `valida fino al ${formatDate(proposal.validUntil)}` : null,
    proposal.sentAt ? `inviata il ${formatDateTime(proposal.sentAt)}` : null,
    `creata il ${formatDay(proposal.createdAt)}`,
  ].filter(Boolean);
  return (
    <li id={`offerta-${proposal.id}`} className={latest ? 'ui-version ui-version-latest' : 'ui-version'}>
      <div className="ui-version-head">
        <span className="ui-version-number">v{proposal.version}</span>
        <span className="ui-version-amount">
          {proposal.grossAmount !== null
            ? `${formatAmount(proposal.grossAmount, proposal.currency)} IVA inclusa`
            : `${formatAmount(proposal.amount, proposal.currency)}${proposal.items.length > 0 ? ' senza IVA' : ''}`}
        </span>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <p className="ui-item-detail">{details.join(' · ')}</p>
      {proposal.documentRef && <p className="ui-item-detail ui-break">Documento: {proposal.documentRef}</p>}
      <ProposalContent proposal={proposal} />
      {situation && (
        <Notice tone={situation.tone}>
          {situation.text}{' '}
          {email && <Link href={`/posta/inviate/${encodeURIComponent(email.id)}`}>Apri l’email</Link>}
          {email && approvalId && ' · '}
          {approvalId && <Link href={`/approvazioni/${encodeURIComponent(approvalId)}`}>Apri la richiesta di consenso</Link>}
        </Notice>
      )}
      {readiness && !readiness.ok && <p className="ui-item-detail">{readiness.reason}</p>}
      {(moves.length > 0 || readiness?.ok) && (
        <div className="ui-button-row">
          {readiness?.ok && (
            <ButtonLink href={proposalSendHref(opportunity.id, proposal.id)} variant="primary" size="sm">
              Prepara l’invio
            </ButtonLink>
          )}
          {moves.map((move) => (
            <DialogButton key={move.status} label={move.label} variant="secondary" title={`Offerta v${proposal.version}: ${move.label.toLowerCase()}`} description={move.confirm}>
              <ActionForm action={setProposalStatus.bind(null, opportunity.id, proposal.id, move.status)} label={move.label}>
                <FormActions>
                  <SubmitButton pendingLabel="Attendi…">Conferma</SubmitButton>
                  <DialogCancel />
                </FormActions>
              </ActionForm>
            </DialogButton>
          ))}
        </div>
      )}
    </li>
  );
}
