// Anteprima degli indirizzi letti da Fatture in Cloud (puntata 102, solo in sviluppo): gli stessi componenti delle schede,
// delle importazioni e dei solleciti, con dati dimostrativi.
import { FIC_CONTACT_OPERATIONS, FIC_RESOURCE, type FicConnectionResponse } from '@iconweave/contracts';
import { contactEmailCell, ContactReadsStatus, MissingAddressNotice } from '../../components/fic-email';
import { Card, DataList } from '../../components/ui';

const DEMO_CONNECTION: FicConnectionResponse = {
  resource: FIC_RESOURCE,
  agentKey: 'cfo',
  permission: { allowed: true, checks: [] },
  optionalChecks: [
    { operationType: FIC_CONTACT_OPERATIONS.clients, allowed: true, ruleCode: 'ALLOWED', reason: 'Consentita' },
    { operationType: FIC_CONTACT_OPERATIONS.suppliers, allowed: false, ruleCode: 'CAPABILITY_MISSING', reason: 'Capability mancante' },
  ],
  configured: 'yes',
  lastRun: null,
  activeRun: null,
};

export function FicEmailPreview() {
  return (
    <>
      <Card title="Email da Fatture in Cloud (demo)" className="span-5">
        <DataList
          items={[
            { label: 'Riempita', value: contactEmailCell('amministrazione@rossi.example', 'amministrazione@rossi.example') },
            { label: 'Diversa', value: contactEmailCell('mario@bianchi.example', 'contabilita@bianchi.example') },
            { label: 'Tolta da te', value: contactEmailCell(null, 'info@verdi.example') },
            { label: 'Assente', value: contactEmailCell(null, null) },
          ]}
        />
      </Card>
      <Card title="Letture facoltative dell'anagrafica (demo)" className="span-7">
        <ContactReadsStatus connection={DEMO_CONNECTION} />
      </Card>
      <Card title="Solleciti senza indirizzo (demo)" className="span-12">
        <div className="conn-list">
          <MissingAddressNotice withoutAddress={{ count: 5, clientEmailsReadAt: null }} />
          <MissingAddressNotice withoutAddress={{ count: 1, clientEmailsReadAt: '2026-12-21T07:05:00.000Z' }} />
        </div>
      </Card>
    </>
  );
}
