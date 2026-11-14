import { LiveHeader } from '../components/live-header';
import { Motto } from '../components/motto';
import { DashboardShell } from '../components/shell';
import { ShieldIcon } from '../components/icons';
import { Card, IconTile, Pill } from '../components/ui';
import { firstName } from '../lib/greeting';
import { requireOwner } from '../lib/session';
import { LogoutButton } from './logout-button';
import { ApprovalsCard, CalendarCard, UncertainActionsCard, ClientsCard, CommissionsCard, CrmCard, DeadlinesCard, InvoicesCard, MailCard } from './home-cards';
import { ServiceUnavailable } from './service-unavailable';

export const dynamic = 'force-dynamic';

// Solo dati veri: il proprietario e l'azienda vengono dall'API, ora e data dall'orologio.
// Le schede senza dati mostrano uno stato vuoto, mai numeri di esempio.
export default async function HomePage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/" />;
  return (
    <DashboardShell
      active="home"
      header={<LiveHeader name={firstName(owner.fullName)} motto={<Motto parts={[owner.organization, 'Iconweave OS']} />} />}
      sidebarFooter={<LogoutButton />}
    >
      <div className="grid">
        <CalendarCard className="span-5" />

        <DeadlinesCard className="span-7" />

        <ApprovalsCard className="span-7" />

        <UncertainActionsCard className="span-5" />

        <MailCard className="span-5" />

        <CrmCard className="span-7" />

        <ClientsCard className="span-5" />

        <InvoicesCard className="span-7" />

        <Card title="Accesso" className="span-5" action={<Pill tone="success">Attivo</Pill>}>
          <div className="owner" data-testid="owner">
            <IconTile tone="violet" size="lg">
              <ShieldIcon size={26} />
            </IconTile>
            <p className="owner-name">{owner.fullName}</p>
            <p className="owner-detail">{owner.email}</p>
            <p className="owner-detail">{owner.organization}</p>
            <p className="owner-note">Accesso eseguito con due fattori.</p>
          </div>
        </Card>

        <CommissionsCard className="span-7" />
      </div>
    </DashboardShell>
  );
}
