import { type ListResponse, type ModelCatalogEntryResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { DialogButton } from '../../../../components/form';
import { SparkIcon } from '../../../../components/icons';
import { ModelCatalogCreateForm } from '../../../../components/model-catalog-form';
import { ModelsNav, RegionPill } from '../../../../components/models';
import { Card, DataTable, EmptyState, FilterLinks, Notice, Pagination, Pill } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { isoDate, zonedParts } from '../../../../lib/calendar';
import { apiListQuery, listHref, type ListParams, listPagination, readListParams, type SearchParams } from '../../../../lib/list-params';
import { capabilitiesText, pricesText, RETENTION_TEXT, ROUTE_TEXT, usedByText } from '../../../../lib/model-labels';
import { CATALOG_FILTERS, CATALOG_OUTCOMES, readOutcome } from '../../../../lib/model-forms';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { createCatalogEntry } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Catalogo dei modelli · Impostazioni · Iconweave OS' };

const BASE = '/impostazioni/modelli/catalogo';

export default async function ModelCatalogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, CATALOG_FILTERS);
  params.q = '';
  const catalog = await apiGet<ListResponse<ModelCatalogEntryResponse>>(`/models/catalog${apiListQuery(params, CATALOG_FILTERS)}`);
  if (catalog.kind === 'unreachable' || catalog.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readOutcome(CATALOG_OUTCOMES, search.esito);

  return (
    <SettingsFrame
      tab="modelli"
      title="Catalogo dei modelli"
      back={{ href: '/impostazioni/modelli', label: 'Modelli degli agenti' }}
      meta={<span>Aggiornato a mano dal proprietario</span>}
    >
      <ModelsNav active="catalogo" />
      {outcome && <Notice tone={CATALOG_OUTCOMES[outcome].tone}>{CATALOG_OUTCOMES[outcome].text}</Notice>}
      <Card
        title="Voci"
        className="span-12"
        action={
          <DialogButton label="Nuova voce" title="Nuova voce del catalogo" variant="primary">
            <ModelCatalogCreateForm action={createCatalogEntry} today={isoDate(zonedParts(new Date()))} />
          </DialogButton>
        }
      >
        <p className="card-note">
          La regione in cui una voce tratta i dati la calcola il sistema dalla strada, dall&apos;identificativo del modello e dalla regione
          AWS; conservazione, DPA e prezzi li dichiari tu. Una voce non si cancella: si disattiva.
        </p>
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutte', href: listHref(BASE, params, { filters: { attive: undefined } }), active: !params.filters.attive },
              { label: 'Attive', href: listHref(BASE, params, { filters: { attive: 'true' } }), active: params.filters.attive === 'true' },
              { label: 'Disattivate', href: listHref(BASE, params, { filters: { attive: 'false' } }), active: params.filters.attive === 'false' },
            ]}
          />
        </div>
        {catalog.kind === 'error' ? (
          <Notice tone="error">{catalog.message}</Notice>
        ) : catalog.data.items.length === 0 ? (
          <EmptyState icon={<SparkIcon size={26} />} title={params.filters.attive ? 'Nessuna voce con questo filtro' : 'Il catalogo è vuoto'}>
            {params.filters.attive ? 'Togli il filtro per vederle tutte.' : 'Aggiungi la prima voce con «Nuova voce»: poi la potrai assegnare a un agente.'}
          </EmptyState>
        ) : (
          <CatalogBody data={catalog.data} params={params} />
        )}
      </Card>
    </SettingsFrame>
  );
}

function CatalogBody({ data, params }: { data: ListResponse<ModelCatalogEntryResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  return (
    <>
      <DataTable
        rows={data.items}
        rowKey={(entry) => entry.id}
        caption="Voci del catalogo"
        columns={[
          {
            header: 'Voce',
            primary: true,
            cell: (entry) => (
              <span className="model-candidate">
                <Link href={`${BASE}/${entry.id}`}>{entry.label}</Link>
                <code className="gov-code">{entry.key}</code>
              </span>
            ),
          },
          {
            header: 'Strada e modello',
            cell: (entry) => (
              <span className="model-candidate">
                <span>{ROUTE_TEXT[entry.route]}</span>
                <code className="gov-code">{entry.modelId}</code>
                {entry.routeConfig.awsRegion && <span className="gov-when-kind">Regione AWS {entry.routeConfig.awsRegion}</span>}
              </span>
            ),
          },
          {
            header: 'Regione dei dati',
            cell: (entry) => (
              <span className="model-candidate">
                <RegionPill region={entry.region} />
                {entry.regionProblem && <span className="gov-when-kind">{entry.regionProblem}</span>}
              </span>
            ),
          },
          {
            header: 'Conservazione e DPA',
            cell: (entry) => (
              <span className="model-candidate">
                <span>{RETENTION_TEXT[entry.retention]}</span>
                <span className="gov-when-kind">{entry.dpa ? 'DPA firmato' : 'DPA non firmato'}</span>
              </span>
            ),
          },
          { header: 'Prezzi', cell: (entry) => pricesText(entry) },
          { header: 'Capacità', cell: (entry) => capabilitiesText(entry.capabilities) },
          { header: 'Attiva', cell: (entry) => (entry.active ? <Pill tone="success">Attiva</Pill> : <Pill tone="neutral">Disattivata</Pill>) },
          { header: 'Chi la usa', cell: (entry) => usedByText(entry.usedBy) },
        ]}
      />
      <Pagination {...summary} />
    </>
  );
}
