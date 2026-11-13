// Struttura comune delle pagine di Impostazioni: intestazione, schede delle cinque parti, contenuto.
import type { ReactNode } from 'react';
import { type GovernanceTab, GovernanceTabs } from '../../components/governance';
import { PageHeader } from '../../components/ui';
import { WorkPage } from '../../components/work-page';

export function SettingsFrame({
  tab,
  title,
  meta,
  back,
  children,
}: {
  tab: GovernanceTab;
  title: string;
  meta?: ReactNode;
  back?: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <WorkPage
      section="impostazioni"
      header={<PageHeader eyebrow="Impostazioni · governo del sistema" title={title} meta={meta} back={back} />}
    >
      <GovernanceTabs active={tab} />
      {children}
    </WorkPage>
  );
}
