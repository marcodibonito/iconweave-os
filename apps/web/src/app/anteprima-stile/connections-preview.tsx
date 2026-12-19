// Anteprima dei collegamenti da rinnovare (solo in sviluppo): gli stessi componenti di Impostazioni e delle pagine dei
// servizi, con dati dimostrativi; poi la fascia dei dati letti da tempo.
import { ConnectionBanner, ConnectionList } from '../../components/connections';
import { DataAgeBanner } from '../../components/data-age';
import { Card } from '../../components/ui';
import { DEMO_CONNECTIONS } from './connections-preview-data';

export function ConnectionsPreview() {
  return (
    <>
      <Card title="Collegamenti da rinnovare (demo)" className="span-5">
        <ConnectionList connections={DEMO_CONNECTIONS} />
      </Card>
      <Card title="Fascia nelle pagine del servizio (demo)" className="span-7">
        <ConnectionBanner connections={DEMO_CONNECTIONS} only={['calendar']} />
      </Card>
      <Card title="Dati letti da tempo (demo)" className="span-12">
        <div className="conn-list">
          <DataAgeBanner connections={DEMO_CONNECTIONS} area="invoices" />
          <DataAgeBanner connections={DEMO_CONNECTIONS} area="accounts" />
          <DataAgeBanner connections={DEMO_CONNECTIONS} area="reminders" />
          <DataAgeBanner connections={DEMO_CONNECTIONS} area="mail" />
        </div>
      </Card>
    </>
  );
}
