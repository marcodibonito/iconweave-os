// Pagina riservata di una sezione non ancora costruita: struttura completa e stato vuoto "In arrivo".
import { requireOwner } from '../lib/session';
import { firstName } from '../lib/greeting';
import { LogoutButton } from '../app/logout-button';
import { ServiceUnavailable } from '../app/service-unavailable';
import { SparkIcon } from './icons';
import { LiveHeader } from './live-header';
import { DashboardShell, type Section } from './shell';
import { ButtonLink, Card, EmptyState } from './ui';

export async function ComingSoonPage({
  section,
  title,
  description,
  retryHref,
}: {
  section: Section;
  title: string;
  description: string;
  retryHref: string;
}) {
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={retryHref} />;
  return (
    <DashboardShell
      active={section}
      header={<LiveHeader name={firstName(owner.fullName)} motto={owner.organization} />}
      sidebarFooter={<LogoutButton />}
    >
      <div className="grid">
        <Card title={title} className="span-12">
          <EmptyState icon={<SparkIcon size={26} />} title="In arrivo">
            {description}
          </EmptyState>
          <div className="ui-empty-actions">
            <ButtonLink href="/">Torna alla Home</ButtonLink>
          </div>
        </Card>
      </div>
    </DashboardShell>
  );
}
