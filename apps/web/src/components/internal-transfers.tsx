// Giroconti tra conti dell'azienda (puntata 56): proposte con «Conferma» e «Scarta», giroconti confermati con
// «Annulla». Le coppie le propone e le controlla l'API; ogni conferma è del proprietario, con la sua conferma esplicita.
// Controparte e causale sono testo semplice.
import { INTERNAL_TRANSFER_REASON_MAX, type InternalTransferProposalResponse, type InternalTransferResponse, type InternalTransferSide } from '@iconweave/contracts';
import Link from 'next/link';
import { cancelInternalTransfer, confirmInternalTransfer, discardInternalTransfer } from '../app/banca/giroconti/actions';
import { BANK_ACCOUNT_KIND_LABEL } from '../lib/bank-labels';
import { formatDate, formatDateTime } from '../lib/format';
import { pairLabel, proposalPairValue, proposalWhy, TRANSFER_STATUS } from '../lib/internal-transfer-labels';
import { SignedAmount } from './bank';
import { ActionForm, DialogButton, DialogCancel, FormActions, SubmitButton, TextAreaField } from './form';
import { PairCheckbox } from './internal-transfer-batch';
import { type Column, Pill } from './ui';

/** Un lato del giroconto: conto, data e movimento, con la controparte o la causale se ci sono. */
export function TransferSideView({ side }: { side: InternalTransferSide }) {
  const detail = side.counterpartyName ?? side.remittance ?? side.providerType;
  return (
    <span className="bank-transfer-side">
      <Link href={`/banca/movimenti/${side.transactionId}`} className="ui-row-link">
        {side.accountName}
      </Link>
      <span className="bank-note">
        {' '}
        · {BANK_ACCOUNT_KIND_LABEL[side.accountKind]} · {formatDate(side.bookingDate)}
      </span>
      {detail && <span className="bank-text bank-note bank-original">{detail}</span>}
    </span>
  );
}

const pairText = (proposal: InternalTransferProposalResponse): string =>
  `uscita da «${proposal.outgoing.accountName}» del ${formatDate(proposal.outgoing.bookingDate)} ed entrata in «${proposal.incoming.accountName}» del ${formatDate(proposal.incoming.bookingDate)}`;

function PairFields({ proposal }: { proposal: InternalTransferProposalResponse }) {
  return (
    <>
      <input type="hidden" name="outgoingTransactionId" value={proposal.outgoing.transactionId} />
      <input type="hidden" name="incomingTransactionId" value={proposal.incoming.transactionId} />
    </>
  );
}

function ProposalCommands({ proposal }: { proposal: InternalTransferProposalResponse }) {
  return (
    <span className="bank-transfer-commands">
      <ActionForm
        action={confirmInternalTransfer}
        spec="internalTransferConfirm"
        label="Conferma del giroconto"
        confirm={{
          title: 'Confermare il giroconto?',
          message: `I due movimenti (${pairText(proposal)}) diventano un giroconto: non sono un incasso né un pagamento. Si può annullare dopo, con il motivo.`,
          confirmLabel: 'Conferma il giroconto',
        }}
      >
        <PairFields proposal={proposal} />
        <SubmitButton size="sm" pendingLabel="Attendi…">
          Conferma
        </SubmitButton>
      </ActionForm>
      <DialogButton label="Scarta" variant="ghost" title="Scarta la proposta" description={`La coppia (${pairText(proposal)}) non torna tra le proposte. Si può ancora confermare a mano.`}>
        <ActionForm action={discardInternalTransfer} spec="internalTransferDiscard" label="Scarto della proposta">
          <PairFields proposal={proposal} />
          <TextAreaField name="reason" label="Motivo (facoltativo)" rows={2} maxLength={INTERNAL_TRANSFER_REASON_MAX} />
          <FormActions>
            <SubmitButton pendingLabel="Attendi…">Scarta</SubmitButton>
            <DialogCancel />
          </FormActions>
        </ActionForm>
      </DialogButton>
    </span>
  );
}

/** Colonne delle proposte; senza comandi nella pagina di prova dello stile. */
export function proposalColumns(withCommands: boolean): ReadonlyArray<Column<InternalTransferProposalResponse>> {
  return withCommands ? PROPOSAL_COLUMNS : PROPOSAL_COLUMNS.slice(0, -1);
}

const PROPOSAL_COLUMNS: ReadonlyArray<Column<InternalTransferProposalResponse>> = [
  {
    header: 'Importo',
    primary: true,
    numeric: true,
    cell: (proposal) => (
      <span className="bank-batch-cell">
        {/* le ambigue non hanno la casella: si decidono una per una */}
        {!proposal.ambiguous && <PairCheckbox value={proposalPairValue(proposal)} label={pairLabel(proposal)} />}
        <SignedAmount amount={proposal.amount} />
      </span>
    ),
  },
  { header: 'Uscita da', cell: (proposal) => <TransferSideView side={proposal.outgoing} /> },
  { header: 'Entrata in', cell: (proposal) => <TransferSideView side={proposal.incoming} /> },
  {
    header: 'Perché',
    cell: (proposal) => (
      <>
        {proposalWhy(proposal)}
        {proposal.ambiguous && (
          <span className="bank-markers">
            <Pill tone="warning">Da scegliere: un movimento è in più proposte</Pill>
          </span>
        )}
      </>
    ),
  },
  { header: 'Comandi', cell: (proposal) => <ProposalCommands proposal={proposal} /> },
];

function CancelCommand({ transfer }: { transfer: InternalTransferResponse }) {
  return (
    <DialogButton
      label="Annulla"
      variant="ghost"
      title="Annulla il giroconto"
      description={`I due movimenti (uscita da «${transfer.outgoing.accountName}», entrata in «${transfer.incoming.accountName}») tornano movimenti normali. Il giroconto resta nella storia come annullato.`}
    >
      <ActionForm
        action={cancelInternalTransfer.bind(null, transfer.id)}
        spec="internalTransferCancel"
        label="Annullamento del giroconto"
        confirm={{ title: 'Annullare il giroconto?', message: 'Il giroconto resta nella storia come annullato, con il motivo.', confirmLabel: 'Annulla il giroconto' }}
      >
        <TextAreaField name="reason" label="Motivo dell’annullamento" required rows={3} maxLength={INTERNAL_TRANSFER_REASON_MAX} />
        <FormActions>
          <SubmitButton pendingLabel="Attendi…">Annulla il giroconto</SubmitButton>
          <DialogCancel>Lascia com’è</DialogCancel>
        </FormActions>
      </ActionForm>
    </DialogButton>
  );
}

/** Colonne dei giroconti; con i comandi solo dove servono (l'annullamento vale per i confermati). */
export function transferColumns(withCommands: boolean): ReadonlyArray<Column<InternalTransferResponse>> {
  const columns: Array<Column<InternalTransferResponse>> = [
    { header: 'Importo', primary: true, numeric: true, cell: (transfer) => <SignedAmount amount={transfer.amount} /> },
    { header: 'Uscita da', cell: (transfer) => <TransferSideView side={transfer.outgoing} /> },
    { header: 'Entrata in', cell: (transfer) => <TransferSideView side={transfer.incoming} /> },
    {
      header: 'Stato',
      cell: (transfer) => (
        <>
          <Pill tone={TRANSFER_STATUS[transfer.status].tone}>{TRANSFER_STATUS[transfer.status].label}</Pill>
          <span className="bank-note bank-original">
            {transfer.status === 'cancelled' && transfer.cancelledAt ? `il ${formatDateTime(transfer.cancelledAt)}` : formatDateTime(transfer.createdAt)}
          </span>
          {transfer.status === 'cancelled' && transfer.cancelReason && <span className="bank-text bank-note bank-original">{transfer.cancelReason}</span>}
          {transfer.status === 'discarded' && transfer.discardReason && <span className="bank-text bank-note bank-original">{transfer.discardReason}</span>}
        </>
      ),
    },
  ];
  if (withCommands) columns.push({ header: 'Comandi', cell: (transfer) => (transfer.status === 'confirmed' ? <CancelCommand transfer={transfer} /> : '—') });
  return columns;
}
