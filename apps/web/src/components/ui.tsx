// Componenti condivisi della dashboard. Lo stile sta in globals.css (classi con prefisso "ui-"):
// qui solo struttura e varianti, nessuna logica di dominio.
import { MAX_LIMIT } from '@iconweave/contracts';
import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { formatCount, type ListPagination } from '../lib/list-params';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

/** Colori ammessi per i riquadri icona: tinte chiare con l'icona scura (vedi .ui-tone-* in globals.css). */
export type Tone = 'base' | 'blue' | 'orange' | 'green' | 'pink';

// ——— Scheda ———

interface CardProps {
  title?: string;
  /** Azione in alto a destra (pulsante, collegamento). */
  action?: ReactNode;
  className?: string;
  /** Identificativo per un rimando dentro la pagina (`#…`). */
  id?: string;
  children: ReactNode;
}

/** Scheda bianca ad angoli ampi, con titolo in alto a sinistra e azione opzionale in alto a destra. */
export function Card({ title, action, className, id, children }: CardProps) {
  return (
    <section className={cx('ui-card', className)} id={id}>
      {(title ?? action) !== undefined && (
        <header className="ui-card-head">
          {title !== undefined && <h2 className="ui-card-title">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

// ——— Pulsanti ———

/**
 * `primary`: verde di base con testo verde molto scuro; `secondary`: chiaro (tinta verde); `dark`: verde molto scuro
 * con testo bianco; `danger`: solo per l'arresto di emergenza e le conferme più gravi.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'dark' | 'ghost' | 'danger';
export type ButtonSize = 'md' | 'sm';

/** Classi di un pulsante, anche per elementi che non sono <button> (collegamenti). */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return cx('ui-button', `ui-button-${variant}`, size === 'sm' && 'ui-button-sm');
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/** Pulsante ad angoli arrotondati: primario verde pieno, secondario chiaro, scuro. */
export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cx(buttonClass(variant, size), className)} {...rest} />;
}

/** Collegamento con l'aspetto di un pulsante. */
export function ButtonLink({
  href,
  variant = 'secondary',
  size = 'md',
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant, size)}>
      {children}
    </Link>
  );
}

// ——— Etichetta a pillola ———

export type PillTone = 'high' | 'medium' | 'low' | 'success' | 'warning' | 'neutral' | 'accent' | 'orange' | 'danger';

/** Etichetta: fondo tenue e testo scuro dello stesso colore (priorità e stati). */
export function Pill({ tone = 'neutral', children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={cx('ui-pill', `ui-pill-${tone}`)}>{children}</span>;
}

// ——— Riquadro icona ———

/** Riquadro arrotondato a tinta chiara che contiene un'icona di categoria. */
export function IconTile({ tone = 'base', size = 'md', children }: { tone?: Tone; size?: 'md' | 'lg'; children: ReactNode }) {
  return <span className={cx('ui-icon-tile', `ui-tone-${tone}`, size === 'lg' && 'ui-icon-tile-lg')}>{children}</span>;
}

// ——— Riga di elenco con casella rotonda ———

interface CheckRowProps {
  label: string;
  /** Testo a destra, per esempio la data. */
  meta?: string;
  /** Elemento finale, per esempio una stella o un'etichetta. */
  trailing?: ReactNode;
  defaultChecked?: boolean;
}

/** Riga di elenco con casella rotonda vera (raggiungibile da tastiera), piena verde se selezionata. */
export function CheckRow({ label, meta, trailing, defaultChecked = false }: CheckRowProps) {
  return (
    <li className="ui-row">
      <label className="ui-check">
        <input type="checkbox" defaultChecked={defaultChecked} />
        <span className="ui-check-box" aria-hidden="true" />
        <span className="ui-check-label">{label}</span>
      </label>
      {meta !== undefined && <span className="ui-row-meta">{meta}</span>}
      {trailing}
    </li>
  );
}

/** Riga di elenco con riquadro icona, titolo, dettaglio ed elemento finale. */
export function ItemRow({
  icon,
  title,
  detail,
  trailing,
}: {
  icon?: ReactNode;
  title: string;
  detail?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <li className="ui-row ui-item">
      {icon}
      <span className="ui-item-text">
        <span className="ui-item-title">{title}</span>
        {detail !== undefined && <span className="ui-item-detail">{detail}</span>}
      </span>
      {trailing}
    </li>
  );
}

/** Elenco di righe separate da una linea sottile. */
export function List({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="ui-list" aria-label={label}>
      {children}
    </ul>
  );
}

// ——— Stato vuoto ———

/** Stato vuoto onesto: cosa manca e quando arriverà. */
export function EmptyState({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="ui-empty">
      {icon !== undefined && <span className="ui-empty-icon">{icon}</span>}
      <p className="ui-empty-title">{title}</p>
      {children !== undefined && <p className="ui-empty-text">{children}</p>}
    </div>
  );
}

// ——— Anello di avanzamento ———

export type RingTone = 'success' | 'warning' | 'danger';

/**
 * Anello con la quota di un totale; `value` tra 0 e 1. Rappresenta soltanto due numeri già noti (per esempio dall'API):
 * non calcola stati. `size="sm"` è l'anello piccolo con la percentuale al centro, come nelle schede del riferimento.
 */
export function Ring({
  value,
  label,
  caption,
  tone = 'success',
  size = 'lg',
}: {
  value: number;
  label: string;
  caption?: string;
  tone?: RingTone;
  size?: 'lg' | 'sm';
}) {
  const radius = size === 'sm' ? 15 : 84;
  const box = size === 'sm' ? 36 : 200;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, value));
  const center = box / 2;
  return (
    <div
      className={cx(size === 'sm' ? 'ring-mini' : 'ui-ring', size === 'sm' ? tone !== 'success' && `ring-mini-${tone}` : `ui-ring-${tone}`)}
      role="img"
      aria-label={`${label}${caption ? `, ${caption}` : ''}`}
    >
      <svg viewBox={`0 0 ${box} ${box}`} aria-hidden="true">
        <circle cx={center} cy={center} r={radius} className="ui-ring-track" />
        {clamped > 0 && (
          <circle
            cx={center}
            cy={center}
            r={radius}
            className="ui-ring-value"
            strokeDasharray={`${circumference * clamped} ${circumference}`}
            transform={`rotate(-90 ${center} ${center})`}
          />
        )}
      </svg>
      <span className={size === 'sm' ? 'ring-mini-label' : 'ui-ring-center'} aria-hidden="true">
        {size === 'sm' ? (
          label
        ) : (
          <>
            <span className="ui-ring-label">{label}</span>
            {caption !== undefined && <span className="ui-ring-caption">{caption}</span>}
          </>
        )}
      </span>
    </div>
  );
}

// ——— Schede a pillola (filtri) ———

/** Gruppo di filtri; quello attivo ha la tinta verde. Solo aspetto: la logica la decide la pagina. */
export function Segmented({ items, active, label }: { items: readonly string[]; active: string; label: string }) {
  return (
    <div className="ui-segmented" role="group" aria-label={label}>
      {items.map((item) => (
        <button key={item} type="button" className="ui-segment" aria-pressed={item === active}>
          {item}
        </button>
      ))}
    </div>
  );
}

// ——— Intestazione di pagina ———

/**
 * Intestazione delle pagine di lavoro (elenchi, schede, moduli): ritorno alla sezione, titolo, riga di dettaglio,
 * etichette e azioni. Al posto del saluto con l'ora, che resta nella Home.
 */
export function PageHeader({
  title,
  eyebrow,
  back,
  meta,
  actions,
}: {
  title: string;
  /** Sezione o tipo, sopra il titolo. */
  eyebrow?: string;
  back?: { href: string; label: string };
  /** Riga sotto il titolo: etichette, dati brevi. */
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="ui-page-head">
      <div className="ui-page-title-block">
        {back !== undefined && (
          <Link href={back.href} className="ui-back">
            <span aria-hidden="true">←</span> {back.label}
          </Link>
        )}
        {eyebrow !== undefined && <p className="ui-eyebrow">{eyebrow}</p>}
        <h1 className="ui-page-title">{title}</h1>
        {meta !== undefined && <div className="ui-page-meta">{meta}</div>}
      </div>
      {actions !== undefined && <div className="ui-page-actions">{actions}</div>}
    </header>
  );
}

// ——— Avvisi ———

/** Avviso nella pagina: conferma di un'operazione riuscita, oppure errore. */
export function Notice({ tone = 'success', children }: { tone?: 'success' | 'error' | 'info'; children: ReactNode }) {
  return (
    <p className={cx('ui-notice', `ui-notice-${tone}`)} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  );
}

// ——— Tabella ———

export interface Column<Row> {
  header: string;
  cell: (row: Row) => ReactNode;
  /** Colonna principale: sugli schermi stretti diventa il titolo della riga. */
  primary?: boolean;
  /** Allineata a destra (importi). */
  numeric?: boolean;
}

/**
 * Tabella di dati. Sugli schermi stretti ogni riga diventa una scheda con le etichette delle colonne:
 * la pagina non scorre in orizzontale.
 */
export function DataTable<Row>({
  rows,
  columns,
  rowKey,
  caption,
  rowClassName,
  footer,
  wrapClassName,
}: {
  rows: readonly Row[];
  columns: ReadonlyArray<Column<Row>>;
  rowKey: (row: Row) => string;
  caption: string;
  /**
   * Classi in più del riquadro (oltre a `ui-table-wrap`), per esempio `ui-card-table calls-table`: forma a schede
   * secondo la larghezza del riquadro invece che della finestra.
   */
  wrapClassName?: string;
  /** Classe della riga, per evidenziarne alcune (per esempio le azioni con esito incerto). */
  rowClassName?: (row: Row) => string | undefined;
  /** Righe di piede (`<tr>` dentro `<tfoot>`), per esempio i totali dell'elenco. */
  footer?: ReactNode;
}) {
  return (
    <div className={cx('ui-table-wrap', wrapClassName)}>
      <table className="ui-table">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.header} scope="col" className={cx(column.numeric && 'ui-num')}>
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className={rowClassName?.(row)}>
              {columns.map((column) =>
                column.primary ? (
                  <th key={column.header} scope="row" className="ui-cell-primary">
                    {column.cell(row)}
                  </th>
                ) : (
                  <td key={column.header} data-label={column.header} className={cx(column.numeric && 'ui-num')}>
                    {column.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
        {footer !== undefined && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

// ——— Paginazione ———

/**
 * Paginazione di un elenco, uguale in tutti gli elenchi a pagine e sempre sotto la tabella: riga di stato
 * («1–50 di 137»), scelta di quanti elementi mostrare (25, 50, 100, tutti: collegamenti veri, funzionano senza
 * JavaScript), pagina precedente e successiva, e l'avviso quando «tutti» non basta. Le proprietà vengono da
 * `listPagination` (lib/list-params): nessuna pagina le costruisce a mano.
 */
export function Pagination({ from, to, total, page, pages, prevHref, nextHref, perPage, capNotice }: ListPagination) {
  return (
    <div className="ui-pagination">
      {capNotice && <Notice tone="info">{capNotice}</Notice>}
      <p className="ui-pagination-text">
        {total === 0 ? 'Nessun risultato' : `${formatCount(from)}–${formatCount(to)} di ${formatCount(total)}`}
        {pages > 1 && <span className="ui-pagination-page"> · pagina {page} di {pages}</span>}
      </p>
      <PerPageLinks links={perPage} />
      <nav className="ui-pagination-links" aria-label="Pagine">
        {prevHref ? (
          <Link href={prevHref} className={buttonClass('secondary', 'sm')} rel="prev">
            ← Precedente
          </Link>
        ) : (
          <span className={cx(buttonClass('secondary', 'sm'), 'ui-disabled')} aria-disabled="true">
            ← Precedente
          </span>
        )}
        {nextHref ? (
          <Link href={nextHref} className={buttonClass('secondary', 'sm')} rel="next">
            Successiva →
          </Link>
        ) : (
          <span className={cx(buttonClass('secondary', 'sm'), 'ui-disabled')} aria-disabled="true">
            Successiva →
          </span>
        )}
      </nav>
    </div>
  );
}

/** Scelta di quanti elementi mostrare: etichetta visibile, la scelta attiva in evidenza con aria-current. */
function PerPageLinks({ links }: { links: ListPagination['perPage'] }) {
  return (
    <nav className="ui-per-page" aria-label="Elementi per pagina">
      <span className="ui-per-page-label" aria-hidden="true">
        Elementi per pagina
      </span>
      {links.map((link) => (
        <Link key={link.value} href={link.href} className="ui-segment" aria-current={link.active ? 'page' : undefined}>
          {link.label}
          <span className="sr-only">{link.value === 'tutti' ? ` (al massimo ${formatCount(MAX_LIMIT)} per pagina)` : ' per pagina'}</span>
        </Link>
      ))}
    </nav>
  );
}

// ——— Filtri e ricerca ———

/** Filtri a pillola come collegamenti: il filtro attivo è segnato con aria-current. */
export function FilterLinks({ label, items }: { label: string; items: ReadonlyArray<{ label: string; href: string; active: boolean }> }) {
  return (
    <nav className="ui-segmented" aria-label={label}>
      {items.map((item) => (
        <Link key={item.label} href={item.href} className="ui-segment" aria-current={item.active ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Ricerca testuale: modulo GET semplice (funziona anche senza JavaScript). I filtri attivi restano come campi
 * nascosti; una nuova ricerca riparte dalla prima pagina.
 */
export function SearchBar({
  action,
  label,
  placeholder,
  value,
  keep = {},
}: {
  action: string;
  label: string;
  placeholder?: string;
  value: string;
  keep?: Record<string, string>;
}) {
  return (
    <form className="ui-search" action={action} method="get" role="search">
      <label className="sr-only" htmlFor={`cerca-${action}`}>
        {label}
      </label>
      <input
        id={`cerca-${action}`}
        className="ui-input"
        type="search"
        name="q"
        defaultValue={value}
        placeholder={placeholder}
        maxLength={200}
      />
      {Object.entries(keep).map(([name, keepValue]) => (
        <input key={name} type="hidden" name={name} value={keepValue} />
      ))}
      <button type="submit" className={buttonClass('secondary')}>
        Cerca
      </button>
    </form>
  );
}

// ——— Dati di una scheda ———

/** Elenco di dati "etichetta: valore"; i valori mancanti si mostrano come "—". */
export function DataList({ items }: { items: ReadonlyArray<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="ui-dl">
      {items.map((item) => (
        <div key={item.label} className="ui-dl-row">
          <dt>{item.label}</dt>
          <dd>{item.value === null || item.value === undefined || item.value === '' ? '—' : item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

// ——— Riquadri dei conteggi ———

export interface StatTile {
  label: string;
  value: number;
  /** Riga sotto il numero. */
  detail?: string;
  href: string;
  tone: 'danger' | 'orange' | 'neutral' | 'success';
  active?: boolean;
}

/**
 * Conteggi come riquadri cliccabili (per esempio scadute, in scadenza, aperte): numero grande, etichetta, barra
 * colorata. Il colore accompagna il testo, non lo sostituisce.
 */
export function StatTiles({ items, label }: { items: readonly StatTile[]; label: string }) {
  const number = (value: number) => new Intl.NumberFormat('it-IT', { useGrouping: 'always' }).format(value);
  return (
    <nav className="ui-tiles" aria-label={label}>
      {items.map((item) => (
        <Link
          key={item.label}
          href={item.href}
          className={cx('ui-tile', `ui-tile-${item.tone}`, item.value === 0 && 'ui-tile-zero')}
          aria-current={item.active ? 'page' : undefined}
        >
          <span className="ui-tile-value">{number(item.value)}</span>
          <span className="ui-tile-label">{item.label}</span>
          {item.detail !== undefined && <span className="ui-tile-detail">{item.detail}</span>}
        </Link>
      ))}
    </nav>
  );
}
