// Componenti di scadenzario, contratti, abbonamenti e F24 con dati dimostrativi (anteprima dello stile, solo in
// sviluppo). Nessuna chiamata all'API: le righe sono inventate e marcate "(demo)".
import type { DeadlineResponse, DeadlineState } from '@iconweave/contracts';
import { DeadlineItem, DeadlineList } from '../../components/deadlines';
import { Button, Card, Pill, StatTiles } from '../../components/ui';
import { CONTRACT_STATUS, DEADLINE_STATE, SUBSCRIPTION_STATUS, TAX_PAYMENT_STATUS } from '../../lib/accounting-labels';
import { isoDate, zonedParts } from '../../lib/calendar';

function shift(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function demo(
  id: string,
  title: string,
  dueOn: string,
  state: DeadlineState,
  kind: DeadlineResponse['kind'],
  origin: { label: string; counterparty: string | null; amount: string | null } | null,
): DeadlineResponse {
  return {
    id,
    kind,
    title,
    dueOn,
    noticeDays: 30,
    noticeFrom: dueOn,
    status: state === 'closed' ? 'closed' : state === 'cancelled' ? 'cancelled' : 'open',
    state,
    // Origine non trovata: nell'anteprima nessun collegamento porta a un record vero.
    origin: origin ? { table: 'demo', id, found: false, status: null, currency: 'EUR', ...origin } : null,
    ownerUserId: null,
    closedAt: null,
    closedBy: null,
    closureEvidence: state === 'closed' ? 'Quietanza n. 0000 (demo)' : null,
    createdAt: `${dueOn}T08:00:00Z`,
    updatedAt: `${dueOn}T08:00:00Z`,
  };
}

export function AccountingPreview() {
  const today = isoDate(zonedParts(new Date()));
  const rows = [
    demo('d1', 'F24 IVA di ottobre (demo)', shift(today, -3), 'overdue', 'f24', { label: 'F24', counterparty: null, amount: '1840.00' }),
    demo('d2', 'Rinnovo hosting (demo)', today, 'due_soon', 'subscription_renewal', { label: 'Hosting', counterparty: 'Fornitore Demo Srl', amount: '240.00' }),
    demo('d3', 'Fine contratto 2026-014 (demo)', shift(today, 12), 'due_soon', 'contract_renewal', { label: '2026-014', counterparty: 'Cliente Demo Srl', amount: '12000.00' }),
    demo('d4', 'Rinnovo PEC aziendale (demo)', shift(today, 60), 'open', 'manual', null),
    demo('d5', 'F24 IRES saldo (demo)', shift(today, -40), 'closed', 'f24', { label: 'F24', counterparty: null, amount: '3200.00' }),
  ];
  return (
    <Card title="Scadenzario (demo)" className="span-12">
      <div className="sampler">
        <StatTiles
          label="Conteggi dimostrativi"
          items={[
            { label: 'Scadute', value: 1, detail: 'Aperte con la data passata', href: '/anteprima-stile', tone: 'danger' },
            { label: 'In scadenza', value: 2, detail: 'Entro il preavviso', href: '/anteprima-stile', tone: 'orange', active: true },
            { label: 'Aperte', value: 4, detail: 'di cui 1 più avanti', href: '/anteprima-stile', tone: 'neutral' },
          ]}
        />
        <DeadlineList label="Scadenze dimostrative">
          {rows.map((deadline) => (
            <DeadlineItem
              key={deadline.id}
              deadline={deadline}
              today={today}
              actions={deadline.status === 'open' ? <Button size="sm" disabled>Chiudi</Button> : undefined}
            />
          ))}
        </DeadlineList>
        <div className="sampler-row">
          {Object.values(DEADLINE_STATE).map((state) => (
            <Pill key={`d-${state.label}`} tone={state.tone}>{state.label}</Pill>
          ))}
        </div>
        <div className="sampler-row">
          {Object.values(CONTRACT_STATUS).map((state) => (
            <Pill key={`c-${state.label}`} tone={state.tone}>Contratto {state.label.toLowerCase()}</Pill>
          ))}
        </div>
        <div className="sampler-row">
          {Object.values(SUBSCRIPTION_STATUS).map((state) => (
            <Pill key={`s-${state.label}`} tone={state.tone}>Abbonamento {state.label.toLowerCase()}</Pill>
          ))}
          {Object.values(TAX_PAYMENT_STATUS).map((state) => (
            <Pill key={`t-${state.label}`} tone={state.tone}>F24 {state.label.toLowerCase()}</Pill>
          ))}
        </div>
      </div>
    </Card>
  );
}
