// Anteprima dello stile: tutta la struttura della dashboard e tutti i componenti con dati inventati,
// per confrontarla affiancata con docs/design/riferimento-dashboard.webp.
// Solo in sviluppo: in produzione risponde 404. È raggiungibile senza accesso (vedi proxy.ts)
// e non chiama l'API: nessun dato vero compare qui.
import { notFound } from 'next/navigation';
import { LiveHeader } from '../../components/live-header';
import { type DayMark, MiniCalendar } from '../../components/mini-calendar';
import { Motto } from '../../components/motto';
import { DashboardShell } from '../../components/shell';
import {
  ClientsIcon,
  DeadlineIcon,
  EuroIcon,
  InvoiceIcon,
  LogoutIcon,
  NoteIcon,
  PlusIcon,
  StarIcon,
} from '../../components/icons';
import {
  Button,
  Card,
  CheckRow,
  EmptyState,
  IconTile,
  ItemRow,
  List,
  Pill,
  Ring,
  Segmented,
  type PillTone,
  type Tone,
} from '../../components/ui';
import { isoDate, zonedParts } from '../../lib/calendar';
import { AccountingPreview } from './accounting-preview';
import { CrmPreview } from './crm-preview';
import { GovernancePreview } from './governance-preview';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Anteprima dello stile · Iconweave OS', robots: { index: false } };

const AGENDA: ReadonlyArray<{ from: string; to: string; title: string; detail: string; tone: Tone }> = [
  { from: '09:00', to: '10:00', title: 'Chiamata con Rossi Impianti', detail: 'Rinnovo del contratto', tone: 'violet' },
  { from: '11:00', to: '12:00', title: 'Revisione offerta', detail: 'Studio Bianchi · gestionale', tone: 'blue' },
  { from: '14:30', to: '15:00', title: 'Commercialista', detail: 'Verifica F24 di novembre', tone: 'orange' },
  { from: '16:00', to: '17:30', title: 'Riunione di sviluppo', detail: "Avanzamento dell'area contabile", tone: 'green' },
];

const ATTIVITA: ReadonlyArray<{ label: string; meta: string; done?: boolean; starred?: boolean }> = [
  { label: 'Inviare offerta a Studio Bianchi', meta: 'Oggi', done: true, starred: true },
  { label: 'Controllare F24 di novembre', meta: 'Oggi' },
  { label: 'Rinnovare hosting di Rossi Impianti', meta: 'Domani' },
  { label: 'Sollecitare fattura n. 42/2026', meta: '18 nov' },
  { label: 'Aggiornare anagrafica di Verdi Srl', meta: '20 nov' },
];

const SCADENZE: ReadonlyArray<{ title: string; detail: string; tone: Tone; priority: PillTone; label: string; icon: 'f24' | 'rinnovo' | 'fattura' }> = [
  { title: 'F24 di novembre', detail: 'Tra 3 giorni • 16 novembre 2026', tone: 'violet', priority: 'high', label: 'Alta', icon: 'f24' },
  { title: 'Rinnovo hosting Rossi Impianti', detail: 'Tra 5 giorni • 18 novembre 2026', tone: 'blue', priority: 'medium', label: 'Media', icon: 'rinnovo' },
  { title: 'Incasso fattura n. 42/2026', detail: 'Tra 7 giorni • 20 novembre 2026', tone: 'orange', priority: 'low', label: 'Bassa', icon: 'fattura' },
];

const SETTIMANA: ReadonlyArray<{ label: string; tone: Tone; days: ReadonlyArray<boolean | null> }> = [
  { label: 'Fatture emesse', tone: 'violet', days: [true, true, true, true, true, false, false] },
  { label: 'Incassi registrati', tone: 'orange', days: [true, true, true, false, null, false, false] },
  { label: 'Solleciti', tone: 'green', days: [null, false, null, true, true, false, false] },
  { label: 'Lead nuovi', tone: 'blue', days: [null, false, false, false, false, false, false] },
];

const GIORNI = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];

function deadlineIcon(kind: 'f24' | 'rinnovo' | 'fattura') {
  if (kind === 'f24') return <DeadlineIcon size={22} />;
  if (kind === 'rinnovo') return <ClientsIcon size={22} />;
  return <InvoiceIcon size={22} />;
}

export default function StylePreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();

  // Due giorni segnati nel calendario, relativi a oggi: solo dimostrativi.
  const today = zonedParts(new Date());
  const marks: DayMark[] = [
    { iso: isoDate({ ...today, day: Math.min(today.day + 2, 28) }), tone: 'due', label: '1 scadenza in scadenza (demo)' },
    { iso: isoDate({ ...today, day: Math.max(today.day - 6, 1) }), tone: 'overdue', label: '1 scadenza scaduta (demo)' },
    { iso: isoDate({ ...today, day: Math.min(today.day + 12, 28) }), tone: 'open', label: '1 scadenza aperta (demo)' },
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
      header={<LiveHeader name="Marco" motto={<Motto parts={['Clienti', 'Scadenze', 'Fatture', 'Pagamenti']} />} />}
      sidebarFooter={
        <button type="button" className="nav-link" aria-label="Esci (disattivato nell'anteprima)" title="Esci" disabled>
          <LogoutIcon size={26} />
        </button>
      }
    >
      <div className="grid">
        <Card title="Calendario" className="span-5">
          <MiniCalendar marks={marks} />
        </Card>

        <Card title="Agenda di oggi" className="span-4">
          <ol className="agenda">
            {AGENDA.map((item) => (
              <li key={item.from} className={`agenda-item ui-tone-${item.tone}`}>
                <span className="agenda-time">
                  <span>{item.from}</span>
                  <span>{item.to}</span>
                </span>
                <span className="agenda-text">
                  <span className="agenda-title">{item.title}</span>
                  <span className="agenda-detail">{item.detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>

        <Card className="span-3 stat-card">
          <IconTile tone="violet" size="lg">
            <EuroIcon size={26} />
          </IconTile>
          <p className="stat-value">€ 8.420</p>
          <p className="stat-label">Incassato a novembre</p>
          <p className="stat-pair">
            <span>Previsto € 12.600</span>
            <span>Da incassare € 4.180</span>
          </p>
          <dl className="stat-months">
            <div>
              <dt>Set</dt>
              <dd>9,1k</dd>
            </div>
            <div>
              <dt>Ott</dt>
              <dd>11,3k</dd>
            </div>
            <div>
              <dt>Nov</dt>
              <dd>8,4k</dd>
            </div>
          </dl>
        </Card>

        <Card
          title="Attività"
          className="span-7"
          action={
            <Button size="sm">
              <PlusIcon size={16} /> Aggiungi
            </Button>
          }
        >
          <Segmented label="Filtro attività" items={['Tutte', 'Oggi', 'Prossime', 'Completate']} active="Tutte" />
          <List label="Attività">
            {ATTIVITA.map((item) => (
              <CheckRow
                key={item.label}
                label={item.label}
                meta={item.meta}
                defaultChecked={item.done ?? false}
                trailing={
                  <span
                    className={item.starred ? 'ui-star ui-star-on' : 'ui-star'}
                    role="img"
                    aria-label={item.starred ? 'In evidenza' : 'Non in evidenza'}
                  >
                    <StarIcon size={20} filled={item.starred ?? false} />
                  </span>
                }
              />
            ))}
          </List>
        </Card>

        <Card title="Obiettivo del mese" className="span-5 ring-card">
          <Ring value={0.67} label="67%" caption="Incassato" />
          <p className="card-note">€ 8.420 di € 12.600 previsti a novembre.</p>
        </Card>

        <Card
          title="Prossime scadenze"
          className="span-7"
          action={
            <Button variant="secondary" size="sm">
              Vedi tutte
            </Button>
          }
        >
          <List label="Prossime scadenze">
            {SCADENZE.map((item) => (
              <ItemRow
                key={item.title}
                icon={<IconTile tone={item.tone}>{deadlineIcon(item.icon)}</IconTile>}
                title={item.title}
                detail={item.detail}
                trailing={<Pill tone={item.priority}>{item.label}</Pill>}
              />
            ))}
          </List>
        </Card>

        <Card
          title="Note rapide"
          className="span-5"
          action={
            <button type="button" className="ui-icon-button ui-icon-button-round" aria-label="Aggiungi nota">
              <PlusIcon size={18} />
            </button>
          }
        >
          <ul className="notes">
            <li>Chiedere al commercialista il calendario F24 di dicembre</li>
            <li>Preparare il preventivo per il gestionale di Studio Bianchi</li>
            <li>Verificare il rinnovo del dominio di Verdi Srl</li>
            <li>Chiamare Rossi Impianti per la firma</li>
          </ul>
          <p className="notes-footer">Settimana sotto controllo: tre scadenze, nessun ritardo.</p>
        </Card>

        <Card title="Componenti" className="span-5">
          <div className="sampler">
            <div className="sampler-row">
              <Button>Primario</Button>
              <Button variant="secondary">Secondario</Button>
              <Button disabled>Disattivato</Button>
            </div>
            <div className="sampler-row">
              <Pill tone="high">Alta</Pill>
              <Pill tone="medium">Media</Pill>
              <Pill tone="low">Bassa</Pill>
              <Pill tone="success">Pagata</Pill>
              <Pill tone="warning">In attesa</Pill>
              <Pill tone="accent">Bozza</Pill>
              <Pill>Archiviata</Pill>
            </div>
            <div className="sampler-row">
              <IconTile tone="violet"><NoteIcon size={22} /></IconTile>
              <IconTile tone="blue"><ClientsIcon size={22} /></IconTile>
              <IconTile tone="orange"><DeadlineIcon size={22} /></IconTile>
              <IconTile tone="green"><EuroIcon size={22} /></IconTile>
              <IconTile tone="pink"><InvoiceIcon size={22} /></IconTile>
            </div>
            <EmptyState icon={<DeadlineIcon size={26} />} title="Nessuna scadenza">
              Esempio di stato vuoto: la sezione arriverà con lo scadenzario.
            </EmptyState>
          </div>
        </Card>

        <Card title="Settimana" className="span-7" action={<Pill tone="accent">Questa settimana</Pill>}>
          <div className="tracker-wrap">
          <table className="tracker">
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Attività</span>
                </th>
                {GIORNI.map((giorno, index) => (
                  <th key={index} scope="col">
                    {giorno}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {SETTIMANA.map((row) => (
                <tr key={row.label}>
                  <th scope="row">
                    <span className="tracker-label">
                      <IconTile tone={row.tone}>
                        <NoteIcon size={16} />
                      </IconTile>
                      {row.label}
                    </span>
                  </th>
                  {row.days.map((done, index) => (
                    <td key={index}>
                      {done === null ? (
                        <span className="sr-only">Nessun dato</span>
                      ) : (
                        <span className={done ? 'tracker-dot tracker-done' : 'tracker-dot'}>
                          <span className="sr-only">{done ? 'Fatto' : 'Da fare'}</span>
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Card>
        <AccountingPreview />
        <CrmPreview />
        <GovernancePreview />
      </div>
    </DashboardShell>
  );
}
