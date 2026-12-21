// Anteprima degli indirizzi letti da Fatture in Cloud (puntate 102 e 103, solo in sviluppo): gli stessi componenti delle schede,
// delle importazioni e dei solleciti, con dati dimostrativi.
import { type ClientWithoutAddress, FIC_CONTACT_OPERATIONS, FIC_RESOURCE, type FicConnectionResponse } from '@iconweave/contracts';
import { ClientsWithoutAddressCard, contactEmailCell, ContactReadsStatus, FicEmailChoiceCard, MissingAddressNotice } from '../../components/fic-email';
import { Card, DataList } from '../../components/ui';
import { previewSubmit } from './actions';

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

/** Indirizzo di 253 caratteri (il massimo è 254): deve andare a capo. */
const LONG_ADDRESS = `${'amministrazione.fornitori'.repeat(2)}@${'ufficio-contabilita.'.repeat(9)}rossi-impianti.example`;

const blank = { currency: 'EUR', ficEmail: null, ficEmailState: null, ficEmailOptions: [] };
const DEMO_CLIENTS: ClientWithoutAddress[] = [
  { ...blank, clientId: 'demo-1', clientName: 'Rossi Costruzioni Srl', overdueTotal: '9760.00', ficEmailState: 'multiple', ficEmailOptions: ['info@rossi.example', 'contabilita@rossi.example', LONG_ADDRESS] },
  { ...blank, clientId: 'demo-2', clientName: 'Bianchi Impianti', overdueTotal: '6832.00', ficEmailState: 'only_certified' },
  { ...blank, clientId: 'demo-3', clientName: 'Verdi & Figli', overdueTotal: '1220.00', ficEmailState: 'invalid' },
  { ...blank, clientId: 'demo-4', clientName: 'Neri Studio', overdueTotal: '610.00', ficEmailState: 'none' },
  { ...blank, clientId: 'demo-5', clientName: 'Gialli Servizi', overdueTotal: '305.00' },
  { ...blank, clientId: 'demo-6', clientName: 'Viola Trasporti', overdueTotal: '122.00', ficEmail: 'info@viola.example', ficEmailState: 'valid' },
];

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
          <MissingAddressNotice withoutAddress={{ count: 5, clientEmailsReadAt: null, clients: [] }} />
          <MissingAddressNotice withoutAddress={{ count: 6, clientEmailsReadAt: '2026-12-21T07:05:00.000Z', clients: DEMO_CLIENTS }} />
        </div>
      </Card>
      <ClientsWithoutAddressCard clients={DEMO_CLIENTS} action={() => previewSubmit} />
      <FicEmailChoiceCard
        contact={{ name: 'Fornitore di prova', email: null, ficEmail: null, ficEmailState: 'multiple', ficEmailOptions: ['ordini@fornitore.example', 'info@fornitore.example'] }}
        action={previewSubmit}
      />
    </>
  );
}
