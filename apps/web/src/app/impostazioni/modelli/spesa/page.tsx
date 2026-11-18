import type { ListResponse, ModelBudgetResponse, ModelBudgetVersionResponse } from '@iconweave/contracts';
import { ModelBudgetForm } from '../../../../components/model-budget-form';
import { BudgetVersionsTable, BudgetWindow } from '../../../../components/model-budget';
import { ModelsNav } from '../../../../components/models';
import { Card, DataList, EmptyState, Notice, Pagination, Pill } from '../../../../components/ui';
import { SparkIcon } from '../../../../components/icons';
import { apiGet } from '../../../../lib/api-data';
import { formatDate, formatDateTime } from '../../../../lib/format';
import { apiListQuery, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { eurText, monthLabelText, rateText, thresholdsText } from '../../../../lib/model-budget-labels';
import { BUDGET_OUTCOMES, readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { saveModelBudget } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Spesa dei modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/spesa';

export default async function ModelBudgetPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search);
  params.q = '';
  const [budget, versions] = await Promise.all([
    apiGet<ModelBudgetResponse>('/models/budget'),
    apiGet<ListResponse<ModelBudgetVersionResponse>>(`/models/budget/versions${apiListQuery(params)}`),
  ]);
  if (budget.kind === 'unreachable' || budget.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(BUDGET_OUTCOMES, search.esito);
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

function VersionsBody({ data, params }: { data: ListResponse<ModelBudgetVersionResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <BudgetVersionsTable rows={data.items} />
      <Pagination {...summary} />
    </>
  );
}
