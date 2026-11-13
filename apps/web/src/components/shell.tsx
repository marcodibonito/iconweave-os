// Struttura della dashboard: barra laterale a sole icone, intestazione, contenuto, barra in basso.
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import {
  CalendarIcon,
  ClientsIcon,
  CommissionIcon,
  ContractIcon,
  DeadlineIcon,
  FunnelIcon,
  HomeIcon,
  InvoiceIcon,
  RepeatIcon,
  SettingsIcon,
  SupplierIcon,
  TaxIcon,
} from './icons';
import { EmergencyStopNotice } from './governance';
import { TodayTile } from './live-header';
import { IconTile, type Tone } from './ui';

export type Section =
  | 'home'
  | 'calendario'
  | 'scadenze'
  | 'clienti'
  | 'fornitori'
  | 'crm'
  | 'contratti'
  | 'abbonamenti'
  | 'f24'
  | 'fatture'
  | 'provvigioni'
  | 'impostazioni';

interface NavItem {
  key: Section;
  href: string;
  label: string;
  Icon: ComponentType<{ size?: number }>;
}

/**
 * Voci principali in tre gruppi, separati da una linea sottile nella barra laterale:
 * - la giornata: Home, Scadenze (la pagina aperta più spesso), Calendario;
 * - le persone con cui si lavora: Clienti, Fornitori, CRM;
 * - i documenti che impegnano l'azienda: Contratti, Abbonamenti, F24, Fatture, Provvigioni degli agenti di vendita.
 */
export const NAV_GROUPS: ReadonlyArray<{ label: string; items: readonly NavItem[] }> = [
  {
    label: 'Giornata',
    items: [
      { key: 'home', href: '/', label: 'Home', Icon: HomeIcon },
      { key: 'scadenze', href: '/scadenze', label: 'Scadenze', Icon: DeadlineIcon },
      { key: 'calendario', href: '/calendario', label: 'Calendario', Icon: CalendarIcon },
    ],
  },
  {
    label: 'Anagrafiche e vendite',
    items: [
      { key: 'clienti', href: '/clienti', label: 'Clienti', Icon: ClientsIcon },
      { key: 'fornitori', href: '/fornitori', label: 'Fornitori', Icon: SupplierIcon },
      { key: 'crm', href: '/crm', label: 'CRM', Icon: FunnelIcon },
    ],
  },
  {
    label: 'Amministrazione',
    items: [
      { key: 'contratti', href: '/contratti', label: 'Contratti', Icon: ContractIcon },
      { key: 'abbonamenti', href: '/abbonamenti', label: 'Abbonamenti', Icon: RepeatIcon },
      { key: 'f24', href: '/f24', label: 'F24', Icon: TaxIcon },
      { key: 'fatture', href: '/fatture', label: 'Fatture', Icon: InvoiceIcon },
      { key: 'provvigioni', href: '/provvigioni', label: 'Provvigioni', Icon: CommissionIcon },
    ],
  },
];

/** Tutte le voci principali, nell'ordine della barra laterale. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

/** Voce di servizio, separata in fondo alla barra laterale. */
export const SERVICE_ITEM: NavItem = { key: 'impostazioni', href: '/impostazioni', label: 'Impostazioni', Icon: SettingsIcon };

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      href={item.href}
      className="nav-link"
      aria-label={item.label}
      title={item.label}
      aria-current={active ? 'page' : undefined}
    >
      <item.Icon size={26} />
    </Link>
  );
}

/**
 * Scorciatoie della barra in basso: riquadri colorati come nel riferimento. Sono cinque, non tutte le voci:
 * con otto riquadri la barra non sta in uno schermo di 380 px. Restano quelle d'uso quotidiano (Home, Clienti,
 * CRM, Calendario, Scadenze); Fornitori, Fatture e Impostazioni sono nella barra laterale.
 */
const DOCK: ReadonlyArray<{ href: string; label: string; tone: Tone; icon: ReactNode }> = [
  { href: '/', label: 'Home', tone: 'blue', icon: <HomeIcon size={26} /> },
  { href: '/clienti', label: 'Clienti', tone: 'violet', icon: <ClientsIcon size={26} /> },
  { href: '/crm', label: 'CRM', tone: 'pink', icon: <FunnelIcon size={26} /> },
  { href: '/calendario', label: 'Calendario', tone: 'blue', icon: <TodayTile /> },
  { href: '/scadenze', label: 'Scadenze', tone: 'orange', icon: <DeadlineIcon size={26} /> },
];

function Dock() {
  return (
    <nav className="dock" aria-label="Scorciatoie">
      {DOCK.map((item) => (
        <Link key={item.label} href={item.href} className="dock-link" aria-label={item.label} title={item.label}>
          {item.label === 'Calendario' ? item.icon : <IconTile tone={item.tone} size="lg">{item.icon}</IconTile>}
        </Link>
      ))}
    </nav>
  );
}

interface ShellProps {
  active: Section;
  /** Intestazione della pagina (saluto e ora). */
  header: ReactNode;
  /** In fondo alla barra laterale, sotto la voce di servizio (per esempio l'uscita). */
  sidebarFooter?: ReactNode;
  /** Avviso sopra l'intestazione (per esempio "Dati dimostrativi"). */
  banner?: ReactNode;
  /**
   * Fascia dell'arresto di emergenza, letta dall'API a ogni caricamento: c'è in ogni pagina riservata. Si toglie solo
   * nell'anteprima dello stile, che non chiama l'API.
   */
  stopNotice?: boolean;
  children: ReactNode;
}

export function DashboardShell({ active, header, sidebarFooter, banner, stopNotice = true, children }: ShellProps) {
  return (
    <div className="shell">
      <a className="skip-link" href="#contenuto">
        Vai al contenuto
      </a>
      <aside className="sidebar">
        <span className="sidebar-brand" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <nav className="sidebar-panel" aria-label="Sezioni">
          <div className="sidebar-groups">
            {NAV_GROUPS.map((group) => (
              <ul key={group.label} className="sidebar-list sidebar-group" aria-label={group.label}>
                {group.items.map((item) => (
                  <li key={item.key}>
                    <NavLink item={item} active={item.key === active} />
                  </li>
                ))}
              </ul>
            ))}
          </div>
          <ul className="sidebar-list sidebar-service">
            <li>
              <NavLink item={SERVICE_ITEM} active={active === SERVICE_ITEM.key} />
            </li>
            {sidebarFooter !== undefined && <li>{sidebarFooter}</li>}
          </ul>
        </nav>
      </aside>
      <div className="shell-main">
        {stopNotice && <EmergencyStopNotice />}
        {banner}
        {header}
        <main id="contenuto" className="shell-content">
          {children}
        </main>
        <Dock />
      </div>
    </div>
  );
}
