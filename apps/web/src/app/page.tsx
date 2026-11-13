import { LiveHeader } from '../components/live-header';
import { MiniCalendar } from '../components/mini-calendar';
import { Motto } from '../components/motto';
import { DashboardShell } from '../components/shell';
import { DeadlineIcon, EuroIcon, ShieldIcon } from '../components/icons';
import { Card, EmptyState, IconTile, Pill } from '../components/ui';
import { firstName } from '../lib/greeting';
import { requireOwner } from '../lib/session';
import { LogoutButton } from './logout-button';
import { ClientsCard, CrmCard } from './home-cards';
import { ServiceUnavailable } from './service-unavailable';

export const dynamic = 'force-dynamic';

// Solo dati veri: il proprietario e l'azienda vengono dall'API, ora e data dall'orologio.
// Le parti non ancora costruite mostrano uno stato vuoto, mai numeri di esempio.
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
        <Card title="Calendario" className="span-5">
          <MiniCalendar />
          <p className="card-note">Nessun evento: il calendario si collegherà più avanti.</p>
        </Card>

        <Card title="Scadenze" className="span-4">
          <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
            La sezione arriverà con lo scadenzario, insieme a contratti, abbonamenti e F24.
          </EmptyState>
        </Card>

        <Card title="Accesso" className="span-3" action={<Pill tone="success">Attivo</Pill>}>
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

        <CrmCard className="span-7" />

        <ClientsCard className="span-5" />

        <Card title="Fatture e pagamenti" className="span-12">
          <EmptyState icon={<EuroIcon size={26} />} title="Nessuna fattura">
            Fatture, rate e pagamenti saranno letti da Fatture in Cloud, in sola lettura.
          </EmptyState>
        </Card>
      </div>
    </DashboardShell>
  );
}
