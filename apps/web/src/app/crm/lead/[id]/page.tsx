import type { LeadResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../../components/form';
import { ButtonLink, Card, DataList, Notice, PageHeader, Pill } from '../../../../components/ui';
import { LeadQualificationSection } from '../../../../components/lead-qualification-section';
import { CounterpartyEmails } from '../../../../components/outbound-emails';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { isLeadOpen, LEAD_SOURCE, LEAD_STATUS, leadMoves, leadTitle, outcomeMessage } from '../../../../lib/crm-labels';
import { formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { clientNames } from '../../../../lib/lookups';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { discardLead, setLeadStatus } from '../../actions';
import { CrmTabs } from '../../crm-tabs';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Lead · Iconweave OS' };

export default async function LeadPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/crm/lead/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<LeadResponse>(`/leads/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const lead = result.data;
  const open = isLeadOpen(lead.status);
  const title = leadTitle(lead);
  const outcome = outcomeMessage((await searchParams).esito);
  const clientName = lead.clientId ? ((await clientNames([lead.clientId])).get(lead.clientId) ?? 'Cliente') : null;

  return (
    <WorkPage
      section="crm"
      header={
        <PageHeader
          eyebrow="Lead"
          title={title}
          back={{ href: '/crm', label: 'Lead' }}
          meta={
            <>
              <Pill tone={LEAD_STATUS[lead.status].tone}>{LEAD_STATUS[lead.status].label}</Pill>
              <span>{LEAD_SOURCE[lead.source]}</span>
              <CrmTabs active="lead" />
            </>
          }
          actions={open ? <ButtonLink href={`${href}/modifica`}>Modifica</ButtonLink> : undefined}
        />
      }
    >
      {outcome && <Notice>{outcome}</Notice>}
      <div className="grid">
        <Card title="Dati" className="span-7">
          <DataList
            items={[
              { label: 'Contatto', value: lead.contactName },
              { label: 'Azienda', value: lead.companyName },
              { label: 'Email', value: lead.email && <a href={`mailto:${lead.email}`}>{lead.email}</a> },
              { label: 'Telefono', value: lead.phone && <a href={`tel:${lead.phone}`}>{lead.phone}</a> },
              { label: 'Ricevuto', value: formatDateTime(lead.receivedAt) },
              { label: 'Riferimento', value: lead.sourceRef },
              { label: 'Base giuridica', value: lead.legalBasis },
            ]}
          />
          {lead.message && (
            <div className="ui-quote">
              <p className="ui-quote-label">Messaggio</p>
              <p>{lead.message}</p>
            </div>
          )}
        </Card>

        <Card title={open ? 'Prossimo passo' : 'Esito'} className="span-5">
          {open ? (
            <div className="ui-steps">
              <section aria-labelledby="qualifica">
                <h3 id="qualifica" className="ui-step-title">Qualifica</h3>
                <p className="card-note">Segna a che punto sei con questo contatto.</p>
                <div className="ui-button-row">
                  {leadMoves(lead.status).map((move) => (
                    <ActionForm key={move.status} action={setLeadStatus.bind(null, lead.id)} label={move.label} className="ui-inline-form">
                      <input type="hidden" name="status" value={move.status} />
                      <SubmitButton variant="secondary" size="sm" pendingLabel="Attendi…">
                        {move.label}
                      </SubmitButton>
                    </ActionForm>
                  ))}
                </div>
              </section>
              <section aria-labelledby="conversione">
                <h3 id="conversione" className="ui-step-title">Conversione</h3>
                <p className="card-note">Diventa un cliente, nuovo o già in archivio, con una trattativa se vuoi.</p>
                <div className="ui-button-row">
                  <ButtonLink href={`${href}/converti`} variant="primary" size="sm">
                    Converti in cliente
                  </ButtonLink>
                </div>
              </section>
              <section aria-labelledby="scarto">
                <h3 id="scarto" className="ui-step-title">Scarto</h3>
                <p className="card-note">Se il contatto non è interessante. Il lead resta in archivio con il motivo.</p>
                <div className="ui-button-row">
                  <DialogButton
                    label="Scarta il lead"
                    variant="ghost"
                    title="Scarta il lead"
                    description="Un lead scartato non si modifica né si converte più: l'operazione non si annulla."
                  >
                    <ActionForm action={discardLead.bind(null, lead.id)} spec="leadDiscard" label="Scarta il lead">
                      <TextAreaField name="reason" label="Motivo" required rows={3} maxLength={500} />
                      <FormActions>
                        <SubmitButton pendingLabel="Attendi…">Scarta definitivamente</SubmitButton>
                        <DialogCancel />
                      </FormActions>
                    </ActionForm>
                  </DialogButton>
                </div>
              </section>
            </div>
          ) : lead.status === 'discarded' ? (
            <DataList items={[{ label: 'Scartato per', value: lead.discardedReason }]} />
          ) : (
            <DataList
              items={[
                {
                  label: 'Cliente',
                  value: lead.clientId ? <Link href={`/clienti/${lead.clientId}`}>{clientName}</Link> : null,
                },
              ]}
            />
          )}
        </Card>

        <Card title="Qualificazione del CMO" className="span-12">
          <LeadQualificationSection leadId={lead.id} />
        </Card>

        <Card title="Email" className="span-12">
          <CounterpartyEmails kind="lead" id={lead.id} />
        </Card>
      </div>
    </WorkPage>
  );
}
