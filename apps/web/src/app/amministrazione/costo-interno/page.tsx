// Costo giornaliero interno: il costo di una giornata di lavoro di una persona e la soglia di margine, dichiarati dal
// proprietario a versioni (sola aggiunta, motivo obbligatorio, audit). Nessun valore proposto: senza una versione il
// margine delle trattative non si calcola e lo si dice. La pagina mostra lo stato, il modulo con la conferma (il costo
// sale, scende o resta) e le versioni con il motivo, a pagine con la regola comune degli elenchi.
import type { InternalCostResponse, InternalCostVersionResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { SparkIcon } from '../../../components/icons';
import { InternalCostForm } from '../../../components/internal-cost-form';
import { Card, DataList, EmptyState, Notice, PageHeader, Pagination, Pill } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import { apiListQuery, type ListParams, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { INTERNAL_COST_HREF, INTERNAL_COST_INTRO, INTERNAL_COST_OUTCOMES, moneyText, thresholdText } from '../../../lib/margin-labels';
import { readOutcome } from '../../../lib/model-forms';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { saveInternalCost } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Costo interno · Amministrazione · Iconweave OS' };

const BASE = INTERNAL_COST_HREF;

export default async function InternalCostPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search);
  params.q = '';
  const [cost, versions] = await Promise.all([
    apiGet<InternalCostResponse>('/finance/internal-cost'),
    apiGet<ListResponse<InternalCostVersionResponse>>(`/finance/internal-cost/versions${apiListQuery(params)}`),
  ]);
  if (cost.kind === 'unreachable' || cost.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(INTERNAL_COST_OUTCOMES, search.esito);
  const data = cost.kind === 'ok' ? cost.data : null;
  const current = data?.current ?? null;

  return (
    <WorkPage
      section="amministrazione"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Costo giornaliero interno"
          back={{ href: '/amministrazione', label: 'Cruscotto' }}
          meta={data ? <span>{current ? `Versione ${current.version}` : 'Non dichiarato'}</span> : undefined}
        />
      }
    >
      {outcome && <Notice tone={INTERNAL_COST_OUTCOMES[outcome].tone}>{INTERNAL_COST_OUTCOMES[outcome].text}</Notice>}
      <p className="gov-uncertain model-intro">
        <strong>Che cosa fa questa pagina.</strong> {INTERNAL_COST_INTRO} Lo usano le schede delle{' '}
        <Link href="/crm/trattative">trattative</Link>, nella sezione «Stima del CTO e margine».
      </p>
      {data === null ? (
        <Notice tone="error">{cost.kind === 'error' ? cost.message : 'Costo interno non disponibile.'}</Notice>
      ) : (
        <div className="grid">
          {current === null && (
            <div className="span-12">
              <Notice tone="info">Costo giornaliero non dichiarato: il margine delle trattative non si calcola finché non lo dichiari.</Notice>
            </div>
          )}
          <Card title="In vigore" className="span-5">
            {current === null ? (
              <p className="card-note">Nessuna versione: nessun valore proposto, nessun valore predefinito.</p>
            ) : (
              <DataList
                items={[
                  { label: 'Costo di una giornata', value: moneyText(current.dailyCost, current.currency) },
                  { label: 'Soglia di margine', value: thresholdText(current.marginThresholdPercent) },
                  { label: 'Versione', value: String(current.version) },
                  { label: 'Dichiarato il', value: formatDateTime(current.createdAt) },
                  { label: 'Motivo', value: <span className="report-plain">{current.reason}</span> },
                ]}
              />
            )}
          </Card>
          <Card
            title={current ? 'Cambia il costo' : 'Dichiara il costo'}
            className="span-7"
            action={current ? <Pill tone="neutral">Versione {current.version}</Pill> : <Pill tone="warning">Non dichiarato</Pill>}
          >
            <InternalCostForm cost={data} action={saveInternalCost} />
          </Card>
        </div>
      )}
      <div className="grid">
        <Card title="Storia del costo" className="span-12">
          {versions.kind !== 'ok' ? (
            <Notice tone="error">{versions.kind === 'error' ? versions.message : 'Storia non disponibile.'}</Notice>
          ) : versions.data.items.length === 0 ? (
            <EmptyState icon={<SparkIcon size={26} />} title="Nessuna versione">
              Il costo nasce quando lo dichiari con il modulo qui sopra; ogni cambio è una versione nuova, mai una modifica.
            </EmptyState>
          ) : (
            <VersionsBody data={versions.data} params={params} />
          )}
        </Card>
      </div>
    </WorkPage>
  );
}

function VersionsBody({ data, params }: { data: ListResponse<InternalCostVersionResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <table className="ui-table">
        <caption className="sr-only">Versioni del costo giornaliero interno, dalla più recente</caption>
        <thead>
          <tr>
            <th scope="col">Versione</th>
            <th scope="col" className="ui-num">
              Costo di una giornata
            </th>
            <th scope="col" className="ui-num">
              Soglia
            </th>
            <th scope="col">Motivo</th>
            <th scope="col">Quando</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((version) => (
            <tr key={version.id}>
              <td>{version.version}</td>
              <td className="ui-num">{moneyText(version.dailyCost, version.currency)}</td>
              <td className="ui-num">{thresholdText(version.marginThresholdPercent)}</td>
              <td className="report-plain">{version.reason}</td>
              <td>{formatDateTime(version.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pagination {...summary} />
    </>
  );
}
