import { CommissionIcon } from '../../../../components/icons';
import { ButtonLink, Card, EmptyState, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { createAgreement } from '../../actions';
import { agreementChoices } from '../agreement-choices';
import { AgreementForm } from '../agreement-form';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Nuovo accordo provvigionale · Iconweave OS' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewAgreementPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/provvigioni/accordi/nuovo" />;
  const agente = (await searchParams).agente;
  const agentId = typeof agente === 'string' && UUID.test(agente) ? agente.toLowerCase() : undefined;
  const choices = await agreementChoices();
  const known = agentId !== undefined && choices.agents.options.some((option) => option.value === agentId);
  const back = known ? { href: `/fornitori/${encodeURIComponent(agentId)}`, label: 'Agente' } : { href: '/provvigioni/accordi', label: 'Accordi' };

  return (
    <WorkPage section="provvigioni" header={<PageHeader eyebrow="Provvigioni" title="Nuovo accordo" back={back} />}>
      <Card>
        {choices.noAgents ? (
          <>
            <EmptyState icon={<CommissionIcon size={26} />} title="Nessun agente di vendita">
              L&apos;accordo è di un agente di vendita: un fornitore di tipo «agente di vendita», una persona che procura clienti
              (non un agente AI). Oggi non ce n&apos;è nessuno attivo tra i fornitori: inseriscilo, poi torna qui.
            </EmptyState>
            <div className="ui-empty-actions">
              <ButtonLink href="/fornitori/nuovo" variant="primary">
                Inserisci un agente di vendita
              </ButtonLink>
              <ButtonLink href="/fornitori">Vai ai fornitori</ButtonLink>
            </div>
          </>
        ) : (
          <AgreementForm
            action={createAgreement}
            spec="commissionAgreementCreate"
            agents={choices.agents}
            objects={choices.objects}
            defaultAgentId={known ? agentId : undefined}
            submitLabel="Registra l'accordo"
            cancelHref={back.href}
          />
        )}
      </Card>
    </WorkPage>
  );
}
