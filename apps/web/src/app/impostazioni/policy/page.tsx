import type { ListResponse, PolicyVersionResponse } from '@iconweave/contracts';
import { NoteIcon } from '../../../components/icons';
import { Card, DataList, EmptyState, Notice, Pagination, Pill } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { countLabel, formatDateTime } from '../../../lib/format';
import { CHANGE_KIND, policyAuthor } from '../../../lib/governance-labels';
import { apiListQuery, listHref, pageSummary, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Storia della policy · Iconweave OS' };

const BASE = '/impostazioni/policy';

export default async function PolicyHistoryPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const params = readListParams(await searchParams);
  params.q = '';
  const result = await apiGet<ListResponse<PolicyVersionResponse>>(`/policy/versions${apiListQuery(params)}`);
  if (result.kind === 'unreachable' || result.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;

  return (
    <SettingsFrame
      tab="policy"
      title="Storia della policy"
      meta={result.kind === 'ok' ? <span>{countLabel(result.data.total, 'versione', 'versioni')}</span> : undefined}
    >
      <Notice tone="info">
        La policy si scrive solo in aggiunta: ogni modifica è una versione nuova, con autore, motivazione e tipo. Un
        allentamento (concedere, riattivare, allargare) porta anche le evidenze; una restrizione (sospendere, revocare) basta che
        sia motivata.
      </Notice>
      <Card>
        {result.kind === 'error' ? (
          <Notice tone="error">{result.message}</Notice>
        ) : result.data.items.length === 0 ? (
          <EmptyState icon={<NoteIcon size={26} />} title="Nessuna versione salvata">
            La policy è alla versione 0: nessun permesso concesso. La prima concessione crea la versione 1.
          </EmptyState>
        ) : (
          <>
            <ol className="ui-versions" aria-label="Versioni della policy, dalla più recente">
              {result.data.items.map((version, index) => (
                <VersionItem key={version.version} version={version} latest={params.page === 1 && index === 0} />
              ))}
            </ol>
            <HistoryPagination data={result.data} page={params.page} params={params} />
          </>
        )}
      </Card>
    </SettingsFrame>
  );
}

function VersionItem({ version, latest }: { version: PolicyVersionResponse; latest: boolean }) {
  const kind = CHANGE_KIND[version.changeKind];
  return (
    <li className={latest ? 'ui-version ui-version-latest' : 'ui-version'}>
      <div className="ui-version-head">
        <span className="ui-version-number">Versione {version.version}</span>
        <Pill tone={kind.tone}>{kind.label}</Pill>
        {latest && <Pill tone="accent">In vigore</Pill>}
      </div>
      <DataList
        items={[
          { label: 'Data', value: formatDateTime(version.createdAt) },
          { label: 'Autore', value: policyAuthor(version) },
          { label: 'Motivazione', value: version.reason },
          { label: 'Evidenze', value: version.evidence },
          {
            label: 'Modifiche',
            value:
              version.changes.length === 0 ? null : (
                <ul className="gov-values">
                  {version.changes.map((change) => (
                    <li key={change}>{change}</li>
                  ))}
                </ul>
              ),
          },
          { label: 'Permessi in vigore', value: String(version.capabilities.length) },
        ]}
      />
    </li>
  );
}

function HistoryPagination({
  data,
  page,
  params,
}: {
  data: ListResponse<PolicyVersionResponse>;
  page: number;
  params: ReturnType<typeof readListParams>;
}) {
  const summary = pageSummary(data.total, page, data.items.length);
  return (
    <Pagination
      {...summary}
      prevHref={summary.page > 1 ? listHref(BASE, params, { page: summary.page - 1 }) : null}
      nextHref={summary.page < summary.pages ? listHref(BASE, params, { page: summary.page + 1 }) : null}
    />
  );
}
