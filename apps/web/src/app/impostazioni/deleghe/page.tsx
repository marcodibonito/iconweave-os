// Deleghe a gradi (migrazione 0068): in cima che cosa una delega non fa mai, poi i quattro gradi con i gate richiesti, la
// delega in vigore o la concessione (spenta col motivo finché i gate non bastano), i compiti fermi da prendere in carico e
// gli usi a pagine. Stato, conteggi e residui dall'API. Si aggiorna da sola con gli eventi dei compiti e dell'azienda
// (policy, verbali, arresto).
import type { DelegationsResponse, DelegationUseListResponse } from '@iconweave/contracts';
import { DelegationCurrent, DelegationGrades, DelegationGrantPanel, DelegationHeldTasks, DelegationNever, DelegationUsesTable } from '../../../components/delegations';
import { TaskIcon } from '../../../components/icons';
import { LiveTopics } from '../../../components/live-updates';
import { Card, EmptyState, FilterLinks, Notice, Pagination } from '../../../components/ui';
import { apiGet } from '../../../lib/api-data';
import { DELEGATION_OUTCOMES, DELEGATION_USE_FILTERS, DELEGATIONS_HREF, GRANT_ANCHOR, HELD_TASKS_ANCHOR, readDelegationOutcome, USE_OUTCOME } from '../../../lib/delegation-labels';
import { apiListQuery, listHref, listPagination, readListParams, type SearchParams } from '../../../lib/list-params';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { SettingsFrame } from '../settings-frame';
import { grantDelegation, reactivateDelegation, revokeDelegation, suspendDelegation, updateDelegation } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Deleghe · Impostazioni · Iconweave OS' };

const BASE = DELEGATIONS_HREF;
const ACTIONS = { update: updateDelegation, suspend: suspendDelegation, reactivate: reactivateDelegation, revoke: revokeDelegation };

export default async function DelegationsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={BASE} />;
  const search = await searchParams;
  const params = readListParams(search, DELEGATION_USE_FILTERS);
  // L'API non ha ricerca testuale.
  params.q = '';
  const [overview, uses] = await Promise.all([
    apiGet<DelegationsResponse>('/delegations'),
    apiGet<DelegationUseListResponse>(`/delegations/uses${apiListQuery(params, DELEGATION_USE_FILTERS)}`),
  ]);
  if (overview.kind === 'unreachable' || overview.kind === 'not-found') return <ServiceUnavailable retryHref={BASE} />;
  const outcome = readDelegationOutcome(search.esito);
  const { uso } = params.filters;
  const open = overview.kind === 'ok' ? overview.data.activities.find((activity) => activity.key === 'task.open') : undefined;

  return (
    <SettingsFrame tab="deleghe" title="Deleghe al CEO">
      <LiveTopics topics={['company', 'tasks']} />
      {outcome && <Notice tone={DELEGATION_OUTCOMES[outcome].tone}>{DELEGATION_OUTCOMES[outcome].text}</Notice>}
      <Card title="Che cosa una delega non fa mai">
        <DelegationNever />
      </Card>
      {overview.kind === 'error' ? (
        <Notice tone="error">{overview.message}</Notice>
      ) : (
        <>
          {!overview.data.policyValid && <Notice tone="error">La policy in vigore non è leggibile: nessuna delega vale finché non la correggi.</Notice>}
          <Card title="Gradi di autonomia">
            <DelegationGrades overview={overview.data} />
          </Card>
          {overview.data.delegations.map((delegation) => (
            <Card key={`${delegation.id}-${overview.data.policyVersion}`} title="Delega in vigore">
              <DelegationCurrent overview={overview.data} delegation={delegation} actions={ACTIONS} />
            </Card>
          ))}
          {open && !overview.data.delegations.some((item) => item.activity === open.key) && (
            <Card title="Concedi il grado B" id={GRANT_ANCHOR}>
              <DelegationGrantPanel overview={overview.data} activity={open} action={grantDelegation} />
            </Card>
          )}
          <Card title="Compiti fermi da prendere in carico" id={HELD_TASKS_ANCHOR}>
            <DelegationHeldTasks held={overview.data.heldTasks} />
          </Card>
        </>
      )}
      <Card title="Usi della delega">
        <div className="ui-toolbar">
          <FilterLinks
            label="Filtra per esito"
            items={[
              { label: 'Tutti gli esiti', href: listHref(BASE, params, { filters: { uso: undefined } }), active: !uso },
              ...(['allowed', 'denied'] as const).map((value) => ({
                label: USE_OUTCOME[value].filter,
                href: listHref(BASE, params, { filters: { uso: value } }),
                active: uso === value,
              })),
            ]}
          />
        </div>
        {uses.kind !== 'ok' ? (
          <Notice tone="error">{uses.kind === 'error' ? uses.message : 'Gli usi non sono disponibili in questo momento: ricarica la pagina tra poco.'}</Notice>
        ) : uses.data.items.length === 0 ? (
          <EmptyState icon={<TaskIcon size={26} />} title={uso ? 'Nessun uso con questo filtro' : 'Nessun uso finora'}>
            {uso ? 'Togli il filtro per vederli tutti.' : 'Con una delega in vigore, ogni compito proposto dal CEO compare qui: aperto da solo, oppure no e perché.'}
          </EmptyState>
        ) : (
          <>
            <DelegationUsesTable items={uses.data.items} />
            <Pagination {...listPagination(BASE, params, uses.data.total, uses.data.items.length)} />
          </>
        )}
      </Card>
    </SettingsFrame>
  );
}
