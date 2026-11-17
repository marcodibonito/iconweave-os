import type { ReactNode } from 'react';
import type { ThemeChoice } from '../lib/theme-style';
import { themeOverrides, themeStyleText } from '../lib/theme-style';
import { LOGO_BACKDROP_CLASS, LogoImage } from './sidebar-logo';

/**
 * Scheda centrata sullo sfondo tenue `--bg`: accesso, «Servizio non raggiungibile» e pagina non trovata, fuori dalla
 * struttura delle pagine riservate. Il tema è quello ricordato da questo browser (cookie `iw_theme`, letto da chi usa
 * la scheda con `readThemeCookie`); senza, vale il verde di `:root`. Lo `<style>` nasce dalla stessa funzione di
 * `DashboardShell` (`themeStyleText`), che ammette solo nomi dell'elenco e valori #rrggbb.
 * Il logo (bianco, fisso in ogni tema) sta su un riquadro `--base-strong` (classe comune con la fascia), che segue il tema: sul colore principale di
 * Green il bianco farebbe 2,85:1, sotto la soglia di 3:1 dei segni grafici. È decorativo (`alt=""`): il nome
 * «Iconweave OS» è già scritto nel titolo accanto.
 */
export function AuthCard({ subtitle, theme = null, children }: { subtitle: string; theme?: ThemeChoice | null; children: ReactNode }) {
  const themeStyle = themeStyleText(themeOverrides(theme));
  return (
    <main className="auth">
      {themeStyle !== '' && <style>{themeStyle}</style>}
      <section className="ui-card auth-card">
        <div className="auth-brand">
          <span className={`auth-logo ${LOGO_BACKDROP_CLASS}`}>
            <LogoImage alt="" />
          </span>
          <div>
            <h1 className="auth-title">Iconweave OS</h1>
            <p className="auth-subtitle">{subtitle}</p>
          </div>
        </div>
        {children}
      </section>
    </main>
  );
}
