import { ActionForm, FormActions, SubmitButton } from '../../../components/form';
import { ButtonLink, Card, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { CEO_GRADE_NOTE, INITIATIVE_BASE } from '../../../lib/initiative-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { createInitiative } from '../actions';
import { initiativeChoices } from '../initiative-choices';
import { InitiativeFields } from '../initiative-fields';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuova iniziativa · Iconweave OS' };

export default async function NewInitiativePage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={`${INITIATIVE_BASE}/nuova`} />;
  const choices = await initiativeChoices();
  return (
    <WorkPage section="iniziative" header={<PageHeader eyebrow="Iniziative" title="Nuova iniziativa" back={{ href: INITIATIVE_BASE, label: 'Iniziative' }} />}>
      <Card>
        <ActionForm action={createInitiative} spec="initiativeCreate" label="Nuova iniziativa">
          <p className="ui-form-note">
            I campi con * sono obbligatori. Nasce come bozza: costo massimo, scadenza, regola di stop, criterio di
            completamento, almeno tre alternative e un’evidenza servono solo per autorizzarla. {CEO_GRADE_NOTE}
          </p>
          <InitiativeFields choices={choices} />
          <FormActions>
            <SubmitButton>Salva come bozza</SubmitButton>
            <ButtonLink href={INITIATIVE_BASE}>Annulla</ButtonLink>
          </FormActions>
        </ActionForm>
      </Card>
    </WorkPage>
  );
}
