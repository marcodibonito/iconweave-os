// Struttura della dashboard: barra laterale a sole icone, intestazione, contenuto, barra in basso.
import type { ListResponse } from '@iconweave/contracts';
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
  MailIcon,
  RepeatIcon,
  SettingsIcon,
  StampIcon,
  SupplierIcon,
  TaxIcon,
} from './icons';
import { EmergencyStopNotice } from './governance';
import { TodayTile } from './live-header';
import { IconTile, type Tone } from './ui';
import { apiGet } from '../lib/api-data';

export type Section =
  | 'home'
  | 'calendario'
  | 'scadenze'
  | 'posta'
  | 'approvazioni'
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
  /**
   * Conteggio da mostrare sull'icona, letto dall'API (solo dati veri): ciò che aspetta il proprietario. Indirizzo
   * dell'elenco con `limit=1` (basta il totale) e nome della cosa contata, al singolare e al plurale. Con `field`
   * l'indirizzo è un riepilogo e il numero è quel suo campo (per esempio `pending` di `/approvals/summary`).
   */
  count?: { path: string; one: string; many: string; field?: string };
}

/**
 * Voci principali in tre gruppi, separati da una linea sottile nella barra laterale:
 * - la giornata: Home, Scadenze (la pagina aperta più spesso), Calendario, Posta (candidati lead da decidere),
 *   Approvazioni (richieste di consenso sulle azioni L2 in attesa della decisione);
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
      {
        key: 'posta',
        href: '/posta',
        label: 'Posta',
        Icon: MailIcon,
        count: { path: '/mail/candidates?status=pending&limit=1', one: 'candidato in attesa', many: 'candidati in attesa' },
      },
      {
        key: 'approvazioni',
        href: '/approvazioni',
        label: 'Approvazioni',
        Icon: StampIcon,
        count: { path: '/approvals/summary', field: 'pending', one: 'richiesta in attesa', many: 'richieste in attesa' },
      },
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
      {
        key: 'f24',
        href: '/f24',
        label: 'F24',
        Icon: TaxIcon,
        count: { path: '/tax-payments?status=draft&limit=1', one: 'bozza da confermare', many: 'bozze da confermare' },
      },
      { key: 'fatture', href: '/fatture', label: 'Fatture', Icon: InvoiceIcon },
      { key: 'provvigioni', href: '/provvigioni', label: 'Provvigioni', Icon: CommissionIcon },
    ],
  },
];

/** Tutte le voci principali, nell'ordine della barra laterale. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

/**
 * Voce di servizio, separata in fondo alla barra laterale. Il numero sono le azioni con esito incerto del registro
 * (da chiarire con una verifica o con la chiusura a mano).
 */
export const SERVICE_ITEM: NavItem & { count: NonNullable<NavItem['count']> } = {
  key: 'impostazioni',
  href: '/impostazioni',
  label: 'Impostazioni',
  Icon: SettingsIcon,
  count: { path: '/ledger/summary', field: 'uncertain', one: 'azione con esito incerto', many: 'azioni con esito incerto' },
};

function NavLink({ item, active, count = 0 }: { item: NavItem; active: boolean; count?: number }) {
  const label = count > 0 && item.count ? `${item.label}: ${count} ${count === 1 ? item.count.one : item.count.many}` : item.label;
  return (
    <Link href={item.href} className="nav-link" aria-label={label} title={label} aria-current={active ? 'page' : undefined}>
      <item.Icon size={26} />
      {count > 0 && (
        <span className="nav-badge" aria-hidden="true">
          {count > 99 ? '99+' : count}
        </span>
      )}
    </Link>
  );
}

/** Voce con il conteggio letto dall'API; se la lettura non riesce, la voce resta senza numero (mai uno inventato). */
async function CountedNavLink({ item, active }: { item: NavItem & { count: NonNullable<NavItem['count']> }; active: boolean }) {
  const result = await apiGet<ListResponse<unknown> | Record<string, unknown>>(item.count.path);
  const value = result.kind === 'ok' ? (result.data as Record<string, unknown>)[item.count.field ?? 'total'] : 0;
  return <NavLink item={item} active={active} count={typeof value === 'number' ? value : 0} />;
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
   * nell'anteprima dello stile, che non chiama l'API (lì mancano anche i conteggi sulle voci).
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
                    {item.count && stopNotice ? (
                      <CountedNavLink item={{ ...item, count: item.count }} active={item.key === active} />
                    ) : (
                      <NavLink item={item} active={item.key === active} />
                    )}
                  </li>
                ))}
              </ul>
            ))}
          </div>
          <ul className="sidebar-list sidebar-service">
            <li>
              {stopNotice ? (
                <CountedNavLink item={SERVICE_ITEM} active={active === SERVICE_ITEM.key} />
              ) : (
                <NavLink item={SERVICE_ITEM} active={active === SERVICE_ITEM.key} />
              )}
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
