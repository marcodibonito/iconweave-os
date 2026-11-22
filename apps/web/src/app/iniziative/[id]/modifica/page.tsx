import type { InitiativeDetailResponse } from '@iconweave/contracts';
import { notFound, redirect } from 'next/navigation';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { ButtonLink, Card, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { initiativeHref, initiativeOutcomeMessage } from '../../../../lib/initiative-labels';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { updateInitiative } from '../../actions';
import { initiativeChoices } from '../../initiative-choices';
import { InitiativeFields } from '../../initiative-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Modifica dell’iniziativa · Iconweave OS' };

export default async function EditInitiativePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = initiativeHref(id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const result = await apiGet<InitiativeDetailResponse>(`/initiatives/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={`${href}/modifica`} />;
  const initiative = result.data;
  if (!initiative.editable) redirect(`${href}?esito=non-modificabile`);
  const [choices, search] = await Promise.all([initiativeChoices(), searchParams]);
  const outcome = initiativeOutcomeMessage(search.esito);
  return (
    <WorkPage
      section="iniziative"
      header={<PageHeader eyebrow="Iniziative · Modifica" title={initiative.title} back={{ href, label: 'Iniziativa' }} />}
    >
      {outcome && <Notice tone="info">{outcome.text}</Notice>}
      <Card>
        <ActionForm action={updateInitiative.bind(null, initiative.id)} spec="initiativeUpdate" label="Modifica dell’iniziativa">
          <p className="ui-form-note">
            Il contenuto si modifica in bozza, proposta e valutazione; dall’autorizzazione in poi resta com’è. Il tipo non cambia.
          </p>
          <input type="hidden" name="expectedVersion" value={String(initiative.version)} />
          <InitiativeFields initiative={initiative} choices={choices} />
          <FormActions>
            <SubmitButton>Salva le modifiche</SubmitButton>
            <ButtonLink href={href}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
