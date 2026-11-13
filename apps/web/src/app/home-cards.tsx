// Schede della Home con dati veri dell'API: clienti e CRM. Senza dati, stato vuoto con l'azione per iniziare;
// API non raggiungibile, il messaggio dentro la scheda (il resto della Home resta visibile).
import type { ClientResponse, LeadResponse, ListResponse, OpportunityResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { ClientsIcon, FunnelIcon } from '../components/icons';
import { ButtonLink, Card, EmptyState, IconTile, ItemRow, List, Pill } from '../components/ui';
import { apiGet } from '../lib/api-data';
import { CLIENT_KIND, LEAD_STATUS, leadTitle, OPPORTUNITY_STAGE } from '../lib/crm-labels';
import { countLabel, formatDateTime, formatOptionalAmount } from '../lib/format';
import { clientNames } from '../lib/lookups';
import { UNREACHABLE_MESSAGE } from '../lib/unreachable';

const SHOWN = 5;

function Unreachable() {
  return (
    <p className="ui-error" role="alert">
      {UNREACHABLE_MESSAGE}
    </p>
  );
}

export async function ClientsCard({ className }: { className: string }) {
  const [active, prospect, total] = await Promise.all([
    apiGet<ListResponse<ClientResponse>>(`/clients?status=active&limit=${SHOWN}`),
    apiGet<ListResponse<ClientResponse>>('/clients?status=prospect&limit=1'),
    apiGet<ListResponse<ClientResponse>>('/clients?limit=1'),
  ]);
  const action = <ButtonLink href="/clienti" size="sm">Vedi tutti</ButtonLink>;
  if (active.kind !== 'ok' || prospect.kind !== 'ok' || total.kind !== 'ok') {
    return (
      <Card title="Clienti" className={className}>
        <Unreachable />
      </Card>
    );
  }
  if (total.data.total === 0) {
    return (
      <Card title="Clienti" className={className}>
        <EmptyState icon={<ClientsIcon size={26} />} title="Nessun cliente">
          Inserisci il primo cliente: referenti e trattative partono dalla sua scheda.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href="/clienti/nuovo" variant="primary">
            Inserisci il primo cliente
          </ButtonLink>
        </div>
      </Card>
    );
  }
  return (
    <Card title="Clienti" className={className} action={action}>
      <dl className="ui-stats">
        <div>
          <dt>Attivi</dt>
          <dd>{active.data.total}</dd>
        </div>
        <div>
          <dt>Potenziali</dt>
          <dd>{prospect.data.total}</dd>
        </div>
      </dl>
      {active.data.items.length > 0 ? (
        <List label="Clienti attivi">
          {active.data.items.map((client) => (
            <ItemRow
              key={client.id}
              icon={<IconTile tone="violet"><ClientsIcon size={20} /></IconTile>}
              title={client.name}
              detail={<Link href={`/clienti/${client.id}`}>{CLIENT_KIND[client.kind]}{client.city ? ` · ${client.city}` : ''}</Link>}
            />
          ))}
        </List>
      ) : (
        <p className="card-note">Nessun cliente attivo: {countLabel(prospect.data.total, 'potenziale', 'potenziali')} in archivio.</p>
      )}
      {active.data.total > active.data.items.length && <p className="card-note">Primi {active.data.items.length} attivi in ordine alfabetico.</p>}
    </Card>
  );
}

export async function CrmCard({ className }: { className: string }) {
  const [fresh, qualifying, open, proposal] = await Promise.all([
    apiGet<ListResponse<LeadResponse>>(`/leads?status=new&limit=${SHOWN}`),
    apiGet<ListResponse<LeadResponse>>('/leads?status=qualifying&limit=1'),
    apiGet<ListResponse<OpportunityResponse>>(`/opportunities?stage=open&limit=${SHOWN}`),
    apiGet<ListResponse<OpportunityResponse>>(`/opportunities?stage=proposal&limit=${SHOWN}`),
  ]);
  if (fresh.kind !== 'ok' || qualifying.kind !== 'ok' || open.kind !== 'ok' || proposal.kind !== 'ok') {
    return (
      <Card title="CRM" className={className}>
        <Unreachable />
      </Card>
    );
  }
  const toQualify = fresh.data.total + qualifying.data.total;
  const openCount = open.data.total + proposal.data.total;
  // L'API filtra una fase alla volta: le trattative aperte sono le due liste unite, dalla più recente.
  const recent = [...open.data.items, ...proposal.data.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, SHOWN);
  const names = await clientNames(recent.map((o) => o.clientId));

  if (toQualify === 0 && openCount === 0) {
    return (
      <Card title="CRM" className={className} action={<ButtonLink href="/crm" size="sm">Apri il CRM</ButtonLink>}>
        <EmptyState icon={<FunnelIcon size={26} />} title="Nessun lead da qualificare né trattative aperte">
          Inserisci un lead quando arriva un contatto commerciale.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href="/crm/lead/nuovo" variant="primary">
            Nuovo lead
          </ButtonLink>
        </div>
      </Card>
    );
  }
  return (
    <Card title="CRM" className={className} action={<ButtonLink href="/crm" size="sm">Apri il CRM</ButtonLink>}>
      <dl className="ui-stats">
        <div>
          <dt>Lead da qualificare</dt>
          <dd>
            <Link href="/crm">{toQualify}</Link>
          </dd>
        </div>
        <div>
          <dt>Trattative aperte</dt>
          <dd>
            <Link href="/crm/trattative?fase=open">{openCount}</Link>
          </dd>
        </div>
      </dl>
      <div className="ui-split">
        <section aria-labelledby="home-lead">
          <h3 id="home-lead" className="ui-step-title">Lead nuovi</h3>
          {fresh.data.items.length === 0 ? (
            <p className="card-note">Nessun lead nuovo{qualifying.data.total > 0 ? `; ${countLabel(qualifying.data.total, 'in qualifica', 'in qualifica')}` : ''}.</p>
          ) : (
            <List label="Lead nuovi">
              {fresh.data.items.map((lead) => (
                <ItemRow
                  key={lead.id}
                  title={leadTitle(lead)}
                  detail={<Link href={`/crm/lead/${lead.id}`}>{formatDateTime(lead.receivedAt)}</Link>}
                  trailing={<Pill tone={LEAD_STATUS[lead.status].tone}>{LEAD_STATUS[lead.status].label}</Pill>}
                />
              ))}
            </List>
          )}
        </section>
        <section aria-labelledby="home-trattative">
          <h3 id="home-trattative" className="ui-step-title">Trattative aperte</h3>
          {recent.length === 0 ? (
            <p className="card-note">Nessuna trattativa aperta.</p>
          ) : (
            <List label="Trattative aperte">
              {recent.map((o) => (
                <ItemRow
                  key={o.id}
                  title={o.title}
                  detail={
                    <Link href={`/crm/trattative/${o.id}`}>
                      {names.get(o.clientId) ?? 'Cliente'} · {formatOptionalAmount(o.estimatedValue, o.currency)}
                    </Link>
                  }
                  trailing={<Pill tone={OPPORTUNITY_STAGE[o.stage].tone}>{OPPORTUNITY_STAGE[o.stage].label}</Pill>}
                />
              ))}
            </List>
          )}
        </section>
      </div>
    </Card>
  );
}
