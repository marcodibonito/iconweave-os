// Schede della Home con dati veri dell'API: calendario con le scadenze, scadenze, posta, approvazioni, clienti, CRM, fatture e provvigioni. Senza dati, stato vuoto con l'azione per iniziare;
// API non raggiungibile, il messaggio dentro la scheda (il resto della Home resta visibile).
import {
  type ApprovalResponse,
  type ApprovalSummaryResponse,
  type CalendarConnectionResponse,
  type ClientResponse,
  type CommissionAgreementResponse,
  type CommissionResponse,
  type CommissionReviewResponse,
  type CommissionSummaryResponse,
  type DeadlineResponse,
  type FicConnectionResponse,
  type InvoiceResponse,
  type LeadResponse,
  type LedgerEntryResponse,
  type LedgerSummaryResponse,
  type ListResponse,
  type MailCandidateResponse,
  type MailConnectionResponse,
  MAX_LIMIT,
  type OpportunityResponse,
  type TaxPaymentResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { DeadlineItem, DeadlineList } from '../components/deadlines';
import { ClientsIcon, DeadlineIcon, EuroIcon, FunnelIcon, MailIcon, ShieldIcon, StampIcon } from '../components/icons';
import { OverduePill } from '../components/reconciliation';
import { MissingPill, PaymentStatusPill } from '../components/invoices';
import { MiniCalendar } from '../components/mini-calendar';
import { ButtonLink, Card, EmptyState, IconTile, ItemRow, List, Pill, StatTiles } from '../components/ui';
import { deadlineDayMarks } from '../lib/accounting-labels';
import { deadlineSummary } from '../lib/accounting-lookups';
import { apiGet } from '../lib/api-data';
import { isoDate, shiftMonth, zonedParts } from '../lib/calendar';
import { dayHref } from '../lib/deadline-params';
import { CLIENT_KIND, LEAD_STATUS, leadTitle, OPPORTUNITY_STAGE } from '../lib/crm-labels';
import { countLabel, formatAmount, formatDate, formatDateTime, formatOptionalAmount } from '../lib/format';
import { connectionHeadline, counterpartyOf, DOCUMENT_TYPE, IMPORT_STATUS } from '../lib/invoice-labels';
import { clientNames } from '../lib/lookups';
import { residualText } from '../lib/commission-labels';
import { MAIL_PURPOSE, mailReadHeadline } from '../lib/mail-labels';
import { attentionTotal } from '../lib/calendar-labels';
import { operationLabel } from '../lib/governance-labels';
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

/**
 * Posta in sola lettura: candidati lead in attesa della decisione del proprietario e bozze di F24 da confermare, con
 * lo stato delle due letture. Oggetto e mittente sono testo di messaggi esterni: si mostrano come testo semplice.
 */
export async function MailCard({ className }: { className: string }) {
  const [pending, drafts, connection] = await Promise.all([
    apiGet<ListResponse<MailCandidateResponse>>('/mail/candidates?status=pending&limit=3'),
    apiGet<ListResponse<TaxPaymentResponse>>('/tax-payments?status=draft&limit=1'),
    apiGet<MailConnectionResponse>('/mail/connection'),
  ]);
  const title = 'Posta';
  const action = <ButtonLink href="/posta" size="sm">Apri la posta</ButtonLink>;
  if (pending.kind !== 'ok' || drafts.kind !== 'ok') {
    return (
      <Card title={title} className={className}>
        <Unreachable />
      </Card>
    );
  }
  const reads = connection.kind === 'ok' ? connection.data.reads : [];
  const neverRead = connection.kind === 'ok' && reads.every((read) => read.lastRun === null);
  const readStatus =
    connection.kind === 'ok' ? (
      <List label="Letture della posta">
        {reads.map((read) => {
          const headline = mailReadHeadline(read, connection.data.configured, connection.data.resource);
          return (
            <ItemRow
              key={read.purpose}
              title={MAIL_PURPOSE[read.purpose].label}
              detail={read.lastRun ? `Ultima lettura: ${formatDateTime(read.lastRun.requestedAt)}` : 'Mai eseguita'}
              trailing={<Pill tone={headline.tone}>{headline.label}</Pill>}
            />
          );
        })}
      </List>
    ) : null;
  if (pending.data.total === 0 && drafts.data.total === 0 && neverRead) {
    return (
      <Card title={title} className={className}>
        <EmptyState icon={<MailIcon size={26} />} title="La posta non è ancora stata letta">
          Una lettura in sola lettura trova i candidati lead nella posta in arrivo e gli F24 del commercialista, come bozze da confermare.
        </EmptyState>
        {readStatus}
        <div className="ui-empty-actions">
          <ButtonLink href="/posta/letture" variant="primary">
            Vai alle letture
          </ButtonLink>
        </div>
      </Card>
    );
  }
  return (
    <Card title={title} className={className} action={action}>
      <dl className="ui-stats">
        <div>
          <dt>Candidati in attesa</dt>
          <dd>
            <Link href="/posta">{pending.data.total}</Link>
          </dd>
        </div>
        <div>
          <dt>Bozze di F24 da confermare</dt>
          <dd>
            <Link href="/f24?stato=draft">{drafts.data.total}</Link>
          </dd>
        </div>
      </dl>
      {pending.data.items.length > 0 && (
        <List label="Candidati in attesa">
          {pending.data.items.map((candidate) => (
            <ItemRow
              key={candidate.id}
              title={candidate.subject?.trim() ? candidate.subject : '(senza oggetto)'}
              detail={
                <>
                  <span className="mail-text">{candidate.senderName ?? candidate.senderAddress}</span> · {formatDateTime(candidate.receivedAt)} ·{' '}
                  <Link href={`/posta/${encodeURIComponent(candidate.id)}`}>Decidi</Link>
                </>
              }
            />
          ))}
        </List>
      )}
      {readStatus}
    </Card>
  );
}

/**
 * Consensi sulle azioni L2: richieste in attesa della decisione e consensi dati non ancora usati, dal riepilogo
 * dell'API. Oggi nessuna funzione produce richieste: la scheda vuota lo dice.
 */
export async function ApprovalsCard({ className }: { className: string }) {
  const [summary, pending] = await Promise.all([
    apiGet<ApprovalSummaryResponse>('/approvals/summary'),
    apiGet<ListResponse<ApprovalResponse>>('/approvals?status=PENDING&limit=3'),
  ]);
  const title = 'Approvazioni';
  if (summary.kind !== 'ok' || pending.kind !== 'ok') {
    return (
      <Card title={title} className={className}>
        <Unreachable />
      </Card>
    );
  }
  const total = Object.values(summary.data.byStatus).reduce((sum, n) => sum + n, 0);
  if (total === 0) {
    return (
      <Card title={title} className={className}>
        <EmptyState icon={<StampIcon size={26} />} title="Nessuna richiesta di consenso">
          Oggi nessuna funzione del sistema produce azioni L2, quindi non c&apos;è nulla da approvare. Le richieste compariranno qui.
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card title={title} className={className} action={<ButtonLink href="/approvazioni" size="sm">Apri le approvazioni</ButtonLink>}>
      <dl className="ui-stats">
        <div>
          <dt>In attesa della tua decisione</dt>
          <dd>
            <Link href="/approvazioni">{summary.data.pending}</Link>
          </dd>
        </div>
        <div>
          <dt>Consensi dati, non ancora usati</dt>
          <dd>
            <Link href="/approvazioni?stato=APPROVED">{summary.data.approvedUsable}</Link>
          </dd>
        </div>
      </dl>
      {pending.data.items.length > 0 && (
        <List label="Richieste in attesa">
          {pending.data.items.map((approval) => (
            <ItemRow
              key={approval.id}
              title={operationLabel(approval.operationType)}
              detail={
                <>
                  Agente {approval.agentKey} · {formatDateTime(approval.requestedAt)} ·{' '}
                  <Link href={`/approvazioni/${encodeURIComponent(approval.id)}`}>Decidi</Link>
                </>
              }
            />
          ))}
        </List>
      )}
    </Card>
  );
}

/**
 * Azioni con esito incerto nel registro (conteggi dall'API): quante, quante da oltre 24 ore, quante si possono già
 * chiudere a mano. Ognuna porta alla sua scheda, dove si chiede la verifica o si chiude con la prova.
 */
export async function UncertainActionsCard({ className }: { className: string }) {
  const [summary, unknown] = await Promise.all([
    apiGet<LedgerSummaryResponse>('/ledger/summary'),
    apiGet<ListResponse<LedgerEntryResponse>>(`/ledger?status=UNKNOWN&limit=${SHOWN}`),
  ]);
  const title = 'Azioni da chiarire';
  if (summary.kind !== 'ok' || unknown.kind !== 'ok') {
    return (
      <Card title={title} className={className}>
        <Unreachable />
      </Card>
    );
  }
  if (summary.data.uncertain === 0) {
    return (
      <Card title={title} className={className}>
        <EmptyState icon={<ShieldIcon size={26} />} title="Nessuna azione con esito incerto">
          Ogni azione verso i servizi esterni ha un esito noto. Se una chiamata resta senza risposta, compare qui e nel registro.
        </EmptyState>
      </Card>
    );
  }
  return (
    <Card
      title={title}
      className={summary.data.overdue > 0 ? `${className} gov-attention` : className}
      action={<ButtonLink href="/impostazioni/registro" size="sm">Apri il registro</ButtonLink>}
    >
      <dl className="ui-stats">
        <div>
          <dt>Con esito incerto</dt>
          <dd>
            <Link href="/impostazioni/registro">{summary.data.uncertain}</Link>
          </dd>
        </div>
        <div>
          <dt>Da oltre 24 ore</dt>
          <dd>
            <Link href="/impostazioni/registro">{summary.data.overdue}</Link>
          </dd>
        </div>
      </dl>
      <p className="card-note">
        {summary.data.manualCloseAllowed === 0
          ? 'Nessuna è ancora da chiudere a mano: prima serve la verifica presso il fornitore.'
          : `${countLabel(summary.data.manualCloseAllowed, 'si può', 'si possono')} già chiudere a mano con la prova.`}
      </p>
      {unknown.data.items.length > 0 && (
        <List label="Azioni con esito incerto">
          {unknown.data.items.map((entry) => (
            <ItemRow
              key={entry.id}
              title={operationLabel(entry.operationType)}
              detail={
                <>
                  Agente {entry.agentKey} · {formatDateTime(entry.reconciliation.uncertainSince ?? entry.updatedAt)} ·{' '}
                  <Link href={`/impostazioni/registro/${encodeURIComponent(entry.id)}`}>Chiarisci</Link>
                </>
              }
              {...(entry.reconciliation.overdue ? { trailing: <OverduePill reconciliation={entry.reconciliation} /> } : {})}
            />
          ))}
        </List>
      )}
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
 * giorno. Si leggono le aperte dal mese precedente a due mesi avanti (al massimo 100: l'API non ne dà di più). In più,
 * dal collegamento al calendario dedicato, il numero di eventi che chiedono attenzione (solo se ce ne sono).
 */
export async function CalendarCard({ className }: { className: string }) {
  const today = zonedParts(new Date());
  const from = shiftMonth(today.year, today.month, -1);
  const to = shiftMonth(today.year, today.month, 3);
  const fromIso = isoDate({ ...from, day: 1 });
  const toIso = new Date(Date.UTC(to.year, to.month - 1, 0)).toISOString().slice(0, 10);
  const [result, connection] = await Promise.all([
    apiGet<ListResponse<DeadlineResponse>>(`/deadlines?view=open&from=${fromIso}&to=${toIso}&limit=${MAX_LIMIT}`),
    apiGet<CalendarConnectionResponse>('/calendar/connection'),
  ]);
  const marks = result.kind === 'ok' ? deadlineDayMarks(result.data.items, dayHref) : [];
  const attention = connection.kind === 'ok' ? attentionTotal(connection.data.summary) : 0;
  return (
    <Card title="Calendario" className={className} action={<ButtonLink href="/calendario" size="sm">Apri il calendario</ButtonLink>}>
      {attention > 0 && (
        <p className="home-cal-attention">
          <Link href="/calendario">
            <Pill tone="danger">{countLabel(attention, 'evento da guardare', 'eventi da guardare')}</Pill>
          </Link>{' '}
          <span className="card-note">Esiti incerti, modifiche fatte a mano in Google o errori sul calendario dedicato.</span>
        </p>
      )}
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
        <p className="card-note">Nessuna scadenza aperta in questi mesi.</p>
      )}
      {result.kind === 'ok' && result.data.total > result.data.items.length && (
        <p className="card-note">Segnate le prime {result.data.items.length} scadenze del periodo.</p>
      )}
    </Card>
  );
}

/**
 * Fatture lette da Fatture in Cloud: quante fatture (non note di credito) restano da incassare o da pagare, secondo lo
 * stato calcolato dall'API, e gli ultimi documenti. Senza documenti importati, stato vuoto con lo stato del collegamento.
 */
export async function InvoicesCard({ className }: { className: string }) {
  const count = (query: string) => apiGet<ListResponse<InvoiceResponse>>(`/invoices?${query}&limit=1`);
  const [all, issuedUnpaid, issuedPartial, receivedUnpaid, receivedPartial, recent, connection] = await Promise.all([
    apiGet<ListResponse<InvoiceResponse>>('/invoices?limit=1'),
    count('direction=issued&documentType=invoice&paymentStatus=unpaid'),
    count('direction=issued&documentType=invoice&paymentStatus=partial'),
    count('direction=received&documentType=invoice&paymentStatus=unpaid'),
    count('direction=received&documentType=invoice&paymentStatus=partial'),
    apiGet<ListResponse<InvoiceResponse>>(`/invoices?limit=${SHOWN}`),
    apiGet<FicConnectionResponse>('/imports/fatture-in-cloud/connection'),
  ]);
  const title = 'Fatture e pagamenti';
  const action = <ButtonLink href="/fatture" size="sm">Apri le fatture</ButtonLink>;
  if (
    all.kind !== 'ok' ||
    issuedUnpaid.kind !== 'ok' ||
    issuedPartial.kind !== 'ok' ||
    receivedUnpaid.kind !== 'ok' ||
    receivedPartial.kind !== 'ok' ||
    recent.kind !== 'ok'
  ) {
    return (
      <Card title={title} className={className}>
        <Unreachable />
      </Card>
    );
  }
  const lastRun = connection.kind === 'ok' ? connection.data.lastRun : null;
  const lastImport = lastRun ? (
    <p className="card-note">
      Ultima importazione: {formatDateTime(lastRun.requestedAt)} · {IMPORT_STATUS[lastRun.status].label.toLowerCase()}.
    </p>
  ) : null;
  if (all.data.total === 0) {
    const headline = connection.kind === 'ok' ? connectionHeadline(connection.data) : null;
    return (
      <Card title={title} className={className} action={headline ? <Pill tone={headline.tone}>{headline.label}</Pill> : undefined}>
        <EmptyState icon={<EuroIcon size={26} />} title="Nessuna fattura importata">
          Fatture, rate e pagamenti si leggono da Fatture in Cloud, in sola lettura, con un&apos;importazione.
        </EmptyState>
        {lastImport}
        <div className="ui-empty-actions">
          <ButtonLink href="/fatture/importazioni" variant="primary">
            Vai alle importazioni
          </ButtonLink>
        </div>
      </Card>
    );
  }
  const toCollect = issuedUnpaid.data.total + issuedPartial.data.total;
  const toPay = receivedUnpaid.data.total + receivedPartial.data.total;
  return (
    <Card title={title} className={className} action={action}>
      <dl className="ui-stats">
        <div>
          <dt>Emesse da incassare</dt>
          <dd>
            <Link href="/fatture?tipo=invoice">{toCollect}</Link>
          </dd>
        </div>
        <div>
          <dt>Ricevute da pagare</dt>
          <dd>
            <Link href="/fatture?verso=received&tipo=invoice">{toPay}</Link>
          </dd>
        </div>
      </dl>
      <p className="card-note">
        Fatture non pagate o pagate in parte, note di credito escluse
        {issuedPartial.data.total + receivedPartial.data.total > 0
          ? ` (${countLabel(issuedPartial.data.total + receivedPartial.data.total, 'pagata in parte', 'pagate in parte')})`
          : ''}
        .
      </p>
      <List label="Ultimi documenti">
        {recent.data.items.map((invoice) => {
          const party = counterpartyOf(invoice);
          return (
            <ItemRow
              key={invoice.id}
              title={`${DOCUMENT_TYPE[invoice.documentType].label} ${invoice.number}`}
              detail={
                <Link href={`/fatture/${invoice.id}`}>
                  {formatDate(invoice.issueDate)}
                  {party ? ` · ${party.name}` : ''} · {formatAmount(invoice.totalAmount, invoice.currency)}
                </Link>
              }
              trailing={
                <span className="inv-tags">
                  <MissingPill since={invoice.missingSince} />
                  <PaymentStatusPill invoice={invoice} />
                </span>
              }
            />
          );
        })}
      </List>
      {lastImport}
    </Card>
  );
}

/**
 * Provvigioni degli agenti di vendita: liquidabile e residuo per agente (calcolati dall'API) e quanto c'è da esaminare.
 * Solo con dati veri: senza accordi attivi né righe di maturato la scheda non compare.
 */
export async function CommissionsCard({ className }: { className: string }) {
  const [summary, agreements, reviews, anomalies] = await Promise.all([
    apiGet<CommissionSummaryResponse>('/commissions/summary'),
    apiGet<ListResponse<CommissionAgreementResponse>>('/commission-agreements?status=active&limit=1'),
    apiGet<ListResponse<CommissionReviewResponse>>('/commission-reviews?status=open&limit=1'),
    apiGet<ListResponse<CommissionResponse>>('/commissions/anomalies?limit=1'),
  ]);
  const title = 'Provvigioni';
  if (summary.kind !== 'ok' || agreements.kind !== 'ok' || reviews.kind !== 'ok' || anomalies.kind !== 'ok') {
    return (
      <Card title={title} className={className}>
        <Unreachable />
      </Card>
    );
  }
  if (agreements.data.total === 0 && summary.data.items.length === 0) return null;
  const attention = reviews.data.total + anomalies.data.total;
  return (
    <Card title={title} className={className} action={<ButtonLink href="/provvigioni" size="sm">Apri le provvigioni</ButtonLink>}>
      <dl className="ui-stats">
        <div>
          <dt>Accordi attivi</dt>
          <dd>
            <Link href="/provvigioni/accordi?stato=active">{agreements.data.total}</Link>
          </dd>
        </div>
        <div>
          <dt>Da esaminare</dt>
          <dd>
            <Link href="/provvigioni/da-esaminare">{attention}</Link>
          </dd>
        </div>
      </dl>
      {summary.data.items.length === 0 ? (
        <p className="card-note">Nessuna riga di maturato finora.</p>
      ) : (
        <List label="Provvigioni per agente">
          {summary.data.items.slice(0, SHOWN).map((item) => {
            const residual = residualText(item.residual, item.currency);
            return (
              <ItemRow
                key={`${item.supplierId}|${item.currency}`}
                title={item.supplierName}
                detail={
                  <Link href={`/provvigioni?agente=${encodeURIComponent(item.supplierId)}`}>
                    Liquidabile {formatAmount(item.payable, item.currency)} · residuo {residual.text}
                  </Link>
                }
                trailing={item.anomalies > 0 ? <Pill tone="orange">{countLabel(item.anomalies, 'anomalia', 'anomalie')}</Pill> : undefined}
              />
            );
          })}
        </List>
      )}
      <p className="card-note">Il sistema registra i pagamenti che fai tu: non paga nessuno.</p>
    </Card>
  );
}
