import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_RETENTION_FAILED,
  DEMO_RETENTION_GOOD,
  DEMO_RETENTION_NO_SETTINGS,
  DEMO_RETENTION_PREVIEW,
  DEMO_RETENTION_RUNS,
  DEMO_RETENTION_SETTINGS,
  DEMO_RETENTION_VERSIONS,
} from '../app/anteprima-stile/retention-preview-data';
import { RetentionRunPanel, RetentionRunsTable, RetentionScope, RetentionSettingsForm, RetentionSettingsVersions, RetentionState } from './retention';

// Componenti della conservazione: «Pulisci adesso» spento col motivo, valore proposto detto tale, secondo passo con il
// numero di righe di oggi, che cosa non si tocca mai, tabelle a schede con le etichette.

const noop = async () => undefined;
const render = (node: React.ReactElement) => renderToStaticMarkup(node).replace(/ /g, ' ');

describe('componenti della conservazione', () => {
  it('senza scelta: «Pulisci adesso» spento col motivo, nessuna prossima pulizia', () => {
    const panel = render(<RetentionRunPanel summary={DEMO_RETENTION_NO_SETTINGS} action={noop} />);
    expect(panel).toContain('disabled');
    expect(panel).toContain('prima scegli quanti giorni tenere');
    expect(render(<RetentionState summary={DEMO_RETENTION_NO_SETTINGS} />)).toContain('Nessuna: giorni da tenere non scelti');
  });

  it('con la scelta: «Pulisci adesso» è un modulo; stato con prossima e ultima pulizia', () => {
    expect(render(<RetentionRunPanel summary={DEMO_RETENTION_GOOD} action={noop} />)).not.toContain('disabled');
    const state = render(<RetentionState summary={DEMO_RETENTION_GOOD} />);
    expect(state).toContain('214 eventi');
    expect(state).toContain('dopo le 03:30');
    expect(state).toContain('3 avvii del worker tolti');
  });

  it('pulizia non riuscita: avviso col motivo in parole', () => {
    expect(render(<RetentionState summary={DEMO_RETENTION_FAILED} />)).toContain('Ultima pulizia non riuscita');
  });

  it('modulo: valore proposto detto tale; il secondo passo dice quante righe toglierebbe oggi', () => {
    const first = render(<RetentionSettingsForm settings={DEMO_RETENTION_SETTINGS.none} preview={null} action={noop} />);
    expect(first).toContain('value="30"');
    expect(first).toContain('non approvato');
    expect(first).not.toContain('name="expectedVersion"');
    const second = render(<RetentionSettingsForm settings={DEMO_RETENTION_SETTINGS.saved} preview={DEMO_RETENTION_PREVIEW} action={noop} />);
    expect(second).toContain('12.930 eventi');
    expect(second).toContain('name="expectedVersion" value="2"');
    expect(second).toContain('name="domainEventsDays" value="7"');
    expect(second).not.toContain('non approvato');
  });

  it('che cosa non si tocca mai: audit, registro e consensi', () => {
    expect(render(<RetentionScope />)).toContain('Audit, registro delle azioni, consensi');
  });

  it('tabelle a schede con le etichette', () => {
    const runs = render(<RetentionRunsTable items={DEMO_RETENTION_RUNS} caption="Pulizie" />);
    expect(runs).toContain('ui-card-table');
    expect(runs).toContain('data-label="Esito"');
    expect(runs).toContain('gov-row-overdue');
    const versions = render(<RetentionSettingsVersions versions={DEMO_RETENTION_VERSIONS} />);
    expect(versions).toContain('data-label="Giorni"');
    expect(render(<RetentionSettingsVersions versions={[]} />)).toContain('Nessuna versione salvata');
  });
});
