// Struttura delle pagine di lavoro (anagrafiche e CRM): barra laterale, intestazione della pagina, contenuto.
import type { ReactNode } from 'react';
import { LogoutButton } from '../app/logout-button';
import { DashboardShell, type Section } from './shell';

export function WorkPage({ section, header, children }: { section: Section; header: ReactNode; children: ReactNode }) {
  return (
    <DashboardShell active={section} header={header} sidebarFooter={<LogoutButton />}>
      <div className="work">{children}</div>
    </DashboardShell>
  );
}
