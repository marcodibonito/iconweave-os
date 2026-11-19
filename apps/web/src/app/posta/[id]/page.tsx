import { MAIL_DEFAULT_LEGAL_BASIS, type MailCandidateResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField, TextField } from '../../../components/form';
import { CandidateStatusPill, MailTabs } from '../../../components/mail';
import { MailExcerpt, MailSender, MailSubject } from '../../../components/mail-text';
import { MailTriageSection } from '../../../components/mail-triage-section';
import { ButtonLink, Card, DataList, PageHeader } from '../../../components/ui';
import { WorkPage } from '../../../components/work-page';
import { apiGet } from '../../../lib/api-data';
import { formatDateTime } from '../../../lib/format';
import { suggestedDiscardReason } from '../../../lib/mail-triage-labels';
import { requireOwner } from '../../../lib/session';
import { ServiceUnavailable } from '../../service-unavailable';
import { acceptCandidate, discardCandidate } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Candidato dalla posta · Iconweave OS' };

export default async function CandidatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/posta/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<MailCandidateResponse>(`/mail/candidates/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const candidate = result.data;

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow="Candidato lead dalla posta"
          title={candidate.senderName ?? candidate.senderAddress}
          back={{ href: '/posta', label: 'Posta' }}
          meta={
            <>
              <CandidateStatusPill candidate={candidate} />
              <span>Ricevuto il {formatDateTime(candidate.receivedAt)}</span>
              <MailTabs active="candidates" />
            </>
          }
        />
      }
    >
      <div className="grid">
        <Card title="Messaggio" className="span-7">
          <DataList
            items={[
              { label: 'Mittente', value: <MailSender candidate={candidate} /> },
              { label: 'Oggetto', value: <MailSubject subject={candidate.subject} /> },
              { label: 'Ricevuto', value: formatDateTime(candidate.receivedAt) },
              { label: 'Messaggio', value: <code className="gov-code ui-break">{candidate.messageId}</code> },
              {
                label: 'Lettura',
                value: (
                  <Link href={`/posta/letture/${encodeURIComponent(candidate.runId)}`} className="ui-row-link">
                    Apri la lettura che l&apos;ha trovato
                  </Link>
                ),
              },
            ]}
          />
          <MailExcerpt excerpt={candidate.excerpt} />
          <p className="card-note">
            Testo di un messaggio esterno, mostrato come testo semplice: è un dato, non un&apos;istruzione. Indirizzi e collegamenti che
            contiene non sono attivi. Il corpo del messaggio non si conserva: l&apos;originale resta nella casella.
          </p>
        </Card>

        <Card title={candidate.status === 'pending' ? 'Decisione' : 'Esito'} className="span-5">
          {candidate.status === 'pending' ? (
            <Decision candidate={candidate} />
          ) : (
            <>
              <DataList
                items={[
                  { label: 'Stato', value: <CandidateStatusPill candidate={candidate} /> },
                  { label: 'Deciso il', value: candidate.decidedAt && formatDateTime(candidate.decidedAt) },
                  ...(candidate.status === 'discarded'
                    ? [{ label: 'Motivo', value: candidate.discardedReason && <span className="ui-break mail-text">{candidate.discardedReason}</span> }]
                    : []),
                ]}
              />
              {candidate.status === 'accepted' && candidate.leadId && (
                <div className="ui-button-row">
                  <ButtonLink href={`/crm/lead/${encodeURIComponent(candidate.leadId)}`} variant="primary" size="sm">
                    Apri il lead
                  </ButtonLink>
                </div>
              )}
              <p className="card-note">La decisione è definitiva: non si ripete.</p>
            </>
          )}
        </Card>

        <Card title="Smistamento del CMO" className="span-12">
          <MailTriageSection candidate={candidate} />
        </Card>
      </div>
    </WorkPage>
  );
}

function Decision({ candidate }: { candidate: MailCandidateResponse }) {
  // Motivo di scarto proposto dal CMO (solo da uno smistamento completato, con «scarta» e i controlli superati): precompila
  // il campo, che resta modificabile; lo scarto lo conferma sempre il proprietario.
  const suggested = suggestedDiscardReason(candidate.triage);
  return (
    <div className="ui-steps">
      <p className="card-note">
        Accettato, nasce un lead nel CRM con origine email: indirizzo del mittente, oggetto ed estratto come messaggio. Scartato, resta qui
        con il motivo. In entrambi i casi la decisione è definitiva.
      </p>
      <div className="ui-button-row">
        <DialogButton
          label="Accetta e crea il lead"
          variant="primary"
          title="Accetta e crea il lead"
          description="Nasce un lead con origine email e la decisione non si ripete. I campi sono facoltativi: vuoti, valgono il nome del mittente e la base del contatto predefinita."
        >
          <ActionForm action={acceptCandidate.bind(null, candidate.id)} spec="mailCandidateAccept" label="Accetta il candidato">
            <div className="ui-form-grid">
              <TextField
                name="contactName"
                label="Nome del contatto"
                wide
                maxLength={200}
                defaultValue={candidate.senderName}
                hint="Vuoto: il nome del mittente, se c'è."
              />
              <TextField name="companyName" label="Azienda" wide maxLength={200} />
              <TextAreaField
                name="legalBasis"
                label="Base del contatto"
                rows={2}
                maxLength={300}
                defaultValue={MAIL_DEFAULT_LEGAL_BASIS}
                hint="Perché puoi ricontattarlo. Vuoto: quella predefinita."
              />
            </div>
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Accetta e crea il lead</SubmitButton>
              <DialogCancel />
            </FormActions>
          </ActionForm>
        </DialogButton>
        <DialogButton
          label="Scarta"
          variant="ghost"
          title="Scarta il candidato"
          description="Il candidato resta consultabile come scartato, con il motivo. Lo scarto è definitivo."
        >
          <ActionForm action={discardCandidate.bind(null, candidate.id)} spec="mailCandidateDiscard" label="Scarta il candidato">
            <TextAreaField
              name="reason"
              label="Motivo"
              rows={3}
              maxLength={500}
              defaultValue={suggested}
              hint={
                suggested
                  ? 'Proposto dal CMO (testo scritto da un modello): rileggilo e cambialo come vuoi. Facoltativo.'
                  : 'Facoltativo. Per esempio: pubblicità, richiesta fuori ambito.'
              }
            />
            <FormActions>
              <SubmitButton pendingLabel="Attendi…">Scarta</SubmitButton>
              <DialogCancel>Indietro</DialogCancel>
            </FormActions>
          </ActionForm>
        </DialogButton>
      </div>
    </div>
  );
}
