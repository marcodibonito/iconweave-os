// Backup con dati dimostrativi (anteprima dello stile, solo in sviluppo): non configurati (passi mancanti, «Copia adesso»
// spento col motivo, valori proposti nei campi); copie buone con una prova recente riuscita; prova fallita su una copia
// manomessa con la scheda; copia recuperata al risveglio, turno dovuto, copia vecchia a pianificazione spenta. Nessuna chiamata all'API: i moduli rispondono con un esempio.
import {
  BackupObjectives,
  BackupRequestPanel,
  BackupRunDetailView,
  BackupRunsTable,
  BackupSettingsForm,
  BackupSettingsVersions,
  BackupSteps,
  NotExternalNotice,
  RestoreTestPanel,
} from '../../components/backups';
import { Card } from '../../components/ui';
import { previewBackup } from './actions';
import {
  DEMO_BACKUP_RUNS,
  DEMO_BACKUP_VERSIONS,
  DEMO_GOOD_DETAIL,
  DEMO_RECOVERED_DETAIL,
  DEMO_SUMMARY_DUE,
  DEMO_SUMMARY_GOOD,
  DEMO_SUMMARY_NOT_CONFIGURED,
  DEMO_SUMMARY_RECOVERED,
  DEMO_SUMMARY_STALE_UNSCHEDULED,
  DEMO_SUMMARY_TAMPERED,
  DEMO_TAMPERED_DETAIL,
} from './backup-preview-data';

export function BackupPreview() {
  return (
    <>
      <div className="span-12">
        <NotExternalNotice />
      </div>
      <Card title="Backup: non configurati (demo)" className="span-6">
        <BackupSteps summary={DEMO_SUMMARY_NOT_CONFIGURED} />
        <BackupRequestPanel summary={DEMO_SUMMARY_NOT_CONFIGURED} action={previewBackup} />
      </Card>
      <Card title="Impostazioni mai salvate: valori proposti (demo)" className="span-6">
        <BackupSettingsForm settings={DEMO_SUMMARY_NOT_CONFIGURED.settings} action={previewBackup} />
      </Card>
      <Card title="Copie buone, prova recente riuscita (demo)" className="span-6">
        <BackupObjectives summary={DEMO_SUMMARY_GOOD} />
        <BackupRequestPanel summary={DEMO_SUMMARY_GOOD} action={previewBackup} />
      </Card>
      <Card title="Prova fallita su una copia manomessa (demo)" className="span-6">
        <BackupObjectives summary={DEMO_SUMMARY_TAMPERED} />
      </Card>
      <Card title="Copia recuperata al risveglio (demo)" className="span-6">
        <BackupObjectives summary={DEMO_SUMMARY_RECOVERED} />
      </Card>
      <Card title="Turno dovuto, la copia sta per partire (demo)" className="span-6">
        <BackupObjectives summary={DEMO_SUMMARY_DUE} />
      </Card>
      <Card title="Copia vecchia con la pianificazione spenta (demo)" className="span-6">
        <BackupObjectives summary={DEMO_SUMMARY_STALE_UNSCHEDULED} />
      </Card>
      <Card title="Versioni delle impostazioni (demo)" className="span-12">
        <BackupSettingsVersions versions={DEMO_BACKUP_VERSIONS} />
      </Card>
      <Card title="Copie e prove (demo)" className="span-12">
        <BackupRunsTable items={DEMO_BACKUP_RUNS} caption="Copie e prove dimostrative, dalla più recente" />
      </Card>
      <div className="span-12">
        <h2 className="ui-step-title">Scheda della prova fallita (demo)</h2>
        <BackupRunDetailView run={DEMO_TAMPERED_DETAIL} />
      </div>
      <div className="span-12">
        <h2 className="ui-step-title">Scheda di una copia recuperata (demo)</h2>
        <BackupRunDetailView run={DEMO_RECOVERED_DETAIL} />
      </div>
      <div className="span-12">
        <h2 className="ui-step-title">Scheda di una copia buona (demo)</h2>
        <BackupRunDetailView run={DEMO_GOOD_DETAIL} />
        <RestoreTestPanel run={DEMO_GOOD_DETAIL} action={previewBackup} />
      </div>
    </>
  );
}
