import { AUDIT_KINDS, type AuditEventResponse, DECISION_OUTCOMES, type ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { FilterForm, type FilterField, LevelPill, OperationName, OutcomePill, RuleText } from '../../../components/governance';
import { NoteIcon } from '../../../components/icons';
import { ButtonLink, Card, type Column, DataTable, EmptyState, Notice, Pagination } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { agentTaskHref } from '../../../lib/agent-task-labels';
import { delegationAgentName } from '../../../lib/delegation-labels';
import { countLabel, formatDateTime } from '../../../lib/format';
import { getAgents } from '../../../lib/governance-data';
import { auditApiQuery, hasFilters, readAuditParams } from '../../../lib/governance-params';
import { ACTION_RESULT_STATUS, ACTOR_KIND, AUDIT_KIND, centsText, DENY_RULE_CODES, NON_DENY_RULE_CODES, OPERATIONS, OUTCOME, policyChangeText, preconditionText } from '../../../lib/governance-labels';
import { clearedHref, keepFields, listHref, listPagination, type ListParams, type SearchParams } from '../../../lib/list-params';
import { APPROVAL_STATUS, auditApprovalId } from '../../../lib/approval-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Audit · Iconweave OS' };

const BASE = '/impostazioni/audit';

export default async function AuditPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readAuditParams(await searchParams);
  const [result, agents] = await Promise.all([apiGet<ListResponse<AuditEventResponse>>(`/audit-events${auditApiQuery(params)}`), getAgents()]);
  if (result.kind === 'unreachable' || result.kind === 'not-found' || agents.kind === 'unreachable') {
    return <ServiceUnavailable retryHref={BASE} />;
  }
  const filtered = hasFilters(params);
  const agentKeys = agents.kind === 'ok' ? agents.data.items.map((agent) => agent.key) : [];
  const fields: FilterField[] = [
    { name: 'tipo', label: 'Evento', allLabel: 'Tutti gli eventi', value: params.filters.tipo ?? '', options: AUDIT_KINDS.map((kind) => ({ value: kind, label: AUDIT_KIND[kind] })) },
    { name: 'esito', label: 'Esito', allLabel: 'Tutti gli esiti', value: params.filters.esito ?? '', options: DECISION_OUTCOMES.map((outcome) => ({ value: outcome, label: OUTCOME[outcome].label })) },
    {
      name: 'regola',
      label: 'Regola',
      allLabel: 'Tutte le regole',
      value: params.filters.regola ?? '',
      options: [...DENY_RULE_CODES, ...NON_DENY_RULE_CODES].map((code) => ({ value: code, label: code })),
    },
    {
      name: 'agente',
      label: 'Agente',
      allLabel: 'Tutti gli agenti',
      value: params.filters.agente ?? '',
      options: [...new Set([...agentKeys, ...(params.filters.agente ? [params.filters.agente] : [])])].map((key) => ({ value: key, label: key })),
    },
    { name: 'operazione', label: 'Operazione', allLabel: 'Tutte le operazioni', value: params.filters.operazione ?? '', options: OPERATIONS.map((o) => ({ value: o.type, label: o.label })) },
  ];

  return (
    <SettingsFrame
      tab="audit"
      title="Audit"
      meta={result.kind === 'ok' ? <span>{countLabel(result.data.total, 'evento', 'eventi')}{filtered ? ' con i filtri scelti' : ''}</span> : undefined}
    >
      <Notice tone="info">
        Sola lettura e sola aggiunta: decisioni del Governor, esiti delle azioni, modifiche della policy (anche quelle rifiutate),
        arresti di emergenza ed eventi dei consensi (con il rimando alla richiesta), dal più recente. Per ogni rifiuto c&apos;è la
        regola in parole e il suo codice.
      </Notice>
      <Card>
        <div className="ui-toolbar">
          <FilterForm
            action={BASE}
            fields={fields}
            resetHref={clearedHref(BASE, params)}
            active={filtered}
            label="Filtri dell'audit"
            keep={keepFields(params, { azione: params.filters.azione })}
          />
          {params.filters.azione && (
            <p className="ui-page-meta">
              <span>
                Solo gli eventi dell&apos;azione <Link href={`/impostazioni/registro/${params.filters.azione}`}>{params.filters.azione}</Link>
              </span>
              <ButtonLink href={listHref(BASE, params, { filters: { azione: undefined } })} size="sm" variant="ghost">
                Togli il filtro per azione
              </ButtonLink>
            </p>
          )}
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<NoteIcon size={26} />} title={filtered ? 'Nessun evento con questi filtri' : 'Nessun evento'}>
            {filtered ? 'Prova a togliere qualche filtro.' : 'Gli eventi compaiono qui man mano che il sistema e tu agite.'}
          </EmptyState>
        ) : (
          <AuditTable data={result.data} params={params} />
        )}
      </Card>
    </SettingsFrame>
  );
}

/** Dettagli registrati che servono a capire l'evento, in parole (il resto resta nel database). */
function eventDetails(event: AuditEventResponse) {
  const details = event.details;
  const parts: string[] = [];
  if (event.policyVersion !== null) parts.push(`Policy v${event.policyVersion}`);
  if (Array.isArray(details.changes)) {
    const changes = details.changes.filter((change): change is string => typeof change === 'string');
    if (changes.length > 0) parts.push(changes.map(policyChangeText).join('; '));
  }
  if (typeof details.uncertainActions === 'number') parts.push(countLabel(details.uncertainActions, 'azione incerta', 'azioni incerte'));
  if (typeof details.status === 'string') {
    const approvalStatus = event.kind.startsWith('approval_') && Object.hasOwn(APPROVAL_STATUS, details.status)
      ? APPROVAL_STATUS[details.status as keyof typeof APPROVAL_STATUS].label
      : null;
    const resultStatus = event.kind === 'action_result' && Object.hasOwn(ACTION_RESULT_STATUS, details.status) ? ACTION_RESULT_STATUS[details.status] : null;
    parts.push(approvalStatus ? `Consenso: ${approvalStatus.toLowerCase()}` : resultStatus ? resultStatus : `Stato ${details.status}`);
  }
  // Controllo del dominio non soddisfatto prima della prenotazione (per esempio il destinatario di una email).
  if (event.kind === 'action_result' && details.status === 'PRECONDITION_FAILED' && typeof details.code === 'string') {
    parts.push(`${details.code}: ${preconditionText(details.code)}`);
  }
  if (event.kind === 'approval_approved' && typeof details.expiresAt === 'string') parts.push(`Valido fino al ${formatDateTime(details.expiresAt)}`);
  if (event.kind === 'delegation_evaluated') {
    if (typeof details.targetAgentKey === 'string') parts.push(`Compito per ${delegationAgentName(details.targetAgentKey)}`);
    if (event.outcome === 'ALLOW' && typeof details.committedCents === 'number') parts.push(`${centsText(details.committedCents)} impegnati`);
  }
  return parts.join(' · ');
}

/** Richiesta di consenso collegata all'evento (eventi del consenso, decisioni ed esiti di un'azione L2). */
const approvalOf = (event: AuditEventResponse): string | null => auditApprovalId(event);

/** Compito degli eventi delle deleghe (uso valutato, presa in carico). */
const taskOf = (event: AuditEventResponse): string | null =>
  (event.kind === 'delegation_evaluated' || event.kind === 'agent_task_taken_over') && typeof event.details.agentTaskId === 'string' ? event.details.agentTaskId : null;

const COLUMNS: ReadonlyArray<Column<AuditEventResponse>> = [
  {
    header: 'Quando',
    primary: true,
    cell: (event) => (
      <span className="gov-when">
        <span>{formatDateTime(event.createdAt)}</span>
        <span className="gov-when-kind">{AUDIT_KIND[event.kind] ?? event.kind}</span>
      </span>
    ),
  },
  { header: 'Esito', cell: (event) => (event.outcome ? <OutcomePill outcome={event.outcome} /> : '—') },
  {
    header: 'Chi',
    cell: (event) => (event.agentKey ? `${ACTOR_KIND[event.actorKind] ?? event.actorKind} ${event.agentKey}` : (ACTOR_KIND[event.actorKind] ?? event.actorKind)),
  },
  { header: 'Operazione', cell: (event) => <OperationName type={event.operationType} /> },
  { header: 'Livello', cell: (event) => (event.riskLevel ? <LevelPill level={event.riskLevel} /> : '—') },
  { header: 'Regola', cell: (event) => <RuleText code={event.ruleCode} /> },
  {
    header: 'Motivo e dettagli',
    cell: (event) => (
      <span className="gov-reason">
        {event.reason && <span>{event.reason}</span>}
        {eventDetails(event) && <span className="gov-reason-detail">{eventDetails(event)}</span>}
        {event.ledgerId && <Link href={`/impostazioni/registro/${event.ledgerId}`}>Azione nel registro</Link>}
        {approvalOf(event) && <Link href={`/approvazioni/${approvalOf(event)}`}>Richiesta di consenso</Link>}
        {taskOf(event) && <Link href={agentTaskHref(taskOf(event) as string)}>Compito</Link>}
        {!event.reason && !eventDetails(event) && !event.ledgerId && !approvalOf(event) && !taskOf(event) && '—'}
      </span>
    ),
  },
];

function AuditTable({ data, params }: { data: ListResponse<AuditEventResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable rows={data.items} columns={COLUMNS} rowKey={(event) => event.id} caption="Eventi dell'audit, dal più recente" />
      <Pagination {...summary} />
    </>
  );
}
