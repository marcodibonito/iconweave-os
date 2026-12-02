// Conservazione con dati dimostrativi (anteprima dello stile, solo in sviluppo): giorni mai scelti (valore proposto detto
// tale, «Pulisci adesso» spento col motivo); scelta salvata con l'anteprima del secondo passo e la conferma; ultima
// pulizia non riuscita; versioni ed elenco delle pulizie. Nessuna chiamata all'API: i moduli rispondono con un esempio.
import { RetentionRunPanel, RetentionRunsTable, RetentionScope, RetentionSettingsForm, RetentionSettingsVersions, RetentionState } from '../../components/retention';
import { Card } from '../../components/ui';
import { previewRetention } from './actions';
import {
  DEMO_RETENTION_FAILED,
  DEMO_RETENTION_GOOD,
  DEMO_RETENTION_NO_SETTINGS,
  DEMO_RETENTION_PREVIEW,
  DEMO_RETENTION_RUNS,
  DEMO_RETENTION_SETTINGS,
  DEMO_RETENTION_VERSIONS,
} from './retention-preview-data';

export function RetentionPreview() {
  return (
    <>
      <Card title="Conservazione: giorni mai scelti (demo)" className="span-6">
        <RetentionState summary={DEMO_RETENTION_NO_SETTINGS} />
        <RetentionRunPanel summary={DEMO_RETENTION_NO_SETTINGS} action={previewRetention} />
      </Card>
      <Card title="Giorni da tenere: valore proposto (demo)" className="span-6">
        <RetentionSettingsForm settings={DEMO_RETENTION_SETTINGS.none} preview={null} action={previewRetention} />
      </Card>
      <Card title="Conservazione: pulizie riuscite (demo)" className="span-6">
        <RetentionState summary={DEMO_RETENTION_GOOD} />
        <RetentionRunPanel summary={DEMO_RETENTION_GOOD} action={previewRetention} />
      </Card>
      <Card title="Giorni da tenere: anteprima e conferma (demo)" className="span-6">
        <RetentionSettingsForm settings={DEMO_RETENTION_SETTINGS.saved} preview={DEMO_RETENTION_PREVIEW} action={previewRetention} />
      </Card>
      <Card title="Conservazione: ultima pulizia non riuscita (demo)" className="span-6">
        <RetentionState summary={DEMO_RETENTION_FAILED} />
      </Card>
      <Card title="Che cosa si toglie (demo)" className="span-6">
        <RetentionScope />
      </Card>
      <Card title="Versioni delle impostazioni di conservazione (demo)" className="span-12">
        <RetentionSettingsVersions versions={DEMO_RETENTION_VERSIONS} />
      </Card>
      <Card title="Pulizie (demo)" className="span-12">
        <RetentionRunsTable items={DEMO_RETENTION_RUNS} caption="Pulizie dimostrative, dalla più recente" />
      </Card>
    </>
  );
}
