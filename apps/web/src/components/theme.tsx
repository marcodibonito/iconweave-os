// Parti della scheda «Tema» che non hanno stato: campioni di un tema e anteprima di un pezzo d'interfaccia. I colori
// arrivano come variabili CSS sull'elemento che li contiene (`previewStyle`, solo coppie valide): il resto
// dell'interfaccia non cambia. Lo stile sta in globals.css (classi "theme-").
import type { CSSProperties } from 'react';
import { previewStyle } from '../lib/theme-style';
import { BellIcon, CalendarIcon, CheckIcon, HomeIcon } from './icons';
import { Pill } from './ui';

const asStyle = (colors: Readonly<Record<string, unknown>>): CSSProperties => previewStyle(colors) as CSSProperties;

const SWATCHES = [
  { className: 'theme-swatch-base', label: 'Colore principale' },
  { className: 'theme-swatch-tint', label: 'Tinta' },
  { className: 'theme-swatch-ink', label: 'Pulsante scuro' },
  { className: 'theme-swatch-text', label: 'Testo su fondo' },
] as const;

/** Quattro campioni: colore principale, tinta, pulsante scuro, testo sul fondo, ognuno con il suo nome. */
export function ThemeSwatches({ colors }: { colors: Readonly<Record<string, unknown>> }) {
  return (
    <ul className="theme-swatches" style={asStyle(colors)}>
      {SWATCHES.map((swatch) => (
        <li key={swatch.className} className="theme-swatch-item">
          <span className={`theme-swatch ${swatch.className}`} aria-hidden="true">
            Aa
          </span>
          <span className="theme-swatch-label">{swatch.label}</span>
        </li>
      ))}
    </ul>
  );
}

/** Un pezzo d'interfaccia con i colori dati: fascia, pulsanti, pillole, scheda con testi, collegamento e campo. */
export function ThemePreview({ colors }: { colors: Readonly<Record<string, unknown>> }) {
  return (
    <div className="theme-preview" style={asStyle(colors)} aria-label="Anteprima dei colori" role="group">
      <div className="theme-preview-band" aria-hidden="true">
        <span className="theme-preview-band-item theme-preview-band-active">
          <HomeIcon size={18} />
        </span>
        <span className="theme-preview-band-item">
          <CalendarIcon size={18} />
        </span>
        <span className="theme-preview-band-item">
          <BellIcon size={18} />
        </span>
      </div>
      <div className="theme-preview-body">
        <div className="theme-preview-buttons">
          <span className="ui-button ui-button-primary ui-button-sm">Primario</span>
          <span className="ui-button ui-button-secondary ui-button-sm">Secondario</span>
          <span className="ui-button ui-button-dark ui-button-sm">Scuro</span>
        </div>
        <div className="theme-preview-pills">
          <Pill tone="accent">Accento</Pill>
          <Pill tone="success">Pagata</Pill>
          <Pill tone="orange">In scadenza</Pill>
          <Pill tone="danger">Scaduta</Pill>
          <Pill tone="medium">Informazione</Pill>
          <Pill tone="neutral">Sospesa</Pill>
        </div>
        <div className="theme-preview-card">
          <p className="theme-preview-title">Scheda di esempio</p>
          <p className="theme-preview-text">Testo secondario di una scheda.</p>
          <p className="theme-preview-note">Etichetta o nota</p>
          <p className="theme-preview-row">
            <span className="theme-preview-check" aria-hidden="true">
              <CheckIcon size={14} />
            </span>
            Riga tenue con un <span className="theme-preview-link">collegamento</span>
          </p>
          <span className="theme-preview-field">Campo di un modulo</span>
        </div>
      </div>
    </div>
  );
}
