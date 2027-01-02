// Struttura della dashboard come il riferimento chiaro: sfondo tenue, grande pannello chiaro, a sinistra la fascia
// verde, dritta e a tutta altezza, in tre zone: il logo in cima, al centro le icone del gruppo scelto, in fondo le
// Impostazioni; in alto le schede dei tre gruppi, la ricerca, la campanella, un pulsante chiaro e uno scuro. Sul
// telefono la fascia diventa la barra in basso, senza le Impostazioni, che lì tornano nell'intestazione.
import type { ListResponse, ThemeSettingsResponse } from '@iconweave/contracts';
import Link from 'next/link';
import type { ComponentType, ReactNode } from 'react';
import {
  BellIcon,
  CalendarIcon,
  ChartIcon,
  ClientsIcon,
  BalanceSheetIcon,
  BankIcon,
  ExpenseIcon,
  CommissionIcon,
  ContractIcon,
  DeadlineIcon,
  FunnelIcon,
  HomeIcon,
  InvoiceIcon,
  MailIcon,
  PlusIcon,
  RepeatIcon,
  InitiativeIcon,
  TaskIcon,
  TeamIcon,
  ReportIcon,
  SearchIcon,
  SettingsIcon,
  StampIcon,
  SupplierIcon,
  TaxIcon,
} from './icons';
import { EmergencyStopNotice } from './governance';
import { LiveStatus, LiveUpdatesProvider } from './live-updates';
import { SidebarLogo } from './sidebar-logo';
import { WorkerStatusNotice } from './worker-status';
import { buttonClass } from './ui';
import { apiGet } from '../lib/api-data';
import { getThemeSettings } from '../lib/theme-data';
import { themeOverrides, themeStyleText } from '../lib/theme-style';

export type Section =
  | 'home'
  | 'calendario'
  | 'scadenze'
  | 'posta'
  | 'approvazioni'
  | 'rapporti'
  | 'iniziative'
  | 'compiti'
  | 'squadra'
  | 'clienti'
  | 'fornitori'
  | 'crm'
  | 'contratti'
  | 'abbonamenti'
  | 'f24'
  | 'fatture'
  | 'provvigioni'
  | 'banca'
  | 'spese'
  | 'bilancio'
  | 'amministrazione'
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

interface NavGroup {
  label: string;
  /** Pagina aperta dalla scheda del gruppo nell'intestazione. */
  href: string;
  Icon: ComponentType<{ size?: number }>;
  items: readonly NavItem[];
}

/**
 * Voci principali in tre gruppi: sono le schede dell'intestazione (nel riferimento «Dashboard / Workflows /
 * Integrations»); la scheda attiva decide quali icone mostra la fascia laterale.
 * - la giornata: Home, Scadenze, Calendario, Posta (candidati lead da decidere), Approvazioni (consensi L2 in attesa),
 *   Rapporti degli agenti (oggi il rapporto tecnico del CTO, chiesto e letto dal proprietario: è lavoro di ogni giorno,
 *   non un'impostazione; la sesta voce, come nel gruppo Amministrazione);
 * - le persone con cui si lavora: Clienti, Fornitori, CRM;
 * - i documenti che impegnano l'azienda: Cruscotto dell'amministrazione (numeri dall'API), Contratti, Abbonamenti, F24,
 *   Fatture, Provvigioni degli agenti di vendita, Banca (conti ed estratti conto caricati dal proprietario), Spese (fatture
 *   ricevute, uscite senza fattura classificate dal proprietario e spese a mano, in un solo elenco), Bilancio gestionale
 *   (competenza, cassa, saldi, crediti e debiti dell'anno, calcolati dall'API).
 */
export const NAV_GROUPS: readonly NavGroup[] = [
  {
    label: 'Giornata',
    href: '/',
    Icon: HomeIcon,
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
      { key: 'rapporti', href: '/rapporti', label: 'Rapporti', Icon: ReportIcon },
      { key: 'iniziative', href: '/iniziative', label: 'Iniziative', Icon: InitiativeIcon },
      {
        key: 'compiti',
        href: '/compiti',
        label: 'Compiti',
        Icon: TaskIcon,
        count: { path: '/tasks/summary', field: 'proposed', one: 'compito proposto dal CEO', many: 'compiti proposti dal CEO' },
      },
      { key: 'squadra', href: '/squadra', label: 'Squadra', Icon: TeamIcon },
    ],
  },
  {
    label: 'Anagrafiche e vendite',
    href: '/clienti',
    Icon: ClientsIcon,
    items: [
      { key: 'clienti', href: '/clienti', label: 'Clienti', Icon: ClientsIcon },
      { key: 'fornitori', href: '/fornitori', label: 'Fornitori', Icon: SupplierIcon },
      { key: 'crm', href: '/crm', label: 'CRM', Icon: FunnelIcon },
    ],
  },
  {
    label: 'Amministrazione',
    href: '/amministrazione',
    Icon: InvoiceIcon,
    items: [
      { key: 'amministrazione', href: '/amministrazione', label: 'Cruscotto', Icon: ChartIcon },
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
      { key: 'banca', href: '/banca', label: 'Banca', Icon: BankIcon },
      { key: 'spese', href: '/spese', label: 'Spese', Icon: ExpenseIcon },
      { key: 'bilancio', href: '/bilancio', label: 'Bilancio', Icon: BalanceSheetIcon },
    ],
  },
];

/** Tutte le voci principali, nell'ordine dei gruppi. */
export const NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

/**
 * Voce di servizio: l'ingranaggio in fondo alla fascia laterale (sul telefono nell'intestazione). Il numero sono le
 * azioni con esito incerto del registro (da chiarire con una verifica o con la chiusura a mano).
 */
export const SERVICE_ITEM: NavItem & { count: NonNullable<NavItem['count']> } = {
  key: 'impostazioni',
  href: '/impostazioni',
  label: 'Impostazioni',
  Icon: SettingsIcon,
  count: { path: '/ledger/summary', field: 'uncertain', one: 'azione con esito incerto', many: 'azioni con esito incerto' },
};

/** Il gruppo di una sezione; le Impostazioni, fuori dai gruppi, mostrano le icone della giornata. */
export function groupOf(section: Section): NavGroup {
  return NAV_GROUPS.find((group) => group.items.some((item) => item.key === section)) ?? (NAV_GROUPS[0] as NavGroup);
}

type Counts = Partial<Record<Section, number>>;

/** Conteggi letti dall'API, uno per voce che ne ha; se una lettura non riesce, la voce resta senza numero. */
async function readCounts(): Promise<Counts> {
  const counted = [...NAV_ITEMS, SERVICE_ITEM].filter((item): item is NavItem & { count: NonNullable<NavItem['count']> } => item.count !== undefined);
  const values = await Promise.all(
    counted.map(async (item) => {
      const result = await apiGet<ListResponse<unknown> | Record<string, unknown>>(item.count.path);
      const value = result.kind === 'ok' ? (result.data as Record<string, unknown>)[item.count.field ?? 'total'] : 0;
      return [item.key, typeof value === 'number' ? value : 0] as const;
    }),
  );
  return Object.fromEntries(values);
}

const badgeText = (count: number): string => (count > 99 ? '99+' : String(count));

function countedLabel(item: NavItem, count: number): string {
  return count > 0 && item.count ? `${item.label}: ${count} ${count === 1 ? item.count.one : item.count.many}` : item.label;
}

function NavLink({ item, active, count = 0 }: { item: NavItem; active: boolean; count?: number }) {
  const label = countedLabel(item, count);
  return (
    <Link href={item.href} className="nav-link" aria-label={label} title={label} aria-current={active ? 'page' : undefined}>
      <item.Icon size={24} />
      {count > 0 && (
        <span className="nav-badge" aria-hidden="true">
          {badgeText(count)}
        </span>
      )}
    </Link>
  );
}

/**
 * Impostazioni in fondo alla fascia laterale, fuori dal <nav> delle sezioni: stessa forma, bersaglio e conteggio delle
 * voci, stesso nome accessibile dell'ingranaggio che sul telefono sta nell'intestazione.
 */
export function SidebarService({ active, count }: { active: boolean; count: number }) {
  return (
    <div className="sidebar-service">
      <NavLink item={SERVICE_ITEM} active={active} count={count} />
    </div>
  );
}

function GroupTab({ group, active, counts }: { group: NavGroup; active: boolean; counts: Counts }) {
  const waiting = group.items.reduce((sum, item) => sum + (counts[item.key] ?? 0), 0);
  const label = waiting > 0 ? `${group.label}: ${waiting} ${waiting === 1 ? 'cosa in attesa' : 'cose in attesa'}` : group.label;
  return (
    <Link href={group.href} className="topbar-tab" aria-current={active ? 'true' : undefined} aria-label={label} title={label}>
      <group.Icon size={17} />
      <span aria-hidden="true">{group.label}</span>
      {waiting > 0 && (
        <span className="topbar-count" aria-hidden="true">
          {badgeText(waiting)}
        </span>
      )}
    </Link>
  );
}

interface ShellProps {
  active: Section;
  /** Intestazione della pagina (titolo, ritorno, azioni). Nella Home il saluto sta nella griglia. */
  header: ReactNode;
  /** Pulsante chiaro dell'intestazione, accanto a «Nuovo lead»: l'uscita (il nome è storico, non sta nella fascia). */
  sidebarFooter?: ReactNode;
  /** Avviso sopra l'intestazione (per esempio "Dati dimostrativi"). */
  banner?: ReactNode;
  /**
   * Fasce dell'arresto di emergenza e del worker fermo e conteggi sulle voci, letti dall'API a ogni caricamento: ci sono in ogni pagina
   * riservata. Si tolgono solo nell'anteprima dello stile, che non chiama l'API.
   */
  stopNotice?: boolean;
  children: ReactNode;
}

export async function DashboardShell({ active, header, sidebarFooter, banner, stopNotice = true, children }: ShellProps) {
  // Conteggi e tema in parallelo; senza le letture dell'API (anteprima dello stile) niente conteggi e vale il verde.
  const [counts, theme]: [Counts, ThemeSettingsResponse | null] = stopNotice ? await Promise.all([readCounts(), getThemeSettings()]) : [{}, null];
  // Variabili del tema scelto sopra quelle di :root: il testo nasce solo da `themeStyleText`, che ammette nomi
  // dell'elenco e valori #rrggbb; per il verde (o con un errore) è vuoto e vale il foglio di stile.
  const themeStyle = themeStyleText(themeOverrides(theme));
  const group = groupOf(active);
  const groupActive = active !== 'impostazioni';
  const waiting = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const uncertain = counts.impostazioni ?? 0;
  const settingsLabel = countedLabel(SERVICE_ITEM, uncertain);
  const bellLabel = waiting > 0 ? `Da guardare: ${waiting} ${waiting === 1 ? 'cosa in attesa' : 'cose in attesa'}` : 'Da guardare';
  const shell = (
    <div className="shell">
      {themeStyle !== '' && <style>{themeStyle}</style>}
      <a className="skip-link" href="#contenuto">
        Vai al contenuto
      </a>
      <div className="panel">
        {/*
         * La fascia è un contenitore in tre zone: il logo (verso la Home) in cima, la navigazione delle sezioni del
         * gruppo al centro, le Impostazioni in fondo. Logo e Impostazioni stanno fuori dal <nav>: i lettori di schermo
         * contano tra le voci del gruppo solo le sezioni, e trovano le Impostazioni subito dopo, come semplice
         * collegamento. Sul telefono il blocco delle Impostazioni è nascosto (display: none) e compare quello
         * dell'intestazione: a ogni larghezza ce n'è uno solo.
         */}
        <div className="sidebar">
          <SidebarLogo />
          <nav className="sidebar-nav" aria-label={`Sezioni: ${group.label}`}>
            <ul className="sidebar-list">
              {group.items.map((item) => (
                <li key={item.key}>
                  <NavLink item={item} active={item.key === active} count={counts[item.key] ?? 0} />
                </li>
              ))}
            </ul>
          </nav>
          <SidebarService active={active === 'impostazioni'} count={uncertain} />
        </div>
        <div className="shell-main">
          <header className="topbar">
            <nav aria-label="Gruppi">
              <ul className="topbar-tabs">
                {NAV_GROUPS.map((item) => (
                  <li key={item.label}>
                    <GroupTab group={item} active={groupActive && item === group} counts={counts} />
                  </li>
                ))}
              </ul>
            </nav>
            {/* La ricerca vera che esiste: tra i clienti (nome, partita IVA, codice fiscale, email). */}
            <form className="topbar-search" action="/clienti" method="get" role="search">
              <label className="sr-only" htmlFor="cerca-clienti">
                Cerca tra i clienti
              </label>
              <SearchIcon size={17} />
              <input id="cerca-clienti" className="ui-input" type="search" name="q" placeholder="Cerca un cliente…" maxLength={200} />
            </form>
            <div className="topbar-tools">
              {/* Stato degli aggiornamenti in tempo reale (solo nelle pagine riservate, con il flusso aperto). */}
              <LiveStatus />
              <Link href="/#da-guardare" className="topbar-icon" aria-label={bellLabel} title={bellLabel}>
                <BellIcon size={21} />
                {waiting > 0 && (
                  <span className="nav-badge" aria-hidden="true">
                    {badgeText(waiting)}
                  </span>
                )}
              </Link>
              {/* Solo sul telefono (sotto 760px): sugli schermi più larghi le Impostazioni stanno in fondo alla fascia. */}
              <Link
                href={SERVICE_ITEM.href}
                className="topbar-icon topbar-settings"
                aria-label={settingsLabel}
                title={settingsLabel}
                aria-current={active === 'impostazioni' ? 'page' : undefined}
              >
                <SettingsIcon size={21} />
                {uncertain > 0 && (
                  <span className="nav-badge" aria-hidden="true">
                    {badgeText(uncertain)}
                  </span>
                )}
              </Link>
              <div className="topbar-buttons">
                {sidebarFooter}
                <Link href="/crm/lead/nuovo" className={buttonClass('dark')}>
                  <PlusIcon size={16} /> Nuovo lead
                </Link>
              </div>
            </div>
          </header>
          {stopNotice && <EmergencyStopNotice />}
          {stopNotice && <WorkerStatusNotice />}
          {banner}
          {header}
          <main id="contenuto" className="shell-content">
            {children}
          </main>
        </div>
      </div>
    </div>
  );
  // Aggiornamenti in tempo reale: un solo flusso per scheda, con gli argomenti dei numeri sulle icone, della fascia
  // dell'arresto e di «Da guardare»; le pagine aggiungono i loro con <LiveTopics>. L'anteprima dello stile (senza API)
  // non apre il flusso.
  return stopNotice ? <LiveUpdatesProvider>{shell}</LiveUpdatesProvider> : shell;
}
