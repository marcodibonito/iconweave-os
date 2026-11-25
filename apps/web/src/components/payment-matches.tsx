// Riconciliazione delle rate delle fatture con i movimenti di banca e PayPal (puntata 57): proposte con «Conferma» e
// «Scarta», abbinamenti con «Annulla», situazione di rate e movimenti, sezioni «Riconciliazione» nella scheda del
// movimento e della fattura. Le proposte le fa e le controlla l'API; ogni conferma è del proprietario, con la sua
// conferma esplicita. Controparte e causale sono testo semplice; l'IBAN non compare mai.
import {
  type BankTransactionReconciliation,
  type InvoicePaymentReconciliation,
  PAYMENT_MATCH_REASON_MAX,
  type PaymentMatchCitation,
  type PaymentMatchInstallmentView,
  type PaymentMatchMovementView,
  type PaymentMatchProposalResponse,
  type PaymentMatchResponse,
  type PaymentMatchSummaryResponse,
} from '@iconweave/contracts';
import Link from 'next/link';
import { cancelPaymentMatch, confirmPaymentMatch, discardPaymentMatch } from '../app/banca/riconciliazione/actions';
import { BANK_ACCOUNT_KIND_LABEL } from '../lib/bank-labels';
import { formatAmount, formatDate, formatDateTime } from '../lib/format';
import { amountInputOf, apiCents, centsDecimal } from '../lib/commission-forms';
import { batchSelectable, proposalLabel } from '../lib/payment-match-forms';
import {
  citationNumber,
  citationSentences,
  confidenceWhy,
  INSTALLMENT_CLOSED,
  INSTALLMENT_SITUATION,
  INSTALLMENT_SITUATIONS_TO_REVIEW,
  MATCH_CONFIDENCE,
  MATCH_STATUS,
  installmentNotOpenText,
  installmentOutsideLabel,
  matchWhy,
  MOVEMENT_SITUATION,
  OPEN_INSTALLMENT_RULE,
  toChooseLabel,
} from '../lib/payment-match-labels';
import { SignedAmount, TransactionDetails } from './bank';
import { ShieldIcon } from './icons';
import { ProposalCheckbox } from './payment-match-batch';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from './form';
import { type Column, DataTable, Pill } from './ui';

const DIRECTION_LABEL = { issued: 'emessa', received: 'ricevuta' } as const;

/** Importo nella valuta indicata (positivo), in parole del formato italiano. */
const money = (amount: string, currency: string) => formatAmount(amount.replace(/^-/, ''), currency);

/** Il movimento: conto, data, importo col segno, controparte o causale. */
export function MatchMovementView({ movement }: { movement: PaymentMatchMovementView }) {
  const detail = movement.counterpartyName ?? movement.remittance;
  return (
    <span className="bank-transfer-side">
      <Link href={`/banca/movimenti/${movement.transactionId}`} className="ui-row-link">
        <SignedAmount amount={movement.amount} /> del {formatDate(movement.bookingDate)}
      </Link>
      <span className="bank-note">
        {' '}
        · {movement.accountName} ({BANK_ACCOUNT_KIND_LABEL[movement.accountKind]})
      </span>
      {movement.originalAmount !== null && movement.originalCurrency !== null && (
        <span className="bank-note bank-original">in origine {money(movement.originalAmount, movement.originalCurrency)}</span>
      )}
      {detail && <span className="bank-text bank-note bank-original">{detail}</span>}
      {movement.details !== null && movement.details !== detail && <TransactionDetails details={movement.details} />}
    </span>
  );
}

/**
 * Situazione di una rata in una pastiglia. Senza situazione (rata rimossa, documento stornato o non più presente, importo
 * a zero) dice il perché dai motivi, se ci sono, altrimenti «Fuori dai calcoli».
 */
export function InstallmentSituationPill({
  situation,
  notOpenReasons = [],
}: {
  situation: PaymentMatchInstallmentView['situation'];
  notOpenReasons?: PaymentMatchInstallmentView['notOpenReasons'];
}) {
  if (situation === null) return <Pill tone="neutral">{installmentOutsideLabel(notOpenReasons)}</Pill>;
  return <Pill tone={INSTALLMENT_SITUATION[situation].tone}>{INSTALLMENT_SITUATION[situation].label}</Pill>;
}

/** La rata: fattura, controparte, importo, scadenza o pagamento in Fatture in Cloud. */
export function MatchInstallmentView({ installment }: { installment: PaymentMatchInstallmentView }) {
  const when = installment.paidOn ? `pagata in FIC il ${formatDate(installment.paidOn)}` : installment.dueDate ? `scade il ${formatDate(installment.dueDate)}` : 'senza data';
  return (
    <span className="bank-transfer-side">
      <Link href={`/fatture/${installment.invoiceId}`} className="ui-row-link">
        {installment.documentType === 'credit_note' ? 'Nota di credito' : 'Fattura'} {DIRECTION_LABEL[installment.direction]} {installment.invoiceNumber}
      </Link>
      <span className="bank-note">
        {' '}
        · rata di {money(installment.amount, installment.currency)} · {when}
      </span>
      {installment.counterpartyName && <span className="bank-text bank-note bank-original">{installment.counterpartyName}</span>}
    </span>
  );
}

const proposalText = (proposal: PaymentMatchProposalResponse): string =>
  `il movimento di ${money(proposal.movement.amount, 'EUR')} del ${formatDate(proposal.movement.bookingDate)} su «${proposal.movement.accountName}» e ${
    proposal.lines.length === 1 ? `la rata della fattura ${proposal.lines[0]?.installment.invoiceNumber}` : `${proposal.lines.length} rate`
  } (${money(proposal.amount, proposal.currency)})`;

function ProposalFields({ proposal, withAmounts }: { proposal: PaymentMatchProposalResponse; withAmounts: boolean }) {
  return (
    <>
      <input type="hidden" name="movement" value={proposal.movement.transactionId} />
      {proposal.lines.map((line) => (
        <span key={line.installment.installmentId} hidden>
          <input type="hidden" name="rate" value={line.installment.installmentId} />
          {withAmounts && <input type="hidden" name={`item.${line.installment.installmentId}`} value={amountInputOf(line.amount)} />}
        </span>
      ))}
    </>
  );
}

function ProposalCommands({ proposal }: { proposal: PaymentMatchProposalResponse }) {
  return (
    <span className="bank-transfer-commands">
      <ActionForm
        action={confirmPaymentMatch}
        spec="paymentMatchConfirm"
        label="Conferma dell’abbinamento"
        confirm={{
          title: 'Confermare l’abbinamento?',
          message: `Colleghi ${proposalText(proposal)}. Fatture in Cloud non cambia: se la rata là risulta da pagare, va segnata a mano. Si può annullare dopo, con il motivo.`,
          confirmLabel: 'Conferma l’abbinamento',
        }}
      >
        <ProposalFields proposal={proposal} withAmounts />
        <SubmitButton size="sm" pendingLabel="Attendi…">
          Conferma
        </SubmitButton>
      </ActionForm>
      <DialogButton label="Scarta" variant="ghost" title="Scarta la proposta" description={`La proposta (${proposalText(proposal)}) non torna. Si può ancora abbinare a mano dalla scheda del movimento.`}>
        <ActionForm action={discardPaymentMatch} spec="paymentMatchDiscard" label="Scarto della proposta">
          <ProposalFields proposal={proposal} withAmounts={false} />
          <TextAreaField name="reason" label="Motivo dello scarto" required rows={2} maxLength={PAYMENT_MATCH_REASON_MAX} />
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Scarta</SubmitButton>
            <DialogCancel />
          </FormActions>
        </ActionForm>
      </DialogButton>
    </span>
  );
}

function ProposalInstallments({ proposal }: { proposal: PaymentMatchProposalResponse }) {
  return (
    <span className="bank-match-lines">
      {proposal.lines.map((line) => (
        <MatchInstallmentView key={line.installment.installmentId} installment={line.installment} />
      ))}
    </span>
  );
}

/** Grado della proposta: «Proposta sicura» con l'icona e il testo (mai solo il colore), probabile con il perché, da scegliere. */
export function ProposalConfidence({ proposal }: { proposal: Pick<PaymentMatchProposalResponse, 'confidence' | 'confidenceReasons'> }) {
  const grade = MATCH_CONFIDENCE[proposal.confidence];
  if (proposal.confidence === 'to_choose') {
    return (
      <span className="bank-markers">
        <Pill tone="warning">{toChooseLabel(proposal.confidenceReasons)}</Pill>
      </span>
    );
  }
  const why = confidenceWhy(proposal.confidenceReasons);
  return (
    <>
      <span className="bank-markers">
        <Pill tone={grade.tone}>
          {proposal.confidence === 'sure' && <ShieldIcon size={14} className="bank-sure-icon" />}
          {grade.label}
        </Pill>
      </span>
      {why && <span className="bank-note bank-original">{why}</span>}
    </>
  );
}

/**
 * «Fatture citate nei dettagli: 38», con il rimando alla fattura quando il numero corrisponde a una sola fattura nel verso
 * del movimento (altrimenti il numero da solo). Niente senza citazioni.
 */
export function CitedInvoices({ citations }: { citations: readonly PaymentMatchCitation[] }) {
  if (citations.length === 0) return null;
  return (
    <span className="bank-note bank-original">
      {citations.length === 1 ? 'Fattura citata' : 'Fatture citate'} nei dettagli:{' '}
      {citations.map((citation, index) => {
        const only = citation.invoices.length === 1 ? citation.invoices[0] : undefined;
        return (
          <span key={`${citation.number}|${citation.year ?? ''}`}>
            {index > 0 && ', '}
            {only ? (
              <Link href={`/fatture/${only.invoiceId}`} className="ui-row-link">
                {citationNumber(citation)}
              </Link>
            ) : (
              citationNumber(citation)
            )}
          </span>
        );
      })}
    </span>
  );
}

/** Che cosa dicono le citazioni nella scheda del movimento: quale fattura paga e in che stato è, o che il numero non risulta. */
export function MovementCitations({ citations, incoming }: { citations: readonly PaymentMatchCitation[]; incoming: boolean }) {
  if (citations.length === 0) return null;
  return (
    <div className="bank-citations">
      <p className="ui-form-note">
        <CitedInvoices citations={citations} />
      </p>
      <ul className="bank-citation-list">
        {citationSentences(citations, incoming).map((sentence) => (
          <li key={sentence.key}>
            {sentence.before}
            {sentence.link && <Link href={sentence.link.href}>{sentence.link.label}</Link>}
            {sentence.after}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Importo della proposta, con la casella della scelta in blocco per le sicure e le probabili. */
function ProposalAmount({ proposal, selection }: { proposal: PaymentMatchProposalResponse; selection: boolean }) {
  const amount = money(proposal.amount, proposal.currency);
  if (!selection || !batchSelectable(proposal.confidence)) return amount;
  return (
    <span className="bank-batch-cell">
      <ProposalCheckbox proposalKey={proposal.key} label={proposalLabel(proposal)} />
      <span>{amount}</span>
    </span>
  );
}

/** Colonne delle proposte: con la casella della scelta in blocco (`selection`) e con i comandi di riga (`commands`). */
export function matchProposalColumns(options: { selection: boolean; commands: boolean }): ReadonlyArray<Column<PaymentMatchProposalResponse>> {
  const columns: Array<Column<PaymentMatchProposalResponse>> = [
    { header: 'Importo', primary: true, numeric: true, cell: (proposal) => <ProposalAmount proposal={proposal} selection={options.selection} /> },
    {
      header: 'Movimento',
      cell: (proposal) => (
        <>
          <MatchMovementView movement={proposal.movement} />
          <CitedInvoices citations={proposal.citations} />
        </>
      ),
    },
    { header: 'Rate', cell: (proposal) => <ProposalInstallments proposal={proposal} /> },
    {
      header: 'Perché',
      cell: (proposal) => (
        <>
          {matchWhy(proposal)}
          <ProposalConfidence proposal={proposal} />
        </>
      ),
    },
  ];
  if (options.commands) columns.push({ header: 'Comandi', cell: (proposal) => <ProposalCommands proposal={proposal} /> });
  return columns;
}

/** Riga in risalto per una proposta sicura (il segno nella colonna «Perché» lo dice anche in parole). */
export const proposalRowClass = (proposal: Pick<PaymentMatchProposalResponse, 'confidence'>): string | undefined =>
  proposal.confidence === 'sure' ? 'bank-row-sure' : undefined;

function CancelCommand({ match }: { match: PaymentMatchResponse }) {
  return (
    <DialogButton
      label="Annulla"
      variant="ghost"
      title="Annulla l’abbinamento"
      description="Il movimento e le rate tornano liberi per quanto era assegnato. L’abbinamento resta nella storia come annullato, con il motivo."
    >
      <ActionForm
        action={cancelPaymentMatch.bind(null, match.id)}
        spec="paymentMatchCancel"
        label="Annullamento dell’abbinamento"
        confirm={{ title: 'Annullare l’abbinamento?', message: 'L’abbinamento resta nella storia come annullato, con il motivo.', confirmLabel: 'Annulla l’abbinamento' }}
      >
        <TextAreaField name="reason" label="Motivo dell’annullamento" required rows={3} maxLength={PAYMENT_MATCH_REASON_MAX} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Annulla l’abbinamento</SubmitButton>
          <DialogCancel>Lascia com’è</DialogCancel>
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

/** Movimenti e rate di un abbinamento, una riga per assegnazione. */
function MatchAllocations({ match }: { match: PaymentMatchResponse }) {
  return (
    <span className="bank-match-lines">
      {match.allocations.map((allocation) => (
        <span key={allocation.id} className="bank-match-line">
          <MatchMovementView movement={allocation.movement} />
          <span className="bank-note">
            {' '}
            → {money(allocation.amount, allocation.currency)} a{' '}
          </span>
          <MatchInstallmentView installment={allocation.installment} />
        </span>
      ))}
    </span>
  );
}

/** Somma delle assegnazioni (una sola valuta per abbinamento), in centesimi esatti. */
const matchTotal = (match: PaymentMatchResponse): string => {
  const cents = match.allocations.reduce((sum, allocation) => sum + (apiCents(allocation.amount) ?? 0n), 0n);
  return money(centsDecimal(cents), match.allocations[0]?.currency ?? 'EUR');
};

/** Colonne degli abbinamenti; con «Annulla» solo dove serve (vale per i confermati). */
export function matchColumns(withCommands: boolean): ReadonlyArray<Column<PaymentMatchResponse>> {
  const columns: Array<Column<PaymentMatchResponse>> = [
    { header: 'Importo', primary: true, numeric: true, cell: matchTotal },
    { header: 'Movimenti e rate', cell: (match) => <MatchAllocations match={match} /> },
    {
      header: 'Stato',
      cell: (match) => (
        <>
          <Pill tone={MATCH_STATUS[match.status].tone}>{MATCH_STATUS[match.status].label}</Pill>
          <span className="bank-note bank-original">
            {match.status === 'cancelled' && match.cancelledAt ? `il ${formatDateTime(match.cancelledAt)}` : formatDateTime(match.confirmedAt)}
          </span>
          {match.note && <span className="bank-text bank-note bank-original">{match.note}</span>}
          {match.status === 'cancelled' && match.cancelReason && <span className="bank-text bank-note bank-original">{match.cancelReason}</span>}
        </>
      ),
    },
  ];
  if (withCommands) columns.push({ header: 'Comandi', cell: (match) => (match.status === 'confirmed' ? <CancelCommand match={match} /> : '—') });
  return columns;
}

/** Colonne delle rate da guardare (situazione, fattura, residuo). */
export const INSTALLMENT_COLUMNS: ReadonlyArray<Column<PaymentMatchInstallmentView>> = [
  { header: 'Rata', primary: true, cell: (installment) => <MatchInstallmentView installment={installment} /> },
  {
    header: 'Situazione',
    cell: (installment) => <InstallmentSituationPill situation={installment.situation} notOpenReasons={installment.notOpenReasons} />,
  },
  { header: 'Abbinato', numeric: true, cell: (installment) => money(installment.allocated, installment.currency) },
  { header: 'Residuo', numeric: true, cell: (installment) => money(installment.residual, installment.currency) },
];

/**
 * Riconciliazione nella scheda del movimento: situazione, abbinamenti confermati con le rate e fatture citate nella
 * causale e nei dettagli (`incoming`: il movimento è un'entrata, quindi le fatture sono emesse).
 */
export function MovementReconciliation({ reconciliation, incoming = true }: { reconciliation: BankTransactionReconciliation; incoming?: boolean }) {
  const situation = MOVEMENT_SITUATION[reconciliation.situation];
  return (
    <>
      <MovementCitations citations={reconciliation.citations} incoming={incoming} />
      <p className="ui-form-note">
        <Pill tone={situation.tone}>{situation.label}</Pill>
        {reconciliation.allocatedCurrency !== null && (
          <span className="bank-note">
            {' '}
            · abbinati {money(reconciliation.allocated, reconciliation.allocatedCurrency)}
            {reconciliation.comparable !== null && ` su ${money(reconciliation.comparable, reconciliation.allocatedCurrency)}`}
          </span>
        )}
      </p>
      {reconciliation.matches.length > 0 && (
        <DataTable
          caption="Rate abbinate al movimento"
          rows={reconciliation.matches}
          rowKey={(row) => `${row.matchId}|${row.installment.installmentId}`}
          columns={[
            { header: 'Rata', primary: true, cell: (row) => <MatchInstallmentView installment={row.installment} /> },
            { header: 'Importo abbinato', numeric: true, cell: (row) => money(row.amount, row.currency) },
            { header: 'Confermato il', cell: (row) => formatDateTime(row.confirmedAt) },
          ]}
        />
      )}
    </>
  );
}

/**
 * Riconciliazione di una rata nella scheda della fattura: situazione, movimenti che la coprono e, per una rata che non si
 * abbina (pagata in Fatture in Cloud, di un documento stornato o non più presente), il perché in parole.
 */
export function InstallmentReconciliation({ reconciliation, currency }: { reconciliation: InvoicePaymentReconciliation; currency: string }) {
  const why = reconciliation.open ? null : installmentNotOpenText(reconciliation.notOpenReasons);
  return (
    <span className="bank-match-lines">
      <span>
        <InstallmentSituationPill situation={reconciliation.situation} notOpenReasons={reconciliation.notOpenReasons} />
        <span className="bank-note">
          {' '}
          · abbinati {money(reconciliation.allocated, currency)}, residuo {money(reconciliation.residual, currency)}
        </span>
      </span>
      {why && <span className="bank-note bank-match-line">{why}</span>}
      {reconciliation.matches.map((match) => (
        <span key={`${match.matchId}|${match.movement.transactionId}`} className="bank-match-line">
          {money(match.amount, match.currency)} da <MatchMovementView movement={match.movement} />
        </span>
      ))}
    </span>
  );
}

const SUMMARY_DIRECTION = { issued: 'Emesse', received: 'Ricevute' } as const;
const MOVEMENT_DIRECTION = { incoming: 'Entrate', outgoing: 'Uscite' } as const;

/** Riepilogo della riconciliazione: rate per verso, situazione e valuta; movimenti per verso e situazione. */
export function MatchSummary({ summary }: { summary: PaymentMatchSummaryResponse }) {
  const installments = summary.installments.filter((row) => row.count > 0);
  const closed = summary.closed.filter((row) => row.count > 0);
  const movements = summary.movements.filter((row) => row.count > 0);
  return (
    <>
      <p className="ui-form-note">
        Abbinamenti confermati: {summary.confirmedMatches}. Le somme non mescolano valute diverse; le rate rimosse non contano, quelle
        chiuse in Fatture in Cloud e dei documenti stornati o non più presenti si contano a parte.
      </p>
      <p className="ui-form-note">{OPEN_INSTALLMENT_RULE}</p>
      {installments.length === 0 ? (
        <p className="ui-form-note">Nessuna rata di fattura importata.</p>
      ) : (
        <DataTable
          caption="Rate delle fatture per situazione"
          rows={installments}
          rowKey={(row) => `${row.direction}|${row.situation}|${row.currency}`}
          columns={[
            { header: 'Fatture', primary: true, cell: (row) => SUMMARY_DIRECTION[row.direction] },
            {
              header: 'Situazione',
              cell: (row) =>
                (INSTALLMENT_SITUATIONS_TO_REVIEW as readonly string[]).includes(row.situation) ? (
                  <Link href={`/banca/riconciliazione/da-guardare?situazione=${row.situation}&verso=${row.direction}`} className="ui-row-link">
                    <InstallmentSituationPill situation={row.situation} />
                  </Link>
                ) : (
                  <InstallmentSituationPill situation={row.situation} />
                ),
            },
            { header: 'Rate', numeric: true, cell: (row) => String(row.count) },
            { header: 'Importo', numeric: true, cell: (row) => money(row.amount, row.currency) },
            { header: 'Abbinato', numeric: true, cell: (row) => money(row.allocated, row.currency) },
          ]}
        />
      )}
      {closed.length > 0 && (
        <DataTable
          caption="Rate non da riconciliare"
          rows={closed}
          rowKey={(row) => `${row.direction}|${row.reason}|${row.currency}`}
          columns={[
            { header: 'Fatture', primary: true, cell: (row) => SUMMARY_DIRECTION[row.direction] },
            {
              header: 'Perché',
              cell: (row) => (
                <span>
                  <Pill tone="neutral">{INSTALLMENT_CLOSED[row.reason].label}</Pill>
                  <span className="bank-note bank-original">{INSTALLMENT_CLOSED[row.reason].text}</span>
                </span>
              ),
            },
            { header: 'Rate', numeric: true, cell: (row) => String(row.count) },
            { header: 'Importo', numeric: true, cell: (row) => money(row.amount, row.currency) },
          ]}
        />
      )}
      {movements.length > 0 && (
        <DataTable
          caption="Movimenti per situazione"
          rows={movements}
          rowKey={(row) => `${row.direction}|${row.situation}`}
          columns={[
            { header: 'Movimenti', primary: true, cell: (row) => MOVEMENT_DIRECTION[row.direction] },
            { header: 'Situazione', cell: (row) => <Pill tone={MOVEMENT_SITUATION[row.situation].tone}>{MOVEMENT_SITUATION[row.situation].label}</Pill> },
            { header: 'Quanti', numeric: true, cell: (row) => String(row.count) },
            { header: 'Importo', numeric: true, cell: (row) => <SignedAmount amount={row.amount} /> },
          ]}
        />
      )}
    </>
  );
}
