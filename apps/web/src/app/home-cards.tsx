// Schede della Home con dati veri dell'API: calendario con le scadenze, scadenze, clienti e CRM. Senza dati, stato vuoto con l'azione per iniziare;
// API non raggiungibile, il messaggio dentro la scheda (il resto della Home resta visibile).
import {
  type ClientResponse,
  type DeadlineResponse,
  type LeadResponse,
  type ListResponse,
  MAX_LIMIT,
  type OpportunityResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { DeadlineItem, DeadlineList } from '../components/deadlines';
import { ClientsIcon, DeadlineIcon, FunnelIcon } from '../components/icons';
import { MiniCalendar } from '../components/mini-calendar';
import { ButtonLink, Card, EmptyState, IconTile, ItemRow, List, Pill, StatTiles } from '../components/ui';
import { deadlineDayMarks } from '../lib/accounting-labels';
import { deadlineSummary } from '../lib/accounting-lookups';
import { apiGet } from '../lib/api-data';
import { isoDate, shiftMonth, zonedParts } from '../lib/calendar';
import { dayHref } from '../lib/deadline-params';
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

/** Scadenze: conteggi dell'API e le prossime aperte (le scadute per prime, perché l'API ordina per data). */
export async function DeadlinesCard({ className }: { className: string }) {
  const [summary, next] = await Promise.all([
    deadlineSummary(),
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&limit=${SHOWN}`),
  ]);
  const action = <ButtonLink href="/scadenze" size="sm">Apri lo scadenzario</ButtonLink>;
  if (summary.kind !== 'ok' || next.kind !== 'ok') {
    return (
      <Card title="Scadenze" className={className}>
        <Unreachable />
      </Card>
    );
  }
  const { counts, today } = summary.data;
  const open = counts.overdue + counts.due_soon + counts.open;
  if (open === 0) {
    return (
      <Card title="Scadenze" className={className} action={action}>
        <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza aperta">
          Le scadenze nascono da contratti, abbonamenti e F24, oppure le inserisci a mano nello scadenzario.
        </EmptyState>
        <div className="ui-empty-actions">
          <ButtonLink href="/scadenze" variant="primary">
            Vai allo scadenzario
          </ButtonLink>
        </div>
      </Card>
    );
  }
  return (
    <Card title="Scadenze" className={className} action={action}>
      <StatTiles
        label="Conteggi dello scadenzario"
        items={[
          { label: 'Scadute', value: counts.overdue, href: '/scadenze?vista=overdue', tone: 'danger' },
          { label: 'In scadenza', value: counts.due_soon, href: '/scadenze?vista=due_soon', tone: 'orange' },
          { label: 'Aperte', value: open, href: '/scadenze', tone: 'neutral' },
        ]}
      />
      <DeadlineList label="Prossime scadenze">
        {next.data.items.map((deadline) => (
          <DeadlineItem key={deadline.id} deadline={deadline} today={today} />
        ))}
      </DeadlineList>
      {next.data.total > next.data.items.length && (
        <p className="card-note">
          Le prime {next.data.items.length} di {countLabel(next.data.total, 'scadenza aperta', 'scadenze aperte')}, dalla più vecchia.
        </p>
      )}
    </Card>
  );
}

/**
 * Calendario del mese con i giorni che hanno almeno una scadenza aperta, cliccabili verso lo scadenzario di quel
 * giorno. Si leggono le aperte dal mese precedente a due mesi avanti (al massimo 100: l'API non ne dà di più).
 */
export async function CalendarCard({ className }: { className: string }) {
  const today = zonedParts(new Date());
  const from = shiftMonth(today.year, today.month, -1);
  const to = shiftMonth(today.year, today.month, 3);
  const fromIso = isoDate({ ...from, day: 1 });
  const toIso = new Date(Date.UTC(to.year, to.month - 1, 0)).toISOString().slice(0, 10);
  const result = await apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&from=${fromIso}&to=${toIso}&limit=${MAX_LIMIT}`);
  const marks = result.kind === 'ok' ? deadlineDayMarks(result.data.items, dayHref) : [];
  return (
    <Card title="Calendario" className={className}>
      <MiniCalendar marks={marks} />
      {result.kind !== 'ok' ? (
        <p className="card-note">Scadenze non disponibili: servizio non raggiungibile.</p>
      ) : marks.length > 0 ? (
        <p className="cal-legend">
          <span><i className="cal-legend-overdue" /> Scaduta</span>
          <span><i className="cal-legend-due" /> In scadenza</span>
          <span><i /> Aperta</span>
        </p>
      ) : (
        <p className="card-note">Nessuna scadenza aperta in questi mesi. Gli eventi del calendario si collegheranno più avanti.</p>
      )}
      {result.kind === 'ok' && result.data.total > result.data.items.length && (
        <p className="card-note">Segnate le prime {result.data.items.length} scadenze del periodo.</p>
      )}
    </Card>
  );
}
