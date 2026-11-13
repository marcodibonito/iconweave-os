import type { ReactNode } from 'react';

/** Scheda centrata sullo sfondo sfumato: accesso e "Servizio non raggiungibile". */
export function AuthCard({ subtitle, children }: { subtitle: string; children: ReactNode }) {
  return (
    <main className="auth">
      <section className="ui-card auth-card">
        <div className="auth-brand">
          <span className="auth-logo" aria-hidden="true">
            <i />
            <i />
            <i />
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
