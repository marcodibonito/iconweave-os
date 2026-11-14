import type { LedgerEntryResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonBlock, LedgerStatusPill, LevelPill, OperationName } from '../../../../components/governance';
import { Card, DataList, Notice } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { centsText, LEDGER_STATUS } from '../../../../lib/governance-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Azione del registro · Iconweave OS' };

export default async function LedgerEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/impostazioni/registro/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<LedgerEntryResponse>(`/ledger/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="registro" title="Azione del registro" back={{ href: '/impostazioni/registro', label: 'Registro delle azioni' }}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const entry = result.data;
  const uncertain = entry.status === 'UNKNOWN' || entry.status === 'RECONCILING' || entry.status === 'EXECUTING';

  return (
    <SettingsFrame
      tab="registro"
      title="Azione del registro"
      back={{ href: '/impostazioni/registro', label: 'Registro delle azioni' }}
      meta={
        <>
          <LedgerStatusPill status={entry.status} />
          <span>Agente {entry.agentKey}</span>
          <span>{formatDateTime(entry.createdAt)}</span>
        </>
      }
    >
      <Notice tone={entry.status === 'UNKNOWN' ? 'error' : 'info'}>
        {LEDGER_STATUS[entry.status].text}
        {uncertain &&
          (entry.operationType.startsWith('calendar.')
            ? ' Per gli eventi del calendario il sistema non riprova: alla prossima sincronizzazione legge l’evento, che fa da prova, e chiude l’esito.'
            : ' La riconciliazione manuale con prova non è ancora disponibile.')}
      </Notice>
      <div className="grid">
        <Card title="Azione" className="span-7">
          <DataList
            items={[
              { label: 'Operazione', value: <OperationName type={entry.operationType} /> },
              { label: 'Livello', value: <LevelPill level={entry.riskLevel} /> },
              { label: 'Stato', value: <LedgerStatusPill status={entry.status} /> },
              { label: 'Agente', value: entry.agentKey },
              { label: 'Fornitore', value: entry.provider },
              { label: 'Tentativi', value: String(entry.attemptCount) },
              { label: 'Policy applicata', value: `Versione ${entry.policyVersion}` },
              { label: 'Costo', value: entry.costCents === null ? null : centsText(entry.costCents) },
              { label: 'Ultimo errore', value: entry.lastError },
              { label: 'Prenotazione fino al', value: entry.leaseExpiresAt && formatDateTime(entry.leaseExpiresAt) },
              { label: 'Creata', value: formatDateTime(entry.createdAt) },
              { label: 'Aggiornata', value: formatDateTime(entry.updatedAt) },
            ]}
          />
          <p className="ui-button-row">
            <Link href={`/impostazioni/audit?azione=${entry.id}`}>Eventi dell&apos;audit di questa azione</Link>
          </p>
        </Card>
        <Card title="Identità" className="span-5">
          <DataList
            items={[
              { label: 'Azione logica', value: <code className="gov-code">{entry.logicalActionId}</code> },
              { label: 'Chiave di idempotenza', value: <code className="gov-code">{entry.idempotencyKey}</code> },
              { label: 'Hash del payload', value: <code className="gov-code">{entry.payloadHash}</code> },
              { label: 'Riga del registro', value: <code className="gov-code">{entry.id}</code> },
              { label: 'Operazione remota', value: entry.remoteOperationId && <code className="gov-code">{entry.remoteOperationId}</code> },
              { label: 'Attività', value: entry.taskId && <code className="gov-code">{entry.taskId}</code> },
              {
                label: 'Consenso del proprietario',
                value: entry.approvalId && (
                  <Link href={`/approvazioni/${encodeURIComponent(entry.approvalId)}`} className="gov-code">
                    {entry.approvalId}
                  </Link>
                ),
              },
            ]}
          />
        </Card>
        <Card title="Payload" className="span-12">
          <JsonBlock value={entry.payload} label="Payload dell'azione" />
        </Card>
        <Card title="Risultato" className="span-6">
          <JsonBlock value={entry.result} label="Risultato dell'azione" />
        </Card>
        <Card title="Prova della riconciliazione" className="span-6">
          <JsonBlock value={entry.reconciliationEvidence} label="Prova della riconciliazione" />
        </Card>
      </div>
    </SettingsFrame>
  );
}
