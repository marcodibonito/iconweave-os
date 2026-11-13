// Componenti condivisi della dashboard. Lo stile sta in globals.css (classi con prefisso "ui-"):
// qui solo struttura e varianti, nessuna logica di dominio.
import Link from 'next/link';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

/** Colori ammessi per riquadri icona ed etichette, ricavati dal riferimento. */
export type Tone = 'violet' | 'blue' | 'orange' | 'green' | 'pink';

// ——— Scheda ———

interface CardProps {
  title?: string;
  /** Azione in alto a destra (pulsante, collegamento). */
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Scheda semitrasparente con titolo in alto a sinistra e azione opzionale in alto a destra. */
export function Card({ title, action, className, children }: CardProps) {
  return (
    <section className={cx('ui-card', className)}>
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

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';
export type ButtonSize = 'md' | 'sm';

/** Classi di un pulsante, anche per elementi che non sono <button> (collegamenti). */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md'): string {
  return cx('ui-button', `ui-button-${variant}`, size === 'sm' && 'ui-button-sm');
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

/** Pulsante a pillola: primario pieno viola, secondario con bordo sottile. */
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

export type PillTone = 'high' | 'medium' | 'low' | 'success' | 'warning' | 'neutral' | 'accent';

/** Etichetta a pillola: bordo e testo colorati su fondo trasparente (priorità e stati). */
export function Pill({ tone = 'neutral', children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={cx('ui-pill', `ui-pill-${tone}`)}>{children}</span>;
}

// ——— Riquadro icona ———

/** Riquadro arrotondato colorato che contiene un'icona di categoria. */
export function IconTile({ tone = 'violet', size = 'md', children }: { tone?: Tone; size?: 'md' | 'lg'; children: ReactNode }) {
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

/** Riga di elenco con casella rotonda vera (raggiungibile da tastiera), piena viola se selezionata. */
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

/** Anello con sfumatura viola-magenta; `value` tra 0 e 1. */
export function Ring({ value, label, caption }: { value: number; label: string; caption?: string }) {
  const radius = 84;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(1, Math.max(0, value));
  return (
    <div className="ui-ring" role="img" aria-label={`${label}${caption ? `, ${caption}` : ''}`}>
      <svg viewBox="0 0 200 200" aria-hidden="true">
        <defs>
          <linearGradient id="ui-ring-gradient" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--accent-2)" />
          </linearGradient>
        </defs>
        <circle cx="100" cy="100" r={radius} className="ui-ring-track" />
        <circle
          cx="100"
          cy="100"
          r={radius}
          className="ui-ring-value"
          stroke="url(#ui-ring-gradient)"
          strokeDasharray={`${circumference * clamped} ${circumference}`}
          transform="rotate(-90 100 100)"
        />
      </svg>
      <span className="ui-ring-center" aria-hidden="true">
        <span className="ui-ring-label">{label}</span>
        {caption !== undefined && <span className="ui-ring-caption">{caption}</span>}
      </span>
    </div>
  );
}

// ——— Schede a pillola (filtri) ———

/** Gruppo di filtri a pillola; il primo attivo è pieno viola. Solo aspetto: la logica la decide la pagina. */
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
