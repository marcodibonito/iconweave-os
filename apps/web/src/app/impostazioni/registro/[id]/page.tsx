import { type LedgerEntryDetailResponse, NOTIFICATION_OPERATION, OUTBOUND_MAIL_OPERATION, readOutboundSendResult } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PlainText } from '../../../../components/approvals';
import { LiveTopics } from '../../../../components/live-updates';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { JsonBlock, LedgerStatusPill, LevelPill, OperationName } from '../../../../components/governance';
import { ManualProof, OverduePill, ReconciliationHistory, VerificationPill } from '../../../../components/reconciliation';
import { sendResultItems } from '../../../../components/outbound-emails';
import { ManualReconciliationForm } from '../../../../components/reconciliation-form';
import { Card, DataList, Notice, Pill } from '../../../../components/ui';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import { centsText, LEDGER_STATUS } from '../../../../lib/governance-labels';
import type { SearchParams } from '../../../../lib/list-params';
import {
  claimedAtText,
  isUncertain,
  MANUAL_CLOSE_BLOCK,
  OVERDUE_LABEL,
  RECONCILIATION_OUTCOMES,
  readReconciliationOutcome,
  VERIFICATION_OUTCOME,
} from '../../../../lib/reconciliation-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { closeLedgerEntryManually, requestLedgerVerification } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Azione del registro · Iconweave OS' };

export default async function LedgerEntryPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/impostazioni/registro/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<LedgerEntryDetailResponse>(`/ledger/${encodeURIComponent(id)}`);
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
  const reconciliation = entry.reconciliation;
  const uncertain = isUncertain(entry.status);
  const outcome = readReconciliationOutcome((await searchParams).esito);
  // Invio di email: identificativi con l'etichetta giusta (la forma del risultato è cambiata il 16/11/2026).
  const sendResult = entry.operationType === OUTBOUND_MAIL_OPERATION ? readOutboundSendResult(entry.result) : null;
  const showReconciliation = uncertain || reconciliation.manual !== null || reconciliation.lastVerification !== null;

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
      <LiveTopics topics={['ledger']} />
      {outcome && <Notice tone={RECONCILIATION_OUTCOMES[outcome].tone}>{RECONCILIATION_OUTCOMES[outcome].text}</Notice>}
      <Notice tone={entry.status === 'UNKNOWN' ? 'error' : 'info'}>
        {reconciliation.manual !== null ? manualStatusText(reconciliation.manual.outcome) : LEDGER_STATUS[entry.status].text}
        {uncertain && reconciliation.overdue && ` Incerta ${OVERDUE_LABEL.toLowerCase()}: va chiarita.`}
      </Notice>
      {entry.operationType === NOTIFICATION_OPERATION && (
        <Notice tone="info">
          Notifica Telegram al proprietario. Telegram non offre una verifica dell&apos;invio: se l&apos;esito è incerto, la verifica presso il
          fornitore risponde «non supportata»; dopo, guarda la conversazione con il bot e chiudila a mano come avvenuta o non avvenuta. La notifica non viene mai reinviata. Gli avvisi
          sono in <Link href="/impostazioni/notifiche">Impostazioni · Notifiche</Link>.
        </Notice>
      )}
      <div className="grid">
        {showReconciliation && (
          <Card
            title="Riconciliazione"
            className={uncertain ? 'span-12 gov-attention' : 'span-12'}
            action={
              <span className="ui-button-row">
                <OverduePill reconciliation={reconciliation} />
                <VerificationPill reconciliation={reconciliation} />
                {reconciliation.verificationPending && <Pill tone="medium">Verifica in coda o in corso</Pill>}
              </span>
            }
          >
            <DataList
              items={[
                { label: 'Incerta dal', value: reconciliation.uncertainSince && formatDateTime(reconciliation.uncertainSince) },
                {
                  label: 'Ultima verifica presso il fornitore',
                  value: reconciliation.lastVerification
                    ? `${VERIFICATION_OUTCOME[reconciliation.lastVerification.outcome].label}${
                        reconciliation.lastVerification.at ? `, ${formatDateTime(reconciliation.lastVerification.at)}` : ''
                      }.${uncertain ? ` ${VERIFICATION_OUTCOME[reconciliation.lastVerification.outcome].text}` : ''}`
                    : uncertain
                      ? 'Nessuna, finora.'
                      : null,
                },
              ]}
            />
            {uncertain && <ReconciliationCommands entry={entry} />}
          </Card>
        )}
        {reconciliation.manual !== null && (
          <Card title="Prova della chiusura a mano" className="span-12">
            <p className="card-note">Testo scritto dal proprietario, mostrato così com&apos;è: indirizzi e collegamenti non sono attivi.</p>
            <ManualProof manual={reconciliation.manual} />
          </Card>
        )}
        <Card title="Azione" className="span-7">
          <DataList
            items={[
              { label: 'Operazione', value: <OperationName type={entry.operationType} /> },
              { label: 'Livello', value: <LevelPill level={entry.riskLevel} /> },
              { label: 'Stato', value: <LedgerStatusPill status={entry.status} /> },
              { label: 'Agente', value: entry.agentKey },
              { label: 'Fornitore', value: entry.provider },
              { label: 'Tentativi', value: String(entry.attemptCount) },
              { label: 'Presa in carico', value: claimedAtText(entry) },
              { label: 'Policy applicata', value: `Versione ${entry.policyVersion}` },
              { label: 'Costo', value: entry.costCents === null ? null : centsText(entry.costCents) },
              { label: 'Ultimo errore', value: entry.lastError && <PlainText value={entry.lastError} /> },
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
          {sendResult && (
            <>
              <DataList items={sendResultItems(entry.remoteOperationId, sendResult)} />
              {sendResult.format === 'legacy' && (
                <p className="card-note">
                  Risultato scritto prima del 16/11/2026: il campo messageId qui sotto è l’identificativo proposto da Iconweave OS, che Gmail
                  ha sostituito con il proprio. Non è il Message-ID del messaggio.
                </p>
              )}
            </>
          )}
          <JsonBlock value={entry.result} label="Risultato dell'azione" />
        </Card>
        <Card title="Prova della riconciliazione" className="span-6">
          <JsonBlock value={entry.reconciliationEvidence} label="Prova della riconciliazione" />
        </Card>
        {entry.reconciliationHistory.length > 0 && (
          <Card title="Storia dell’esito incerto" className="span-12">
            <ReconciliationHistory history={entry.reconciliationHistory} />
          </Card>
        )}
      </div>
    </SettingsFrame>
  );
}

/** Stato di una riga chiusa a mano: l'esito l'ha dichiarato il proprietario, non il servizio esterno. */
function manualStatusText(outcome: 'occurred' | 'not_occurred'): string {
  return outcome === 'occurred'
    ? 'Chiusa a mano come avvenuta: l’esito l’hai dichiarato tu con la prova qui sotto, non viene dal servizio esterno. L’azione non si riesegue.'
    : 'Chiusa a mano come non avvenuta: l’esito l’hai dichiarato tu con la prova qui sotto, non viene dal servizio esterno. La stessa azione non si riesegue.';
}

/** I due comandi del proprietario su un'azione incerta, ognuno con che cosa fa e quando è disponibile. */
function ReconciliationCommands({ entry }: { entry: LedgerEntryDetailResponse }) {
  const reconciliation = entry.reconciliation;
  return (
    <div className="ui-steps">
      <section aria-label="Verifica presso il fornitore">
      <h3 className="ui-step-title">Verifica presso il fornitore</h3>
      <p className="card-note">
        Il worker chiede al servizio esterno, tramite il Tool Gateway, se l&apos;effetto c&apos;è. È solo una lettura: l&apos;azione non si
        riesegue mai. Con la prova dell&apos;effetto l&apos;azione risulta completata, con la prova dell&apos;assenza fallita; se la verifica non
        conclude o il fornitore non sa verificare, resta incerta e si apre la chiusura a mano. Funziona anche con l&apos;arresto di emergenza.
      </p>
      {reconciliation.verificationAllowed ? (
        <ActionForm action={requestLedgerVerification.bind(null, entry.id)} spec="ledgerVerification" label="Verifica presso il fornitore">
          <FormActions>
            <SubmitButton pendingLabel="Attendi…" variant="secondary">
              Verifica presso il fornitore
            </SubmitButton>
          </FormActions>
        </ActionForm>
      ) : (
        <p className="gov-empty">
          {reconciliation.verificationPending
            ? 'Verifica in coda o in corso: la pagina si aggiorna da sola. Se il worker non è avviato, resta in coda.'
            : 'Non disponibile in questo stato.'}
        </p>
      )}
      </section>

      <section aria-label="Chiudi a mano">
      <h3 className="ui-step-title">Chiudi a mano</h3>
      <p className="card-note">
        Se hai controllato tu presso il servizio, dichiara l&apos;esito con la prova: che cosa hai guardato e dove, e il riferimento
        dell&apos;effetto se è avvenuto, oppure come si evita un secondo effetto se non è avvenuto. La decisione è tua, resta nel registro e
        nell&apos;audit con il tuo nome e l&apos;ora, e non si annulla.
      </p>
      {reconciliation.manualCloseAllowed ? (
        <ManualReconciliationForm action={closeLedgerEntryManually.bind(null, entry.id)} />
      ) : (
        <p className="gov-empty">{reconciliation.manualCloseBlockedBy ? MANUAL_CLOSE_BLOCK[reconciliation.manualCloseBlockedBy] : 'Non disponibile.'}</p>
      )}
      </section>
    </div>
  );
}
