import type { OpportunityDetailResponse, ProposalResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../../components/form';
import { NoteIcon } from '../../../../components/icons';
import { ButtonLink, Card, DataList, EmptyState, Notice, PageHeader, Pill } from '../../../../components/ui';
import { OfferDraftSection } from '../../../../components/offer-draft-section';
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
  const [clients, agents] = await Promise.all([
    clientNames([opportunity.clientId]),
    opportunity.salesAgentId ? supplierNames([opportunity.salesAgentId]) : Promise.resolve(new Map<string, string>()),
  ]);
  const clientName = clients.get(opportunity.clientId) ?? 'Cliente';
  const agentName = opportunity.salesAgentId ? (agents.get(opportunity.salesAgentId) ?? 'Agente di vendita') : null;
  const open = isOpportunityOpen(opportunity.stage);
  const stage = OPPORTUNITY_STAGE[opportunity.stage];
  const outcome = outcomeMessage((await searchParams).esito);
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
              {open ? 'Crea la prima versione: nasce come bozza e la segni come inviata quando l\'hai mandata.' : 'La trattativa è chiusa senza offerte.'}
            </EmptyState>
          ) : (
            <ol className="ui-versions" aria-label="Versioni dell'offerta, dalla più recente">
              {proposals.map((proposal, index) => (
                <ProposalItem key={proposal.id} proposal={proposal} latest={index === 0} opportunity={opportunity} />
              ))}
            </ol>
          )}
          <p className="card-note">Il sistema non invia nulla: &quot;inviata&quot; registra un invio già fatto da te.</p>
        </Card>

        <Card title="Bozza d’offerta del CMO" className="span-12">
          <OfferDraftSection opportunityId={opportunity.id} open={open} />
        </Card>
      </div>
    </WorkPage>
  );
}

function ProposalItem({ proposal, latest, opportunity }: { proposal: ProposalResponse; latest: boolean; opportunity: OpportunityDetailResponse }) {
  const status = PROPOSAL_STATUS[proposal.status];
  const moves = proposalMoves(proposal.status, opportunity.stage);
  const details = [
    proposal.validUntil ? `valida fino al ${formatDate(proposal.validUntil)}` : null,
    proposal.sentAt ? `inviata il ${formatDateTime(proposal.sentAt)}` : null,
    `creata il ${formatDay(proposal.createdAt)}`,
  ].filter(Boolean);
  return (
    <li className={latest ? 'ui-version ui-version-latest' : 'ui-version'}>
      <div className="ui-version-head">
        <span className="ui-version-number">v{proposal.version}</span>
        <span className="ui-version-amount">{formatAmount(proposal.amount, proposal.currency)}</span>
        <Pill tone={status.tone}>{status.label}</Pill>
      </div>
      <p className="ui-item-detail">{details.join(' · ')}</p>
      {proposal.documentRef && <p className="ui-item-detail ui-break">Documento: {proposal.documentRef}</p>}
      <ProposalContent proposal={proposal} />
      {moves.length > 0 && (
        <div className="ui-button-row">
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
