import {
  AGENT_BUDGET_AGENT_KEY_VALUES,
  type AgentBudgetsResponse,
  type AgentBudgetVersionResponse,
  type ListResponse,
  type ModelBudgetResponse,
  type ModelBudgetVersionResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { AgentBudgetForm } from '../../../../components/agent-budget-form';
import { AgentBudgetTable, AgentBudgetVersionsTable } from '../../../../components/agent-budget';
import { ModelBudgetForm } from '../../../../components/model-budget-form';
import { BudgetVersionsTable, BudgetWindow } from '../../../../components/model-budget';
import { ModelsNav } from '../../../../components/models';
import { Card, DataList, EmptyState, Notice, Pagination, Pill } from '../../../../components/ui';
import { SparkIcon } from '../../../../components/icons';
import { apiGet } from '../../../../lib/api-data';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { apiListQuery, type FilterSpec, type ListParams, listHref, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { eurText, monthLabelText, rateText, thresholdsText } from '../../../../lib/model-budget-labels';
import { BUDGET_OUTCOMES, readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { saveAgentBudget, saveModelBudget } from '../actions';
import {
  AGENT_BUDGET_ANCHOR,
  AGENT_BUDGET_NOTE,
  AGENT_BUDGET_OUTCOMES,
  agentBudgetAgentName,
  agentBudgetAgentOf,
  isAgentBudgetOutcome,
} from '../../../../lib/agent-budget-labels';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Spesa dei modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/spesa';
const AGENT_FILTER: FilterSpec = { param: 'agente', apiParam: 'agentKey', values: AGENT_BUDGET_AGENT_KEY_VALUES };
const AGENT_LIST_NAMES = { page: 'paginaAgente', perPage: 'perPaginaAgente', anchor: 'storia-tetto-agenti' } as const;

export default async function ModelBudgetPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search);
  params.q = '';
  // Storia del tetto di un agente: elenco proprio nella sezione, con l'agente in `?agente=` (predefinito il CEO).
  const agentParams = readListParams(search, [AGENT_FILTER], AGENT_LIST_NAMES);
  agentParams.q = '';
  const historyAgent = agentParams.filters.agente ?? 'ceo';
  agentParams.filters = { agente: historyAgent };
  const [budget, versions, agentBudgets, agentVersions] = await Promise.all([
    apiGet<ModelBudgetResponse>('/models/budget'),
    apiGet<ListResponse<ModelBudgetVersionResponse>>(`/models/budget/versions${apiListQuery(params)}`),
    apiGet<AgentBudgetsResponse>('/models/budget/agents'),
    apiGet<ListResponse<AgentBudgetVersionResponse>>(`/models/budget/agents/${historyAgent}/versions${apiListQuery({ ...agentParams, filters: {} })}`),
  ]);
  if (budget.kind === 'unreachable' || budget.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(BUDGET_OUTCOMES, search.esito);
  const agentOutcome = isAgentBudgetOutcome(search.esito) ? search.esito : null;
  const data = budget.kind === 'ok' ? budget.data : null;

  return (
    <SettingsFrame
      tab="modelli"
      title="Spesa dei modelli"
      back={{ href: '/impostazioni/modelli', label: 'Modelli degli agenti' }}
      meta={data ? <span>{data.current ? `Tetto alla versione ${data.current.version}` : 'Nessun tetto deciso'}</span> : undefined}
    >
      <ModelsNav active="spesa" />
      {outcome && <Notice tone={BUDGET_OUTCOMES[outcome].tone}>{BUDGET_OUTCOMES[outcome].text}</Notice>}
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa questa pagina.</strong> Nessuna chiamata a un modello parte senza un tetto deciso da te. Prima di ogni
        chiamata il sistema prenota il costo massimo possibile (dai prezzi del catalogo, in euro); se la prenotazione supera il
        tetto per chiamata, del giorno o del mese, la chiamata è negata e si prova la riserva. Mese e giorno sono quelli di Roma.
        Alzare il tetto lo decidi solo tu, con un motivo.
      </p>
      {data === null ? (
        <Notice tone="error">{budget.kind === 'error' ? budget.message : 'Tetto di spesa non disponibile.'}</Notice>
      ) : (
        <BudgetBody data={data} />
      )}
      <div className="grid">
        <Card title="Tetto per agente" className="span-12" id={AGENT_BUDGET_ANCHOR}>
          {agentOutcome && <Notice tone={AGENT_BUDGET_OUTCOMES[agentOutcome].tone}>{AGENT_BUDGET_OUTCOMES[agentOutcome].text}</Notice>}
          <p className="ui-hint">{AGENT_BUDGET_NOTE}</p>
          {agentBudgets.kind !== 'ok' ? (
            <Notice tone="error">{agentBudgets.kind === 'error' ? agentBudgets.message : 'Tetti degli agenti non disponibili.'}</Notice>
          ) : (
            <AgentBudgetsBody data={agentBudgets.data} />
          )}
        </Card>
        <Card title={`Storia del tetto ${agentBudgetAgentOf(historyAgent)}`} className="span-12" id="storia-tetto-agenti">
          <nav className="ui-segmented" aria-label="Agente della storia">
            {AGENT_BUDGET_AGENT_KEY_VALUES.map((key) => (
              <Link
                key={key}
                href={listHref(BASE, agentParams, { filters: { agente: key } })}
                aria-current={key === historyAgent ? 'page' : undefined}
                className="ui-segment"
              >
                {agentBudgetAgentName(key)}
              </Link>
            ))}
          </nav>
          {agentVersions.kind !== 'ok' ? (
            <Notice tone="error">{agentVersions.kind === 'error' ? agentVersions.message : 'Storia non disponibile.'}</Notice>
          ) : agentVersions.data.items.length === 0 ? (
            <EmptyState icon={<SparkIcon size={26} />} title="Nessuna versione">
              Questo agente non ha mai avuto un tetto proprio: vale quello generale.
            </EmptyState>
          ) : (
            <>
              <AgentBudgetVersionsTable rows={agentVersions.data.items} />
              <Pagination {...listPagination(BASE, agentParams, agentVersions.data.total, agentVersions.data.items.length)} />
            </>
          )}
        </Card>
      </div>
      <div className="grid">
        <Card title="Storia del tetto" className="span-12">
          {versions.kind !== 'ok' ? (
            <Notice tone="error">{versions.kind === 'error' ? versions.message : 'Storia non disponibile.'}</Notice>
          ) : versions.data.items.length === 0 ? (
            <EmptyState icon={<SparkIcon size={26} />} title="Nessuna versione">
              Il tetto nasce quando lo decidi con il modulo qui sopra; ogni cambio è una versione nuova, mai una modifica.
            </EmptyState>
          ) : (
            <VersionsBody data={versions.data} params={params} />
          )}
        </Card>
      </div>
    </SettingsFrame>
  );
}

function BudgetBody({ data }: { data: ModelBudgetResponse }) {
  const thresholds = data.current?.alertThresholds ?? [];
  return (
    <div className="grid">
      {data.current === null && (
        <div className="span-12">
          <Notice tone="error">
            {data.agentsWithModel > 0
              ? `Non c'è ancora un tetto: ${data.agentsWithModel === 1 ? "l'agente con un modello non può chiamarlo" : `i ${data.agentsWithModel} agenti con un modello non possono chiamarlo`} finché non lo decidi.`
              : "Non c'è ancora un tetto: nessuna chiamata a un modello partirà finché non lo decidi."}
          </Notice>
        </div>
      )}
      <Card title="Spesa adesso" className="span-12">
        <div className="budget-windows">
          <BudgetWindow title="Mese" period={monthLabelText(data.month.label)} window={data.month} thresholds={thresholds} />
          <BudgetWindow title="Giorno" period={formatDate(data.day.label)} window={data.day} thresholds={thresholds} />
        </div>
        <DataList
          items={[
            {
              label: 'Prenotazioni aperte',
              value:
                data.openReservations.count === 0
                  ? 'Nessuna chiamata in corso'
                  : `${data.openReservations.count === 1 ? '1 chiamata in corso' : `${data.openReservations.count} chiamate in corso`}, ${eurText(data.openReservations.reservedEur)} prenotati${data.openReservations.oldestStartedAt ? `, la più vecchia dalle ${formatDateTime(data.openReservations.oldestStartedAt)}` : ''}`,
            },
            { label: 'Cambio dichiarato', value: data.current ? rateText(data.current.usdEurRate) : 'Nessuno: le voci in dollari non si possono prenotare' },
            { label: 'Soglie d’avviso', value: data.current ? thresholdsText(data.current.alertThresholds) : null },
            { label: 'Letto alle', value: `${formatDateTime(data.now)} (fuso di Roma)` },
          ]}
        />
        <p className="ui-hint">
          Speso: costo delle chiamate chiuse, dai token; un esito incerto (tempo scaduto, rete) conta per tutta la prenotazione.
          Prenotato: il costo massimo delle chiamate ancora in corso. Il tetto confronta la somma dei due.
        </p>
      </Card>
      <Card
        title={data.current ? 'Cambia il tetto' : 'Decidi il tetto'}
        className="span-12"
        action={data.current ? <Pill tone="neutral">Versione {data.current.version}</Pill> : <Pill tone="warning">Valori proposti</Pill>}
      >
        <ModelBudgetForm budget={data} action={saveModelBudget} />
      </Card>
    </div>
  );
}

function AgentBudgetsBody({ data }: { data: AgentBudgetsResponse }) {
  return (
    <>
      <p className="ui-hint">
        Mese {monthLabelText(data.month)} (fuso di Roma). Tetto generale del mese:{' '}
        {data.generalMonthlyLimitEur === null ? 'non ancora deciso (nessuna chiamata parte comunque)' : eurText(data.generalMonthlyLimitEur)}.
      </p>
      <AgentBudgetTable rows={data.agents} />
      <div className="agent-budget-forms">
        {data.agents.map((row) => (
          <details key={row.agentKey} className="agent-budget-edit">
            <summary>Cambia il tetto {agentBudgetAgentOf(row.agentKey)}</summary>
            <AgentBudgetForm row={row} generalMonthlyLimitEur={data.generalMonthlyLimitEur} action={saveAgentBudget.bind(null, row.agentKey)} />
          </details>
        ))}
      </div>
    </>
  );
}

function VersionsBody({ data, params }: { data: ListResponse<ModelBudgetVersionResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <BudgetVersionsTable rows={data.items} />
      <Pagination {...summary} />
    </>
  );
}
