import { BANK_ACCOUNT_KINDS, type BankAccountResponse, type ListResponse } from '@iconweave/contracts';
import { accountColumns } from '../../components/bank';
import { BankCoverageBanner } from '../../components/bank-coverage';
import { BankIcon, PlusIcon } from '../../components/icons';
import { ButtonLink, Card, DataTable, EmptyState, FilterLinks, Notice, PageHeader, Pagination, SearchBar } from '../../components/ui';
import { WorkPage } from '../../components/work-page';
import { apiGet } from '../../lib/api-data';
import { getBankCoverage } from '../../lib/bank-coverage-data';
import { BANK_ACCOUNT_KIND_GROUP } from '../../lib/bank-labels';
import { ACCOUNT_FILTERS } from '../../lib/bank-params';
import { apiListQuery, keepFields, listHref, listPagination, type ListParams, readListParams, type SearchParams } from '../../lib/list-params';
import { requireOwner } from '../../lib/session';
import { ServiceUnavailable } from '../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Banca · Iconweave OS' };

const BASE = '/banca';

export default async function BankPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams, ACCOUNT_FILTERS);
  const [result, coverage] = await Promise.all([
    apiGet<ListResponse<BankAccountResponse>>(`/bank-accounts${apiListQuery(params, ACCOUNT_FILTERS)}`),
    getBankCoverage(),
  ]);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const { stato, tipo } = params.filters;
  const filtered = Boolean(params.q || stato || tipo);

  return (
    <WorkPage
      section="banca"
      header={
        <PageHeader
          eyebrow="Amministrazione"
          title="Banca"
          meta={<span>Conti dell&apos;azienda e PayPal, con gli estratti e i rapporti caricati da te. Nessun collegamento con la banca né con PayPal.</span>}
          actions={
            <>
              <ButtonLink href="/banca/movimenti">Movimenti</ButtonLink>
              <ButtonLink href="/banca/caricamenti">Caricamenti</ButtonLink>
              <ButtonLink href="/banca/giroconti">Giroconti</ButtonLink>
              <ButtonLink href="/banca/riconciliazione">Riconciliazione</ButtonLink>
              <ButtonLink href="/banca/conti/nuovo">
                <PlusIcon size={18} /> Nuovo conto
              </ButtonLink>
              <ButtonLink href="/banca/carica" variant="primary">
                Carica un estratto
              </ButtonLink>
            </>
          }
        />
      }
    >
      <BankCoverageBanner coverage={coverage} area="bank" />
      <Card title="Conti">
        <div className="ui-toolbar">
          <SearchBar action={BASE} label="Cerca tra i conti" placeholder="Nome, IBAN o codice commerciante" value={params.q} keep={keepFields(params, params.filters)} />
          <FilterLinks
            label="Filtra per stato"
            items={[
              { label: 'Tutti', href: listHref(BASE, params, { filters: { stato: undefined } }), active: !stato },
              { label: 'Attivi', href: listHref(BASE, params, { filters: { stato: 'true' } }), active: stato === 'true' },
              { label: 'Disattivati', href: listHref(BASE, params, { filters: { stato: 'false' } }), active: stato === 'false' },
            ]}
          />
          <FilterLinks
            label="Filtra per tipo"
            items={[
              { label: 'Tutti i tipi', href: listHref(BASE, params, { filters: { tipo: undefined } }), active: !tipo },
              ...BANK_ACCOUNT_KINDS.map((kind) => ({ label: BANK_ACCOUNT_KIND_GROUP[kind], href: listHref(BASE, params, { filters: { tipo: kind } }), active: tipo === kind })),
            ]}
          />
        </div>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          filtered ? (
            <EmptyState icon={<BankIcon size={26} />} title="Nessun conto trovato">
              Nessun conto corrisponde alla ricerca o al filtro scelto.
            </EmptyState>
          ) : (
            <>
              <EmptyState icon={<BankIcon size={26} />} title="Nessun conto">
                Registra il primo conto con il suo IBAN, o un conto PayPal: poi potrai caricarne gli estratti o il rapporto delle attività.
              </EmptyState>
              <div className="ui-empty-actions">
                <ButtonLink href="/banca/conti/nuovo" variant="primary">
                  Registra il primo conto
                </ButtonLink>
                <ButtonLink href="/banca/conti/nuovo?tipo=paypal">Registra un conto PayPal</ButtonLink>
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

/** Conti della pagina divisi per tipo (l'API li ordina per tipo e nome): una tabella per gruppo non vuoto. */
function ListBody({ data, params }: { data: ListResponse<BankAccountResponse>; params: ListParams }) {
  const summary = listPagination(BASE, params, data.total, data.items.length);
  const groups = BANK_ACCOUNT_KINDS.map((kind) => ({ kind, rows: data.items.filter((account) => account.kind === kind) })).filter((group) => group.rows.length > 0);
  return (
    <>
      {groups.map((group) => (
        <section key={group.kind} className="bank-account-group" aria-label={BANK_ACCOUNT_KIND_GROUP[group.kind]}>
          <h3 className="bank-subtitle">{BANK_ACCOUNT_KIND_GROUP[group.kind]}</h3>
          <DataTable caption={BANK_ACCOUNT_KIND_GROUP[group.kind]} rows={group.rows} columns={accountColumns} rowKey={(account) => account.id} />
        </section>
      ))}
      <Pagination {...summary} />
    </>
  );
}
