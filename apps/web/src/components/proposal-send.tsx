// Anteprima della email di una versione dell'offerta: oggetto e testo esatti composti dall'API, come testo semplice
// (nessun markup interpretato, gli indirizzi web non sono collegamenti), e i blocchi in parole come li dà l'API. Qui non
// si compone né si ricalcola nulla. Provato in proposal-send.test.tsx.
import type { ProposalEmailPreviewResponse } from '@iconweave/contracts';
import { isPdfBlocker } from '../lib/outbound-email-labels';
import { PlainText } from './approvals';
import { DataList } from './ui';

/** Blocchi dell'anteprima che impediscono di preparare l'invio (il destinatario si sceglie nel modulo). */
export const previewBlockers = (preview: Pick<ProposalEmailPreviewResponse, 'blockers'>) =>
  preview.blockers.filter((blocker) => blocker.field !== 'to');

export function ProposalSendPreview({ preview }: { preview: Pick<ProposalEmailPreviewResponse, 'subject' | 'body' | 'blockers' | 'version'> }) {
  const all = previewBlockers(preview);
  // I blocchi del PDF si spiegano nella riga «Allegato» (ProposalPdfPreview); qui solo il rimando.
  const blockers = all.filter((blocker) => !isPdfBlocker(blocker));
  const pdfBlocked = all.length > blockers.length;
  return (
    <>
      {all.length > 0 && (
        <div className="em-denied" role="note">
          <p>Questa versione non si può preparare per l&apos;invio:</p>
          <ul className="inv-issues">
            {blockers.map((blocker) => (
              <li key={`${blocker.code}:${blocker.field}`}>
                <span className="mail-text">{blocker.message}</span> <code className="gov-code">{blocker.code}</code>
              </li>
            ))}
            {pdfBlocked && <li>Il PDF dell&apos;offerta non si genera: il motivo è sotto, in «Allegato».</li>}
          </ul>
        </div>
      )}
      {preview.subject !== null && preview.body !== null ? (
        <>
          <DataList items={[{ label: 'Oggetto', value: <PlainText value={preview.subject} /> }]} />
          <div className="em-body" aria-label={`Testo esatto della email della versione ${preview.version}`}>
            <PlainText value={preview.body} />
          </div>
        </>
      ) : (
        <p className="card-note">Nessuna anteprima: il contenuto della versione non si può comporre in una email.</p>
      )}
    </>
  );
}
