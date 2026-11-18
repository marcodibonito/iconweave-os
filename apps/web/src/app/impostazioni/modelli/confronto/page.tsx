import { type ListResponse, MODEL_COMPARISON_STATUSES, type ModelComparisonListItem } from '@iconweave/contracts';
import { FilterForm } from '../../../../components/governance';
import { SparkIcon } from '../../../../components/icons';
import { ComparisonsTable } from '../../../../components/model-comparisons';
import { ModelsNav } from '../../../../components/models';
import { ButtonLink, Card, EmptyState, Notice, Pagination } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { apiListQuery, clearedHref, keepFields, type FilterSpec, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { COMPARISON_STATUS, NEW_COMPARISON_HREF } from '../../../../lib/model-comparison-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Confronto tra modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/confronto';
const FILTERS: readonly FilterSpec[] = [{ param: 'stato', apiParam: 'status', values: MODEL_COMPARISON_STATUSES }];

export default async function ComparisonsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, FILTERS);
  params.q = '';
  const list = await apiGet<ListResponse<ModelComparisonListItem>>(`/models/comparisons${apiListQuery(params, FILTERS)}`);
  if (list.kind === 'unreachable' || list.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const filtered = Object.keys(params.filters).length > 0;

  return (
    <SettingsFrame tab="modelli" title="Confronto tra modelli" back={{ href: '/impostazioni/modelli', label: 'Modelli degli agenti' }}>
      <ModelsNav active="confronto" />
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa questa pagina.</strong> Metti a confronto da due a quattro voci del catalogo sugli stessi casi, con
        dati inventati: le risposte arrivano alla cieca («Modello A, B…»), il codice controlla gli errori gravi e tu dai i voti.
        Il riepilogo conta, non sceglie: la decisione sul modello (D03) resta tua, e i dati veri chiedono un DPA e una
        valutazione d’impatto (DPIA) prima di partire.
      </p>
      <Card title="Confronti" className="span-12" action={<ButtonLink href={NEW_COMPARISON_HREF} variant="primary" size="sm">Nuovo confronto</ButtonLink>}>
        <FilterForm
          action={BASE}
          label="Filtri dei confronti"
          active={filtered}
          resetHref={clearedHref(BASE, params)}
          keep={keepFields(params)}
          fields={[
            {
              name: 'stato',
              label: 'Stato',
              allLabel: 'Tutti gli stati',
              value: params.filters.stato ?? '',
              options: MODEL_COMPARISON_STATUSES.map((value) => ({ value, label: COMPARISON_STATUS[value].label })),
            },
          ]}
        />
        {list.kind === 'error' ? (
          <Notice tone="error">{list.message}</Notice>
        ) : list.data.items.length === 0 ? (
          <EmptyState icon={<SparkIcon size={26} />} title={filtered ? 'Nessun confronto con questi filtri' : 'Nessun confronto finora'}>
            {filtered ? 'Togli i filtri per vederli tutti.' : 'Scegli le voci e i casi da «Nuovo confronto»: prima di partire vedrai quante chiamate e il costo massimo.'}
          </EmptyState>
        ) : (
          <ComparisonsBody data={list.data} params={params} />
        )}
      </Card>
    </SettingsFrame>
  );
}

function ComparisonsBody({ data, params }: { data: ListResponse<ModelComparisonListItem>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <ComparisonsTable items={data.items} />
      <Pagination {...summary} />
    </>
  );
}
