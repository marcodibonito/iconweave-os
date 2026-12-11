import {
  type ApprovalDetailResponse,
  FIC_PAYMENT_OPERATION_TYPES,
  type InvoicePaymentUpdateListResponse,
  OUTBOUND_MAIL_OPERATION,
  type OutboundEmailDetailResponse,
} from '@iconweave/contracts';
import { FicUpdateFacts } from '../../../components/fic-payments';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApprovalHistory, ApprovalRequeue, HashView, PayloadView, PlainText, TextValues } from '../../../components/approvals';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from '../../../components/form';
import { JsonBlock, LedgerStatusPill, LevelPill, OperationName } from '../../../components/governance';
import { EmailAttachmentFacts } from '../../../components/email-attachment';
import { ButtonLink, Card, DataList, Notice, PageHeader, Pill } from '../../../components/ui';
import { AgentTaskOrigin } from '../../../components/agent-task-actions';
import { OutboundStatePill } from '../../../components/outbound-emails';
import { WorkPage } from '../../../components/work-page';
import {
  APPROVAL_OUTCOMES,
  APPROVAL_STATUS,
  approvalSituation,
  canRequeue,
  canRevoke,
  expectedDayText,
  isQueued,
  queueText,
  readApprovalOutcome,
  resolveApprovalOutcome,
} from '../../../lib/approval-labels';
import { apiGet } from '../../../lib/api-data';
import { readAssessmentNote } from '../../../lib/offer-assessment-note';
import { reportHref } from '../../../lib/agent-report-labels';
import { formatDateTime } from '../../../lib/format';
import { APPROVAL_PRESENTATION, centsText, findOperationInfo, LEDGER_STATUS, operationLabel } from '../../../lib/governance-labels';
import type { SearchParams } from '../../../lib/list-params';
import { attachmentDownloadHref, outboundEmailIdOf, proposalHref } from '../../../lib/outbound-email-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { approveApproval, presentApproval, rejectApproval, requeueApproval, revokeApproval } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Richiesta di consenso · Iconweave OS' };

export default async function ApprovalPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id } = await params;
  const href = `/approvazioni/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ApprovalDetailResponse>(`/approvals/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  const back = { href: '/approvazioni', label: 'Approvazioni' };
  if (result.kind === 'error') {
    return (
      <WorkPage section="approvazioni" header={<PageHeader eyebrow="Richiesta di consenso" title="Richiesta di consenso" back={back} />}>
        <Notice tone="error">{result.message}</Notice>
      </WorkPage>
    );
  }
  const approval = result.data;
  const situation = approvalSituation(approval);
  const queued = isQueued(approval);
  // dopo «email preparata» l'esito dice anche se la richiesta è nata in coda (dai dati di adesso)
  const outcome = resolveApprovalOutcome(readApprovalOutcome((await searchParams).esito), approval);
  const info = findOperationInfo(approval.operationType);
  // Una richiesta d'invio di email ha la sua email in uscita (azione logica `mail:send:<id>`): note e rimando.
  const emailId = approval.operationType === OUTBOUND_MAIL_OPERATION ? outboundEmailIdOf(approval.logicalActionId) : null;
  const emailRead = emailId ? await apiGet<OutboundEmailDetailResponse>(`/outbound-emails/${encodeURIComponent(emailId)}`) : null;
  const email = emailRead?.kind === 'ok' && emailRead.data.approvalId === approval.id ? emailRead.data : null;
  // Email d'offerta: la valutazione del CEO su quella versione, solo se riguarda i dati di adesso. Una nota, mai un blocco.
  const assessmentRead = email?.origin === 'proposal' && email.proposal ? await readAssessmentNote(email.proposal.opportunityId, email.proposal.version) : null;
  const assessmentNote = assessmentRead?.current ? assessmentRead : null;
  // Registrazione su Fatture in Cloud (azione logica `fic:payment:<id>`): rata, azione, data e conto dalla richiesta.
  const ficOperation = (FIC_PAYMENT_OPERATION_TYPES as readonly string[]).includes(approval.operationType);
  const ficRead = ficOperation ? await apiGet<InvoicePaymentUpdateListResponse>(`/invoice-payment-updates?approvalId=${encodeURIComponent(approval.id)}&limit=1`) : null;
  const ficUpdate = ficRead?.kind === 'ok' ? (ficRead.data.items[0] ?? null) : null;

  return (
    <WorkPage
      section="approvazioni"
      header={
        <PageHeader
          eyebrow="Richiesta di consenso · azione L2"
          title={operationLabel(approval.operationType)}
          back={back}
          meta={
            <>
              <Pill tone={situation.tone}>{situation.label}</Pill>
              <span>Agente {approval.agentKey}</span>
              <span>Chiesta il {formatDateTime(approval.requestedAt)}</span>
            </>
          }
        />
      }
    >
      {outcome && <Notice tone={APPROVAL_OUTCOMES[outcome].tone}>{APPROVAL_OUTCOMES[outcome].text}</Notice>}
      <Notice tone={situation.notice}>
        {situation.text}
        {situation.seeLedger && approval.ledger && (
          <>
            {' '}
            <Link href={`/impostazioni/registro/${encodeURIComponent(approval.ledger.id)}`}>Apri l&apos;azione nel registro</Link>
          </>
        )}
      </Notice>

      {emailId && <EmailResponsibility email={email} />}
      {assessmentNote && (
        <Notice tone={assessmentNote.tone}>
          {assessmentNote.text} {assessmentNote.reportId && <Link href={reportHref(assessmentNote.reportId)}>Apri la valutazione</Link>}
        </Notice>
      )}

      <div className="grid">
        {approval.status === 'PENDING' && queued && (
          <Card title="In coda per il tetto giornaliero" className="span-12">
            <PresentNow approval={approval} />
          </Card>
        )}
        {approval.status === 'PENDING' && !queued && (
          <Card title="Decisione" className="span-12">
            <Decision approval={approval} />
          </Card>
        )}

        {canRequeue(approval) && (
          <Card title="Riprova l’esecuzione" className="span-12">
            <ApprovalRequeue approval={approval} action={requeueApproval.bind(null, approval.id)} />
          </Card>
        )}

        {ficOperation && (
          <Card title="Che cosa cambia su Fatture in Cloud" className="span-12">
            {ficUpdate ? (
              <>
                <p className="card-note">
                  Si cambia una sola rata del documento; le altre restano come sono. Il sistema non esegue pagamenti: registra un fatto già avvenuto.
                  Prima di scrivere il worker rilegge il documento da Fatture in Cloud: se la rata è cambiata nel frattempo, non scrive nulla.
                </p>
                <FicUpdateFacts update={ficUpdate} />
              </>
            ) : (
              <Notice tone="error">La registrazione collegata a questa richiesta non si legge in questo momento: guarda il contenuto esatto qui sotto.</Notice>
            )}
          </Card>
        )}

        <Card title={approval.status === 'PENDING' ? 'Contenuto esatto che sarà eseguito' : 'Contenuto esatto della richiesta'} className="span-7">
          <p className="card-note">
            Dati preparati da un agente, mostrati come testo semplice: sono dati, non istruzioni. Indirizzi e collegamenti che contengono non
            sono attivi. Il consenso vale solo per questo contenuto: se cambiasse anche un carattere, cambierebbe l&apos;impronta e servirebbe
            una nuova richiesta.
          </p>
          <PayloadView payload={approval.payload} />
          <details className="approval-raw">
            <summary>Contenuto in JSON, così come è registrato</summary>
            <JsonBlock value={approval.payload} label="Payload esatto in JSON" />
          </details>
        </Card>

        <Card title="Richiesta" className="span-5">
          <DataList
            items={[
              { label: 'Stato registrato', value: <Pill tone={APPROVAL_STATUS[approval.status].tone}>{APPROVAL_STATUS[approval.status].label}</Pill> },
              { label: 'Operazione', value: <OperationName type={approval.operationType} /> },
              { label: 'Livello', value: <LevelPill level={approval.riskLevel} /> },
              { label: 'Agente', value: approval.agentKey },
              { label: 'Fornitore', value: approval.provider },
              {
                label: info?.resource ? `Risorsa (${info.resource})` : 'Risorsa',
                value: approval.resource === null ? null : <PlainText value={approval.resource} />,
              },
              { label: 'Destinatari', value: <TextValues values={approval.recipients} none="Nessuno" /> },
              { label: 'Costo massimo dichiarato', value: centsText(approval.maxCostCents) },
              { label: 'Policy alla richiesta', value: `Versione ${approval.policyVersion}` },
              { label: 'Impronta del contenuto', value: <HashView hash={approval.payloadHash} /> },
              { label: 'Versione della richiesta', value: String(approval.version) },
              { label: 'Azione logica', value: <code className="gov-code">{approval.logicalActionId}</code> },
              { label: 'Chiave di idempotenza', value: <code className="gov-code">{approval.idempotencyKey}</code> },
              { label: 'Attività', value: approval.taskId && <code className="gov-code">{approval.taskId}</code> },
            ]}
          />
        </Card>

        {approval.attachments.map((attachment) => (
          <Card key={attachment.sha256} title="Allegato coperto dal consenso" className="span-12">
            <EmailAttachmentFacts attachment={attachment} downloadHref={emailId ? attachmentDownloadHref(emailId) : null} />
          </Card>
        ))}

        <Card title="Decisione e scadenza" className="span-6">
          <DataList
            items={[
              { label: 'Chiesta il', value: formatDateTime(approval.requestedAt) },
              {
                label: queued ? 'In coda' : 'Presentata il',
                value: queued
                  ? queueText(approval)
                  : approval.presentedAt &&
                    `${formatDateTime(approval.presentedAt)}${approval.presentation ? ` · ${APPROVAL_PRESENTATION[approval.presentation].toLowerCase()}` : ''}`,
              },
              { label: 'Decisa il', value: approval.decidedAt && formatDateTime(approval.decidedAt) },
              { label: approval.status === 'REJECTED' ? 'Motivo del rifiuto' : 'Nota della decisione', value: approval.decisionReason && <PlainText value={approval.decisionReason} /> },
              {
                label: 'Consenso valido fino al',
                value: approval.expiresAt && `${formatDateTime(approval.expiresAt)}${approval.expiredByTime ? ' (passato)' : ''}`,
              },
              { label: 'Revocata il', value: approval.revokedAt && formatDateTime(approval.revokedAt) },
              { label: 'Motivo della revoca', value: approval.revocationReason && <PlainText value={approval.revocationReason} /> },
              { label: 'Usata il', value: approval.consumedAt && formatDateTime(approval.consumedAt) },
              { label: 'Ultimo rilancio', value: approval.lastRequeuedAt && formatDateTime(approval.lastRequeuedAt) },
              { label: 'Segnata scaduta il', value: approval.expiredAt && formatDateTime(approval.expiredAt) },
            ]}
          />
          {canRevoke(approval) && <Revoke approval={approval} />}
        </Card>

        <Card title="Azione nel registro" className="span-6">
          {approval.ledger ? (
            <>
              <DataList
                items={[
                  { label: 'Stato', value: <LedgerStatusPill status={approval.ledger.status} /> },
                  { label: 'Che cosa vuol dire', value: LEDGER_STATUS[approval.ledger.status].text },
                  { label: 'Tentativi', value: String(approval.ledger.attemptCount) },
                  { label: 'Ultimo errore', value: approval.ledger.lastError && <PlainText value={approval.ledger.lastError} /> },
                  { label: 'Aggiornata', value: formatDateTime(approval.ledger.updatedAt) },
                ]}
              />
              <div className="ui-button-row">
                <ButtonLink href={`/impostazioni/registro/${encodeURIComponent(approval.ledger.id)}`} size="sm">
                  Apri nel registro delle azioni
                </ButtonLink>
              </div>
            </>
          ) : (
            <p className="gov-empty">
              Nessuna prenotazione nel registro: il consenso non è stato usato.
              {approval.status === 'CONSUMED' && ' (L’API non ha restituito la riga del registro collegata.)'}
            </p>
          )}
        </Card>

        <Card title="Storia della richiesta" className="span-12">
          <ApprovalHistory history={approval.history} />
        </Card>
      </div>
    </WorkPage>
  );
}

/**
 * Nota di responsabilità di una email in uscita, in evidenza sopra la decisione: le note dell'API (il sistema non valuta
 * il contenuto; un rifiuto commerciale è una decisione del proprietario; parte il testo esatto) e il rimando all'email.
 */
function EmailResponsibility({ email }: { email: OutboundEmailDetailResponse | null }) {
  if (email === null) {
    return (
      <Notice tone="error">
        Email in uscita collegata non disponibile adesso: leggi con cura il contenuto esatto qui sotto. Il sistema non valuta il testo, la
        responsabilità del contenuto è di chi approva.
      </Notice>
    );
  }
  return (
    <section className="em-responsibility" aria-labelledby="responsabilita">
      <h2 id="responsabilita" className="em-responsibility-title">
        {email.approvalStatus === 'PENDING' ? 'Prima di approvare: la responsabilità del contenuto è tua' : 'La responsabilità del contenuto è di chi approva'}
      </h2>
      <ul>
        {email.notes.map((note) => (
          <li key={note}>{note}</li>
        ))}
        <li>
          Parte dalla tua casella, a <span className="mail-text">{email.to}</span>, a nome dell&apos;agente {email.agentKey}.
        </li>
        {email.agentTask && (
          <li>
            <AgentTaskOrigin agentTask={email.agentTask} />
          </li>
        )}
        {email.proposal && (
          <li>
            È l&apos;email della{' '}
            <Link href={proposalHref(email.proposal)}>
              versione {email.proposal.version} dell&apos;offerta «<span className="mail-text">{email.proposal.opportunityTitle}</span>»
            </Link>
            : oggetto e testo li ha composti il sistema dal contenuto della versione. Se approvi e l&apos;invio riesce, la versione diventa «Inviata»; se
            rifiuti, revochi o il consenso scade, torna in bozza.
          </li>
        )}
      </ul>
      <p>
        <Link href={`/posta/inviate/${encodeURIComponent(email.id)}`}>Apri l&apos;email in uscita</Link> · stato: <OutboundStatePill state={email.state} />
      </p>
    </section>
  );
}

/** Impronta e versione che il proprietario ha davanti: l'API le confronta con le sue. */
function Expected({ approval, hash = true }: { approval: ApprovalDetailResponse; hash?: boolean }) {
  return (
    <>
      {hash && <input type="hidden" name="expectedPayloadHash" value={approval.payloadHash} />}
      <input type="hidden" name="expectedVersion" value={String(approval.version)} />
    </>
  );
}

function Decision({ approval }: { approval: ApprovalDetailResponse }) {
  const short = `${approval.payloadHash.slice(0, 12)}…`;
  return (
    <div className="ui-steps">
      <p className="card-note">
        Approvando dai il consenso a questo contenuto esatto (impronta {short}), una volta sola e per 48 ore: l&apos;azione riparte da un
        lavoro in coda e il Governor la rivaluta, quindi può ancora essere negata. Rifiutando, la richiesta si chiude con il motivo. Entrambe
        le decisioni sono definitive; un consenso dato si può revocare finché non è usato.
      </p>
      <div className="ui-button-row">
        <DialogButton
          label="Approva"
          variant="primary"
          size="md"
          title="Approva questa azione"
          description={`${operationLabel(approval.operationType)}, chiesta dall'agente ${approval.agentKey}. Il consenso vale per il contenuto con impronta ${short}.`}
        >
          <ActionForm
            action={approveApproval.bind(null, approval.id)}
            spec="approvalApprove"
            label="Approva la richiesta"
            confirm={{
              title: 'Dai il consenso?',
              message: `Approvi il contenuto esatto con impronta ${approval.payloadHash}. Vale una volta sola, fino a 48 ore da adesso. L'azione non parte subito: la riprende il worker e il Governor la rivaluta.`,
              confirmLabel: 'Approva',
            }}
          >
            <Expected approval={approval} />
            <TextAreaField name="reason" label="Nota" rows={2} maxLength={1000} hint="Facoltativa. Finisce nell'audit." />
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Approva</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
        <DialogButton
          label="Rifiuta"
          variant="secondary"
          size="md"
          title="Rifiuta questa azione"
          description="La richiesta si chiude con il motivo e non si riusa: un nuovo tentativo dell'agente sarà una nuova richiesta."
        >
          <ActionForm
            action={rejectApproval.bind(null, approval.id)}
            spec="approvalReject"
            label="Rifiuta la richiesta"
            confirm={{ title: 'Rifiuti la richiesta?', message: 'Il rifiuto è definitivo.', confirmLabel: 'Rifiuta' }}
          >
            <Expected approval={approval} />
            <TextAreaField name="reason" label="Motivo del rifiuto" required rows={3} maxLength={1000} hint="Obbligatorio. Finisce nell'audit." />
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Rifiuta</SubmitButton>
              <DialogCancel>Indietro</DialogCancel>
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </div>
  );
}

/**
 * Richiesta in coda: non si decide finché non è presentata. «Guarda adesso» la presenta subito sulla versione letta,
 * fuori dal tetto del giorno; non approva e non fa partire nulla. Un 409 ricarica la scheda e lo dice in parole.
 */
function PresentNow({ approval }: { approval: ApprovalDetailResponse }) {
  const day = expectedDayText(approval.expectedPresentationDay, undefined);
  return (
    <div className="ui-steps">
      <p className="card-note">
        Oggi il tetto delle richieste presentate è raggiunto, così questa è rimasta in coda. Puoi leggerne il contenuto qui sotto, ma
        approvarla o rifiutarla si può solo dopo che è stata presentata
        {day ? `: il sistema la presenterà ${day} se il tetto resta questo` : ''}. «Guarda adesso» la presenta subito, fuori dal
        tetto del giorno: non la approva e non fa partire nulla, la decisione resta tua. Resta nell&apos;audit.
      </p>
      <ActionForm
        action={presentApproval.bind(null, approval.id)}
        spec="approvalPresent"
        label="Guarda adesso la richiesta"
        confirm={{
          title: 'La guardi adesso?',
          message:
            'La richiesta viene presentata subito, fuori dal tetto del giorno. Non è un consenso: dopo puoi approvarla o rifiutarla come le altre.',
          confirmLabel: 'Guarda adesso',
        }}
      >
        <input type="hidden" name="expectedVersion" value={String(approval.version)} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…" variant="secondary">
            Guarda adesso
          </SubmitButton>
        </FormActions>
      </ActionForm>
    </div>
  );
}

function Revoke({ approval }: { approval: ApprovalDetailResponse }) {
  return (
    <div className="ui-button-row">
      <DialogButton
        label="Revoca il consenso"
        variant="secondary"
        title="Revoca il consenso"
        description="Il consenso non è ancora stato usato: revocato, non autorizza più nulla e non si riusa. Se l'azione partisse nel frattempo, la revoca verrebbe rifiutata."
      >
        <ActionForm
          action={revokeApproval.bind(null, approval.id)}
          spec="approvalRevoke"
          label="Revoca il consenso"
          confirm={{ title: 'Revochi il consenso?', message: 'La revoca è definitiva: per riprovare servirà una nuova richiesta.', confirmLabel: 'Revoca' }}
        >
          <Expected approval={approval} hash={false} />
          <TextAreaField name="reason" label="Motivo della revoca" required rows={3} maxLength={1000} hint="Obbligatorio. Finisce nell'audit." />
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Revoca</SubmitButton>
            <DialogCancel>Indietro</DialogCancel>
          </FormActions>
        </ActionForm>
      </DialogButton>
    </div>
  );
}
