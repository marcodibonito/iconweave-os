import type { OutboundEmailDetailResponse, OutboundReminderItemResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PlainText } from '../../../../components/approvals';
import { AutoRefresh } from '../../../../components/auto-refresh';
import { EmailAttachmentFacts } from '../../../../components/email-attachment';
import { MailTabs } from '../../../../components/mail';
import { OutboundEmailFacts, OutboundStatePill } from '../../../../components/outbound-emails';
import { ButtonLink, Card, type Column, DataList, DataTable, Notice, PageHeader } from '../../../../components/ui';
import { WorkPage } from '../../../../components/work-page';
import { apiGet } from '../../../../lib/api-data';
import { countLabel, formatAmount, formatDate } from '../../../../lib/format';
import { LEDGER_STATUS, RULE_TEXT } from '../../../../lib/governance-labels';
import { PROPOSAL_STATUS } from '../../../../lib/crm-labels';
import { attachmentDownloadHref, changesByItself, isUuid, needsReconciliation, OUTBOUND_ORIGIN, OUTBOUND_STATE, proposalHref } from '../../../../lib/outbound-email-labels';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Email in uscita · Iconweave OS' };

export default async function OutboundEmailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const href = `/posta/inviate/${encodeURIComponent(id)}`;
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<OutboundEmailDetailResponse>(`/outbound-emails/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind !== 'ok') return <ServiceUnavailable retryHref={href} />;
  const email = result.data;
  const state = OUTBOUND_STATE[email.state.code];
  const approvalHref = isUuid(email.approvalId) ? `/approvazioni/${encodeURIComponent(email.approvalId)}` : null;
  const ledgerHref = email.ledgerId && isUuid(email.ledgerId) ? `/impostazioni/registro/${encodeURIComponent(email.ledgerId)}` : null;
  const reasonCode = email.state.reason?.code ?? null;
  // Per una regola del Governor, la sua frase (il motivo dell'API è generico); un controllo del dominio o un errore del
  // fornitore hanno già il motivo per esteso.
  const reasonRule = reasonCode ? (RULE_TEXT[reasonCode] ?? null) : null;

  return (
    <WorkPage
      section="posta"
      header={
        <PageHeader
          eyebrow={`Email in uscita · ${OUTBOUND_ORIGIN[email.origin]?.label.toLowerCase() ?? email.origin}`}
          title={email.subject.trim() === '' ? '(senza oggetto)' : email.subject}
          back={{ href: '/posta/inviate', label: 'Email in uscita' }}
          meta={
            <>
              <OutboundStatePill state={email.state} />
              <span className="mail-text">A {email.to}</span>
              <MailTabs active="sent" />
            </>
          }
        />
      }
    >
      <AutoRefresh active={changesByItself(email.state.code)} />
      <Notice tone={state?.notice ?? 'info'}>
        <strong>{email.state.label}.</strong> {state?.text}
        {email.state.reason && (
          <>
            {' '}
            Motivo
            {email.state.reason.code && !email.state.reason.text.startsWith(email.state.reason.code) ? ` (${email.state.reason.code})` : ''}:{' '}<span className="mail-text">{email.state.reason.text}</span>
            {reasonRule && ` ${reasonRule}`}
          </>
        )}
      </Notice>

      <div className="grid">
        {needsReconciliation(email.state.code) && ledgerHref && (
          <Card title="Chiarisci l’esito" className="span-12">
            <p className="card-note">
              La email non viene rimandata: un secondo invio potrebbe arrivare due volte. Dal registro delle azioni chiedi la verifica presso
              Gmail (cerca questo messaggio tra gli inviati, è solo una lettura); se non conclude, chiudi tu l&apos;esito a mano con la prova.
            </p>
            <div className="ui-button-row">
              <ButtonLink href={ledgerHref} variant="primary" size="sm">
                Apri la riconciliazione nel registro
              </ButtonLink>
            </div>
          </Card>
        )}

        <Card title="Testo esatto" className="span-7">
          <p className="card-note">
            Ciò che riceve (o riceverebbe) il destinatario, come testo semplice: nessun markup interpretato, gli indirizzi web non sono
            collegamenti.
          </p>
          <DataList items={[{ label: 'Oggetto', value: <PlainText value={email.subject} /> }]} />
          <div className="em-body" aria-label="Testo esatto della email">
            <PlainText value={email.body} />
          </div>
        </Card>

        <Card title="Dati" className="span-5">
          <OutboundEmailFacts email={email} />
          <div className="ui-button-row">
            {approvalHref && (
              <ButtonLink href={approvalHref} size="sm" variant={email.state.code === 'awaiting_approval' ? 'primary' : 'secondary'}>
                {email.state.code === 'awaiting_approval' ? 'Decidi nella richiesta di consenso' : 'Apri la richiesta di consenso'}
              </ButtonLink>
            )}
            {ledgerHref && (
              <ButtonLink href={ledgerHref} size="sm">
                Apri nel registro delle azioni
              </ButtonLink>
            )}
          </div>
          {email.ledgerStatus && (
            <p className="card-note">
              Riga del registro: {LEDGER_STATUS[email.ledgerStatus].label.toLowerCase()}. {LEDGER_STATUS[email.ledgerStatus].text}
            </p>
          )}
        </Card>

        {email.attachment && (
          <Card title="Allegato" className="span-12">
            <EmailAttachmentFacts attachment={email.attachment} downloadHref={attachmentDownloadHref(email.id)} />
          </Card>
        )}

        {email.proposal && (
          <Card title="Offerta" className="span-12">
            <DataList
              items={[
                {
                  label: 'Versione',
                  value: (
                    <Link href={proposalHref(email.proposal)}>
                      Offerta v{email.proposal.version} — <span className="mail-text">{email.proposal.opportunityTitle}</span>
                    </Link>
                  ),
                },
                { label: 'Stato della versione', value: PROPOSAL_STATUS[email.proposal.proposalStatus].label },
              ]}
            />
            <p className="card-note">
              {email.proposal.current
                ? 'È l’email che decide lo stato della versione: diventa «Inviata» solo quando l’invio riesce, torna in bozza se non partirà più.'
                : 'Non decide più lo stato della versione: non è partita e la versione è tornata in bozza (da lì si può preparare una nuova email).'}
            </p>
          </Card>
        )}

        {email.origin === 'payment_reminder' && (
          <Card title="Rate comprese nel sollecito" className="span-12">
            {email.reminder && (
              <p className="card-note">
                Totale scaduto {formatAmount(email.reminder.totalAmount, email.reminder.currency)}, {countLabel(email.reminder.invoiceCount, 'fattura', 'fatture')},{' '}
                {countLabel(email.reminder.installmentCount, 'rata', 'rate')}; modello versione {email.reminder.templateVersion}. Importi e giorni
                di ritardo sono quelli del momento in cui l&apos;hai preparato.
              </p>
            )}
            <ReminderItems items={email.items} />
          </Card>
        )}

        <Card title="Responsabilità del contenuto" className="span-12">
          <ul className="em-facts">
            {email.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Card>
      </div>
    </WorkPage>
  );
}

function ReminderItems({ items }: { items: readonly OutboundReminderItemResponse[] }) {
  if (items.length === 0) return <p className="gov-empty">Nessuna rata registrata per questo sollecito.</p>;
  const columns: ReadonlyArray<Column<OutboundReminderItemResponse>> = [
    {
      header: 'Fattura',
      primary: true,
      cell: (item) =>
        isUuid(item.invoiceId) ? (
          <Link href={`/fatture/${encodeURIComponent(item.invoiceId)}`} className="ui-row-link mail-text">
            {item.invoiceNumber}
          </Link>
        ) : (
          <span className="mail-text">{item.invoiceNumber}</span>
        ),
    },
    { header: 'Data della fattura', cell: (item) => formatDate(item.issueDate) },
    { header: 'Scadenza della rata', cell: (item) => formatDate(item.dueDate) },
    { header: 'Giorni di ritardo', numeric: true, cell: (item) => String(item.daysOverdue) },
    { header: 'Residuo', numeric: true, cell: (item) => formatAmount(item.amount) },
  ];
  return <DataTable caption="Rate comprese nel sollecito" rows={items} columns={columns} rowKey={(item) => `${item.position}:${item.installmentId}`} />;
}
