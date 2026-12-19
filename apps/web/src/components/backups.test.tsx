import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_BACKUP_RUNS,
  DEMO_GOOD_DETAIL,
  DEMO_RECOVERED_DETAIL,
  DEMO_SUMMARY_DUE,
  DEMO_SUMMARY_GOOD,
  DEMO_SUMMARY_NOT_CONFIGURED,
  DEMO_SUMMARY_STALE_UNSCHEDULED,
  DEMO_TAMPERED_DETAIL,
} from '../app/anteprima-stile/backup-preview-data';
import { BackupObjectives, BackupRequestPanel, BackupRunDetailView, BackupRunsTable, BackupSettingsForm, BackupSteps, NotExternalNotice, RestoreTestPanel } from './backups';

// T12 · Componenti dei backup: avviso fisso, comandi spenti con il motivo, valori proposti detti tali, tabelle a schede
// con le etichette, controlli in parole. Mai chiave né percorsi.

const noop = async () => undefined;
const render = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/ /g, ' ');

describe('T12 · componenti dei backup', () => {
  it('avviso fisso: la copia non è ancora esterna', () => {
    expect(render(<NotExternalNotice />)).toContain('Copia non ancora esterna.');
  });

  it('non configurati: passi mancanti e «Copia adesso» spento col motivo', () => {
    const steps = render(<BackupSteps summary={DEMO_SUMMARY_NOT_CONFIGURED} />);
    expect(steps).toContain('Manca');
    expect(steps).toContain('pnpm backup:setup');
    const panel = render(<BackupRequestPanel summary={DEMO_SUMMARY_NOT_CONFIGURED} action={noop} />);
    expect(panel).toContain('disabled');
    expect(panel).toContain('i backup non sono configurati nel worker');
  });

  it('configurati: «Copia adesso» è un modulo con la conferma; obiettivi entro RPO e RTO', () => {
    expect(render(<BackupRequestPanel summary={DEMO_SUMMARY_GOOD} action={noop} />)).not.toContain('disabled');
    const objectives = render(<BackupObjectives summary={DEMO_SUMMARY_GOOD} />);
    expect(objectives).toContain('✓ Entro l’obiettivo');
    expect(objectives).toContain('obiettivi proposti, non approvati');
  });

  it('impostazioni mai salvate: campi dai valori proposti, detti tali; pianificazione spenta', () => {
    const html = render(<BackupSettingsForm settings={DEMO_SUMMARY_NOT_CONFIGURED.settings} action={noop} />);
    expect(html).toContain('proposti, non approvati');
    expect(html).toContain('value="03:00"');
    expect(html).toContain('value="14"');
    expect(html).not.toMatch(/name="enabled"[^>]*checked/);
  });

  it('elenco a schede: ogni cella con la sua etichetta; prova fallita evidenziata', () => {
    const html = render(<BackupRunsTable items={DEMO_BACKUP_RUNS} caption="Prova" />);
    expect(html).toContain('ui-card-table');
    for (const cell of html.match(/<td[^>]*>/g) ?? []) expect(cell).toContain('data-label=');
    expect(html).toContain('gov-row-overdue');
    expect(html).toContain('FILE_TAMPERED');
  });

  it('copia recuperata in elenco e scheda; ultimo turno con il suo stato; copia vecchia a pianificazione spenta', () => {
    expect(render(<BackupRunsTable items={DEMO_BACKUP_RUNS} caption="Prova" />)).toContain('Recuperata: turno delle 03:00 del 30 nov 2026');
    expect(render(<BackupRunDetailView run={DEMO_RECOVERED_DETAIL} />)).toContain('Recuperata: turno delle 03:00');
    expect(render(<BackupRunDetailView run={DEMO_GOOD_DETAIL} />)).not.toContain('Recuperata');
    const due = render(<BackupObjectives summary={DEMO_SUMMARY_DUE} />);
    expect(due).toContain('Ultimo turno');
    expect(due).toContain('Dovuto');
    const stale = render(<BackupObjectives summary={DEMO_SUMMARY_STALE_UNSCHEDULED} />);
    expect(stale).not.toContain('Ultimo turno');
    expect(stale).toContain('la pianificazione è spenta');
  });

  it('impostazioni: la nota sul computer che dorme è sempre visibile', () => {
    expect(render(<BackupSettingsForm settings={DEMO_SUMMARY_GOOD.settings} action={noop} />)).toContain('A computer spento non parte nulla');
  });

  it('scheda della prova fallita: errore in parole e copia provata; scheda di una copia: file e impronte, mai il percorso', () => {
    const tampered = render(<BackupRunDetailView run={DEMO_TAMPERED_DETAIL} />);
    expect(tampered).toContain('Il file della copia è cambiato o rovinato');
    expect(tampered).toContain('Copia provata');
    const good = render(<BackupRunDetailView run={DEMO_GOOD_DETAIL} />);
    expect(good).toContain('iconweave-20261130-030002-5f1c2a90.iwbk');
    expect(good).toContain('9c41e07ab35d2f68');
    expect(good).not.toContain('/Users/');
    expect(good).toContain('Prove di ripristino di questa copia');
  });

  it('«Prova il ripristino»: spento con il motivo quando non si può', () => {
    expect(render(<RestoreTestPanel run={DEMO_GOOD_DETAIL} action={noop} />)).not.toContain('disabled');
    const blocked = render(<RestoreTestPanel run={{ restoreTestAllowed: false, restoreTestBlockedBy: 'FILE_REMOVED' }} action={noop} />);
    expect(blocked).toContain('disabled');
    expect(blocked).toContain('tolto dalla rotazione');
  });
});
