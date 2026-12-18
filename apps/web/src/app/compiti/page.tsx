import {
  AGENT_TASK_AGENT_KEYS,
  AGENT_TASK_ORIGINS,
  AGENT_TASK_STATUSES,
  type AgentReportPreflightResponse,
  type AgentTaskDetailResponse,
  type AgentTaskListResponse,
  type PolicyResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { AgentTaskTable } from '../../components/agent-tasks';
import { LiveTopics } from '../../components/live-updates';
import { ProposedTasksGroup, TaskPlanningRequestCard } from '../../components/proposed-tasks';
import { PlusIcon, TaskIcon } from '../../components/icons';
import { ButtonLink, Card, EmptyState, FilterLinks, Notice, PageHeader, Pagination } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { AGENT_TASK_AGENT, AGENT_TASK_BASE, AGENT_TASK_FILTERS, AGENT_TASK_ORIGIN, AGENT_TASK_STATUS, AUTONOMY_NOTE, HEARTBEAT_HREF } from '../../lib/agent-task-labels';
import { CLOSURE_FILTER_PARAM } from '../../lib/agent-task-closure-labels';
import { QUESTIONS_FILTER_PARAM, QUESTIONS_OPEN_LABEL } from '../../lib/agent-task-conversation-labels';
import { OVERDUE_FILTER_PARAM, OVERDUE_LABEL } from '../../lib/agent-task-questions-labels';
import { apiGet } from '../../lib/api-data';
import { parentHref, parentParam, PARENT_PARAM, TOP_LEVEL_PARAM } from '../../lib/agent-subtask-labels';
import { DELEGATIONS_HREF } from '../../lib/delegation-labels';
import { apiListQuery, type FilterSpec, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { PLANNING_TASK } from '../../lib/task-planning-labels';
import { ServiceUnavailable } from '../service-unavailable';
import { acceptProposedTask, requestTaskPlanningFromTasks, transitionAgentTask } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Compiti · Iconweave OS' };

const BASE = AGENT_TASK_BASE;
/** Compiti proposti mostrati nel gruppo in cima (gli altri con il filtro «Proposto»). */
const PROPOSED_LIMIT = 25;

/**
 * Filtri dell'elenco: quelli comuni più i sotto-compiti di un padre (`?padre=<id>`, ammesso solo l'identificativo letto
 * con la forma giusta) e i soli compiti principali (`?principali=true`), con la regola comune degli elenchi.
 */
function taskListFilters(parentId: string | null): readonly FilterSpec[] {
  return [
    ...AGENT_TASK_FILTERS,
    { param: TOP_LEVEL_PARAM, apiParam: 'topLevel', values: ['true'] },
    ...(parentId ? [{ param: PARENT_PARAM, apiParam: 'parentTaskId', values: [parentId] }] : []),
  ];
}

export default async function AgentTasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const query = await searchParams;
  const filters = taskListFilters(parentParam(query[PARENT_PARAM]));
  const params = readListParams(query, filters);
  params.q = '';
  const parentId = params.filters[PARENT_PARAM] ?? null;
  const [result, proposed, preflight, policy, parentRead] = await Promise.all([
    apiGet<AgentTaskListResponse>(`/tasks${apiListQuery(params, filters)}`),
    apiGet<AgentTaskListResponse>(`/tasks?status=proposed&limit=${PROPOSED_LIMIT}&offset=0`),
    apiGet<AgentReportPreflightResponse>(`/agent-reports/preflight?taskKey=${encodeURIComponent(PLANNING_TASK)}`),
    apiGet<PolicyResponse>('/policy'),
    parentId ? apiGet<AgentTaskDetailResponse>(`/tasks/${encodeURIComponent(parentId)}`) : Promise.resolve(null),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const planning = preflight.kind === 'ok' ? preflight.data : null;
  const { stato, agente, origine, attesa, chiusura, domande, scaduti } = params.filters;
  const principali = params.filters[TOP_LEVEL_PARAM];
  const filtered = Boolean(stato || agente || origine || attesa || chiusura || domande || scaduti || principali || parentId);
  const parent = parentRead?.kind === 'ok' ? parentRead.data : null;

  return (
    <WorkPage
      section="compiti"
      header={
        <PageHeader
          eyebrow="Giornata"
          title="Compiti"
          actions={
            <ButtonLink href={`${BASE}/nuovo`} variant="primary">
              <PlusIcon size={18} /> Nuovo compito
            </ButtonLink>
          }
        />
      }
    >
      <LiveTopics topics={['tasks', 'reports', 'company']} />
      <ProposedTasksGroup
        tasks={proposed.kind === 'ok' ? proposed.data.items : []}
        total={proposed.kind === 'ok' ? proposed.data.total : 0}
        failed={proposed.kind !== 'ok'}
        accept={acceptProposedTask}
        reject={transitionAgentTask}
        limits={policy.kind === 'ok' ? policy.data.limits : null}
      />
      <TaskPlanningRequestCard preflight={planning} action={requestTaskPlanningFromTasks} />
      <Card>
        <p className="card-note">{AUTONOMY_NOTE}</p>
        <p className="card-note">
          Gli aggiornamenti si chiedono dalla scheda del compito, oppure partono dal battito se l’hai acceso:{' '}
          <Link href={HEARTBEAT_HREF} className="ui-row-link">
            Impostazioni · Battito
          </Link>
          . Che cosa il CEO può aprire da solo:{' '}
          <Link href={DELEGATIONS_HREF} className="ui-row-link">
            Impostazioni · Deleghe
          </Link>
          .
        </p>
      </Card>
      <Card>
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Ogni stato', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              ...AGENT_TASK_STATUSES.map((status) => ({
                label: AGENT_TASK_STATUS[status].label,
                href: listHref(BASE, params, { filters: { stato: status } }),
                active: stato === status,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per agente"
            items={[
              { label: 'Ogni agente', href: listHref(BASE, params, { filters: { agente: undefined } }), active: !agente },
              ...AGENT_TASK_AGENT_KEYS.map((key) => ({ label: AGENT_TASK_AGENT[key], href: listHref(BASE, params, { filters: { agente: key } }), active: agente === key })),
            ]}
          />
          <FilterLinks
            label="Filtra per origine"
            items={[
              { label: 'Ogni origine', href: listHref(BASE, params, { filters: { origine: undefined } }), active: !origine },
              ...AGENT_TASK_ORIGINS.map((origin) => ({
                label: AGENT_TASK_ORIGIN[origin],
                href: listHref(BASE, params, { filters: { origine: origin } }),
                active: origine === origin,
              })),
            ]}
          />
          <FilterLinks
            label="Filtra per livello"
            items={[
              { label: 'Tutti i compiti', href: listHref(BASE, params, { filters: { [TOP_LEVEL_PARAM]: undefined, [PARENT_PARAM]: undefined } }), active: !principali && !parentId },
              { label: 'Solo i compiti principali', href: listHref(BASE, params, { filters: { [TOP_LEVEL_PARAM]: 'true', [PARENT_PARAM]: undefined } }), active: principali === 'true' },
            ]}
          />
          <FilterLinks
            label="Filtra per messaggi"
            items={[
              { label: 'Ogni compito', href: listHref(BASE, params, { filters: { attesa: undefined } }), active: !attesa },
              { label: 'Messaggi in attesa di risposta', href: listHref(BASE, params, { filters: { attesa: 'true' } }), active: attesa === 'true' },
            ]}
          />
          <FilterLinks
            label="Filtra per chiusura proposta"
            items={[
              { label: 'Con o senza chiusura proposta', href: listHref(BASE, params, { filters: { [CLOSURE_FILTER_PARAM]: undefined } }), active: !chiusura },
              { label: 'Chiusure da decidere', href: listHref(BASE, params, { filters: { [CLOSURE_FILTER_PARAM]: 'true' } }), active: chiusura === 'true' },
            ]}
          />
          <FilterLinks
            label="Filtra per domande dell’agente"
            items={[
              { label: 'Con o senza domande', href: listHref(BASE, params, { filters: { [QUESTIONS_FILTER_PARAM]: undefined } }), active: !domande },
              { label: QUESTIONS_OPEN_LABEL, href: listHref(BASE, params, { filters: { [QUESTIONS_FILTER_PARAM]: 'true' } }), active: domande === 'true' },
            ]}
          />
          <FilterLinks
            label="Filtra per scadenza"
            items={[
              { label: 'Ogni scadenza', href: listHref(BASE, params, { filters: { [OVERDUE_FILTER_PARAM]: undefined } }), active: !scaduti },
              { label: OVERDUE_LABEL, href: listHref(BASE, params, { filters: { [OVERDUE_FILTER_PARAM]: 'true' } }), active: scaduti === 'true' },
            ]}
          />
        </div>
        {parentId && (
          <Notice tone="info">
            {parent ? (
              <>
                Sotto-compiti di «{parent.title}».{' '}
                <Link href={parentHref(parent.id)} className="ui-row-link">
                  Apri il compito principale
                </Link>
              </>
            ) : (
              'Sotto-compiti di un compito principale che non si legge in questo momento.'
            )}{' '}
            <Link href={listHref(BASE, params, { filters: { [PARENT_PARAM]: undefined } })} className="ui-row-link">
              Togli il filtro
            </Link>
          </Notice>
        )}
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<TaskIcon size={26} />} title="Nessun compito trovato">
              Nessun compito corrisponde ai filtri scelti.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<TaskIcon size={26} />} title="Nessun compito">
                Un compito è un lavoro che affidi a un agente: lui risponde con aggiornamenti da leggere, tu decidi lo stato.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href={`${BASE}/nuovo`} variant="primary">
                  Scrivi il primo compito
                </ButtonLink>
              </div>
            </>
          )
        ) : (
          <ListBody data={result.data} params={params} />
        )}
      </Card>
    </WorkPage>
  );
}

function ListBody({ data, params }: { data: AgentTaskListResponse; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <AgentTaskTable items={data.items} />
      <Pagination {...summary} />
    </>
  );
}
