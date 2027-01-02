// Anteprima dello stile: la struttura della dashboard, i blocchi della Home e tutti i componenti con dati inventati,
// per confrontarla affiancata con docs/design/riferimento-dashboard-chiaro.png.
// Solo in sviluppo: in produzione risponde 404. È raggiungibile senza accesso (vedi proxy.ts)
// e non chiama l'API: nessun dato vero compare qui.
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Illustration } from '../../components/illustration';
import { HomeGreeting } from '../../components/live-header';
import { type DayMark, MiniCalendar } from '../../components/mini-calendar';
import { DashboardShell } from '../../components/shell';
import { WeekStrip } from '../../components/week-strip';
import {
  CalendarIcon,
  ClientsIcon,
  ClockIcon,
  ContractIcon,
  DeadlineIcon,
  EuroIcon,
  InvoiceIcon,
  LogoutIcon,
  MailIcon,
  NoteIcon,
  PlusIcon,
  StampIcon,
  TaxIcon,
} from '../../components/icons';
import { Button, buttonClass, Card, CheckRow, EmptyState, IconTile, ItemRow, List, Pill, Ring, Segmented } from '../../components/ui';
import { isoDate, zonedParts } from '../../lib/calendar';
import { AccountingPreview } from './accounting-preview';
import { BankPreview } from './bank-preview';
import { PaymentMatchPreview } from './payment-match-preview';
import { FicEmailPreview } from './fic-email-preview';
import { FicPaymentPreview } from './fic-payment-preview';
import { ExpensePreview } from './expense-preview';
import { ManagementAccountsPreview } from './management-accounts-preview';
import { ComparisonPreview } from './comparison-preview';
import { CommercialChainPreview } from './commercial-chain-preview';
import { CrmPreview } from './crm-preview';
import { GatesPreview } from './gates-preview';
import { GateGuidePreview } from './gate-guide-preview';
import { GoNoGoPreview } from './go-no-go-preview';
import { AccessBoundaryPreview } from './access-boundary-preview';
import { AgentBudgetPreview } from './agent-budget-preview';
import { GovernancePreview } from './governance-preview';
import { InvoicePreview } from './invoice-preview';
import { LiveStatusPreview } from './live-status-preview';
import { ModelCallsPreview } from './model-calls-preview';
import { ModelsPreview } from './models-preview';
import { OutcomePreview } from './outcome-preview';
import { ActionsPreview } from './actions-preview';
import { AgentCostPreview } from './agent-cost-preview';
import { ClaimReviewsPreview } from './ceo-claims-preview';
import { InitiativesPreview } from './initiatives-preview';
import { DelegationsPreview } from './delegations-preview';
import { TasksPreview } from './tasks-preview';
import { ClosurePreview } from './closure-preview';
import { QuestionsPreview } from './questions-preview';
import { ConversationPreview } from './conversation-preview';
import { SubtasksPreview } from './subtasks-preview';
import { TeamPreview } from './team-preview';
import { BackupPreview } from './backup-preview';
import { BankCoveragePreview } from './bank-coverage-preview';
import { SystemSleepPreview } from './system-sleep-preview';
import { ConnectionsPreview } from './connections-preview';
import { WorkerStatusPreview } from './worker-status-preview';
import { NotificationsPreview } from './notifications-preview';
import { RetentionPreview } from './retention-preview';
import { InterruptedWorkPreview } from './interrupted-work-preview';
import { ReportsPreview } from './reports-preview';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Anteprima dello stile · Iconweave OS', robots: { index: false } };

const TASKS: ReadonlyArray<{ title: string; when: string; kind: string; pill: 'danger' | 'orange' | 'accent'; state: string; side: string }> = [
  { title: 'F24 IVA di ottobre (demo)', when: '16 novembre 2026', kind: 'F24', pill: 'danger', state: 'Scaduta', side: '€ 1.840,00' },
  { title: 'Rinnovo hosting (demo)', when: '18 novembre 2026', kind: 'Rinnovo abbonamento', pill: 'orange', state: 'In scadenza', side: 'Fornitore Demo Srl' },
  { title: 'Rata fattura 42/2026 (demo)', when: '20 novembre 2026', kind: 'Incasso fattura', pill: 'accent', state: 'Aperta', side: '€ 1.220,00' },
];

export default function StylePreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();

  // Giorni segnati, relativi a oggi: solo dimostrativi.
  const today = zonedParts(new Date());
  const marks: DayMark[] = [
    { iso: isoDate({ ...today, day: Math.min(today.day + 2, 28) }), tone: 'due', label: '1 scadenza in scadenza (demo)' },
    { iso: isoDate({ ...today, day: Math.max(today.day - 1, 1) }), tone: 'overdue', label: '1 scadenza scaduta (demo)' },
    { iso: isoDate({ ...today, day: Math.min(today.day + 4, 28) }), tone: 'open', label: '1 scadenza aperta (demo)' },
  ];

  return (
    <DashboardShell
      active="home"
      stopNotice={false}
      banner={
        <p className="demo-banner" role="note">
          <strong>Dati dimostrativi</strong>
          <span>Pagina di confronto dello stile, solo in sviluppo: nomi, importi e scadenze sono inventati.</span>
        </p>
      }
      header={null}
      sidebarFooter={
        <button type="button" className={`${buttonClass('secondary')} topbar-light`} disabled>
          Esci
          <span className="topbar-light-chip" aria-hidden="true">
            <LogoutIcon size={17} />
          </span>
        </button>
      }
    >
      <div className="home">
        <div className="home-grid">
          <section className="home-hero" aria-label="Saluto">
            <HomeGreeting name="Marco" />
            <p className="home-intro">Clienti, scadenze, fatture e pagamenti di Azienda Demo in un posto solo (demo).</p>
          </section>
          <div className="home-tiles">
            <details className="home-new">
              <summary className="home-new-face">
                <span className="home-new-plus" aria-hidden="true"><PlusIcon size={15} /></span>
                <span className="home-new-label">Nuovo</span>
              </summary>
              <ul className="home-new-menu" aria-label="Inserisci">
                <li><Link href="/anteprima-stile"><span>Lead<small>Un contatto commerciale arrivato</small></span></Link></li>
                <li><Link href="/anteprima-stile"><span>Cliente<small>Anagrafica con referenti</small></span></Link></li>
              </ul>
            </details>
            {(['scadenze', 'fatture', 'crm'] as const).map((name, index) => (
              <Link key={name} href="/anteprima-stile" className="home-tile">
                <Illustration name={name} className="home-tile-art" />
                <span className="home-tile-title">{['Scadenze', 'Fatture', 'CRM'][index]}</span>
                <span className="home-tile-text">{['5 aperte, 1 scaduta', '3 emesse da incassare', '2 lead da qualificare, 1 trattativa'][index]} (demo)</span>
              </Link>
            ))}
          </div>

          <section className="ui-card home-card home-watch">
            <header className="ui-card-head"><h2 className="ui-card-title">Da guardare</h2></header>
            <ul className="watch-list">
              <li className="watch-item">
                <span className="watch-title"><Link href="/anteprima-stile">Richieste di consenso</Link><span className="watch-dot watch-dot-warning" aria-hidden="true" /></span>
                <span className="watch-detail">2 richieste attendono la tua decisione (demo)</span>
                <span className="watch-meta"><span><StampIcon size={13} /> Invio di una email</span><span><ClockIcon size={13} /> 14/11/2026, 09:30</span></span>
              </li>
              <li className="watch-item">
                <span className="watch-title"><Link href="/anteprima-stile">Candidati dalla posta</Link><span className="watch-dot" aria-hidden="true" /></span>
                <span className="watch-detail">3 candidati da accettare o scartare (demo)</span>
                <span className="watch-meta"><span><MailIcon size={13} /> Ultimo arrivato 14/11/2026, 08:12</span></span>
              </li>
            </ul>
          </section>

          <section className="ui-card home-card home-crm">
            <header className="ui-card-head"><h2 className="ui-card-title">CRM</h2><Link href="/anteprima-stile" className="home-head-link">Apri il CRM</Link></header>
            <ul className="crm-items">
              <li className="crm-item">
                <span className="crm-item-top"><span className="crm-item-kind">Trattativa</span><span className="crm-item-source">Rossi Impianti Srl (demo)</span></span>
                <span className="crm-item-main"><Link href="/anteprima-stile" className="crm-item-title">Gestionale per il magazzino</Link><Pill tone="high">Offerta inviata</Pill></span>
                <span className="crm-item-foot"><span className="crm-chip">€ 12.400,00</span><span>Chiusura prevista 30/11/2026</span></span>
              </li>
            </ul>
            <p className="crm-counts">2 lead da qualificare · 1 trattativa aperta</p>
            <Link href="/anteprima-stile" className="home-add"><span className="home-add-plus" aria-hidden="true"><PlusIcon size={16} /></span>Nuovo lead</Link>
          </section>

          <section className="ui-card home-card home-week" aria-label="Calendario">
            <WeekStrip marks={marks} />
            <ul className="agenda-groups">
              <li>
                <p className="agenda-when"><span>16 novembre 2026</span></p>
                <ul className="ui-list agenda-groups">
                  <li className="agenda-row">
                    <span className="agenda-icon" aria-hidden="true"><TaxIcon size={17} /></span>
                    <span className="agenda-row-text"><span className="agenda-row-title">F24 IVA di ottobre (demo)</span><span className="agenda-row-detail">F24</span></span>
                  </li>
                </ul>
              </li>
              <li>
                <p className="agenda-when"><span>18 novembre 2026</span></p>
                <ul className="ui-list agenda-groups">
                  <li className="agenda-row">
                    <span className="agenda-icon" aria-hidden="true"><ContractIcon size={17} /></span>
                    <span className="agenda-row-text"><span className="agenda-row-title">Rinnovo hosting (demo)</span><span className="agenda-row-detail">Rinnovo abbonamento · Fornitore Demo Srl</span></span>
                  </li>
                </ul>
              </li>
            </ul>
          </section>

          <section className="ui-card home-card home-tasks">
            <header className="ui-card-head">
              <h2 className="ui-card-title">Scadenze</h2>
              <span className="ui-page-meta"><Pill tone="danger">1 scaduta</Pill><Pill tone="orange">2 in scadenza</Pill></span>
            </header>
            <ul className="task-list">
              {TASKS.map((task) => (
                <li key={task.title} className="task-row">
                  <span className="task-main"><span className="task-title">{task.title}</span><span className="task-sub">{task.when}</span></span>
                  <span className="task-col"><span className="task-label">Tipo</span><span className="task-value">{task.kind}</span></span>
                  <Pill tone={task.pill}>{task.state}</Pill>
                  <span className="task-side">{task.side}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="home-approvals" aria-label="Approvazioni (demo)">
            <Illustration name="approvazioni" className="home-approvals-art" tone="on-base" />
            <h2 className="home-approvals-title">Approvazioni</h2>
            <p className="home-approvals-text">2 richieste di consenso attendono la tua decisione (demo).</p>
            <Button variant="dark" size="sm">Apri le approvazioni</Button>
          </section>

          <div className="home-side">
            <div className="home-rings">
              <section className="ui-card ring-card">
                <div className="ring-top">
                  <Ring size="sm" value={0.9} label="90%" caption="18 pagate su 20 (demo)" />
                  <span className="ring-heading"><span className="ring-kicker ring-kicker-success">Emesse</span><span className="ring-title">Fatture emesse</span></span>
                </div>
                <span className="ring-facts"><span>Pagate 18 su 20</span><span>2 da incassare</span></span>
              </section>
              <section className="ui-card ring-card">
                <div className="ring-top">
                  <Ring size="sm" value={0.65} label="65%" caption="13 pagate su 20 (demo)" tone="warning" />
                  <span className="ring-heading"><span className="ring-kicker ring-kicker-warning">Ricevute</span><span className="ring-title">Fatture ricevute</span></span>
                </div>
                <span className="ring-facts"><span>Pagate 13 su 20</span><span>7 da pagare</span></span>
              </section>
            </div>
            <section className="ui-card home-card">
              <header className="ui-card-head"><h2 className="ui-card-title">Rinnovo hosting (demo)</h2><span className="home-head-link">Nello scadenzario</span></header>
              <p className="next-when"><span className="watch-dot" aria-hidden="true" />18 novembre 2026 · Tra 4 giorni</p>
              <div className="next-body">
                <p className="next-text">Rinnovo abbonamento · Fornitore Demo Srl · € 240,00</p>
                <div className="next-actions"><Button variant="secondary" size="sm">Apri l&apos;origine</Button><Button size="sm">Chiudi</Button></div>
              </div>
            </section>
          </div>
        </div>

        <div className="grid">
          <Card title="Componenti" className="span-6">
            <div className="sampler">
              <div className="sampler-row">
                <Button>Di base</Button>
                <Button variant="secondary">Chiaro</Button>
                <Button variant="dark">Scuro</Button>
                <Button variant="ghost">Discreto</Button>
                <Button variant="danger">Grave</Button>
                <Button disabled>Disattivato</Button>
              </div>
              <div className="sampler-row">
                <Pill tone="high">Alta</Pill>
                <Pill tone="medium">Media</Pill>
                <Pill tone="low">Bassa</Pill>
                <Pill tone="success">Pagata</Pill>
                <Pill tone="warning">In attesa</Pill>
                <Pill tone="orange">In scadenza</Pill>
                <Pill tone="danger">Scaduta</Pill>
                <Pill tone="accent">Bozza</Pill>
                <Pill>Archiviata</Pill>
              </div>
              <div className="sampler-row">
                <IconTile tone="base"><NoteIcon size={22} /></IconTile>
                <IconTile tone="blue"><ClientsIcon size={22} /></IconTile>
                <IconTile tone="orange"><DeadlineIcon size={22} /></IconTile>
                <IconTile tone="green"><EuroIcon size={22} /></IconTile>
                <IconTile tone="pink"><InvoiceIcon size={22} /></IconTile>
              </div>
              <Segmented label="Filtro dimostrativo" items={['Tutte', 'Oggi', 'Prossime']} active="Tutte" />
              <EmptyState icon={<CalendarIcon size={24} />} title="Nessuna scadenza">
                Esempio di stato vuoto: dice che cosa manca e da dove arriverà.
              </EmptyState>
            </div>
          </Card>

          <Card title="Calendario del mese e anello" className="span-6">
            <MiniCalendar marks={marks} />
            <Ring value={0.67} label="67%" caption="Esempio (demo)" />
          </Card>

          <Card title="Elenchi" className="span-12">
            <List label="Righe dimostrative">
              <CheckRow label="Casella rotonda (demo)" meta="Oggi" defaultChecked />
              <ItemRow icon={<IconTile tone="green"><EuroIcon size={20} /></IconTile>} title="Riga con riquadro icona (demo)" detail="Dettaglio della riga" trailing={<Pill tone="success">Pagata</Pill>} />
            </List>
          </Card>

          <AccountingPreview />
          <InvoicePreview />
          <FicEmailPreview />
          <BankPreview />
          <PaymentMatchPreview />
          <FicPaymentPreview />
          <ExpensePreview />
          <ManagementAccountsPreview />
          <CrmPreview />
          <CommercialChainPreview />
          <GovernancePreview />
          <AccessBoundaryPreview />
          <ActionsPreview />
          <ModelsPreview />
          <AgentBudgetPreview />
          <ModelCallsPreview />
          <ReportsPreview />
          <ComparisonPreview />
          <OutcomePreview />
          <AgentCostPreview />
          <ClaimReviewsPreview />
          <InitiativesPreview />
          <TasksPreview />
          <ConversationPreview />
          <ClosurePreview />
          <QuestionsPreview />
          <SubtasksPreview />
          <TeamPreview />
          <DelegationsPreview />
          <BackupPreview />
          <NotificationsPreview />
          <ConnectionsPreview />
          <WorkerStatusPreview />
          <SystemSleepPreview />
          <BankCoveragePreview />
          <RetentionPreview />
          <InterruptedWorkPreview />
          <GatesPreview />
          <GoNoGoPreview />
          <GateGuidePreview />
          <LiveStatusPreview />
        </div>
      </div>
    </DashboardShell>
  );
}
