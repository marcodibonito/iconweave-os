import { HomeGreeting } from '../components/live-header';
import { LiveTopics } from '../components/live-updates';
import { DashboardShell } from '../components/shell';
import { firstName } from '../lib/greeting';
import { HOME_TOPICS } from '../lib/live-updates';
import { requireOwner } from '../lib/session';
import { LogoutButton } from './logout-button';
import { ApprovalsCard, BriefingCard, CrmCard, HomeTiles, InvoiceRings, NextDeadlineCard, TasksCard, WatchCard, WeekCard } from './home-cards';
import { ServiceUnavailable } from './service-unavailable';

export const dynamic = 'force-dynamic';

// La Home blocco per blocco come l'immagine di riferimento, solo con dati veri: il proprietario e l'azienda vengono
// dall'API (/me), il resto dai blocchi di home-cards.tsx. Le schede senza dati mostrano uno stato vuoto, mai esempi.
export default async function HomePage() {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref="/" />;
  return (
    <DashboardShell active="home" header={null} sidebarFooter={<LogoutButton />}>
      {/* oltre agli argomenti della struttura: briefing e rapporti, importazioni (fatture), calendario, iniziative */}
      <LiveTopics topics={HOME_TOPICS} />
      <div className="home-grid">
        <section className="home-hero" aria-label="Saluto">
          <HomeGreeting name={firstName(owner.fullName)} />
          <p className="home-intro">
            Clienti, scadenze, fatture e pagamenti di {owner.organization} in un posto solo: il sistema registra e
            calcola, le decisioni restano tue.
          </p>
        </section>
        <HomeTiles />

        <BriefingCard className="home-briefing" />

        <WatchCard className="home-watch" />
        <CrmCard className="home-crm" />
        <WeekCard className="home-week" />

        <TasksCard className="home-tasks" />
        <ApprovalsCard className="home-approvals" />
        <div className="home-side">
          <InvoiceRings />
          <NextDeadlineCard className="home-next" />
        </div>
      </div>
    </DashboardShell>
  );
}
