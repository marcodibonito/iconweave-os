// PDF dell'offerta allegato a un'email in uscita (puntata 40): nome, dimensione in parole, impronta intera copiabile e
// il collegamento al file, scaricato tramite la route dell'interfaccia (solo inoltro all'API). Nome e impronta arrivano
// dall'API e si mostrano come testo semplice. Provato in email-attachment.test.tsx.
import type { OutboundEmailAttachmentResponse, ProposalEmailPreviewResponse } from '@iconweave/contracts';
import { ATTACHMENT_NOTE, fileSizeText, isPdfBlocker, PDF_BLOCKER_TEXT } from '../lib/outbound-email-labels';
import { HashView, PlainText } from './approvals';
import { buttonClass, DataList } from './ui';

type AttachmentRef = Pick<OutboundEmailAttachmentResponse, 'filename' | 'sizeBytes' | 'sha256'>;

/** Allegato di un'email registrata o di una richiesta di consenso, con il file da scaricare se c'è un'email. */
export function EmailAttachmentFacts({ attachment, downloadHref }: { attachment: AttachmentRef; downloadHref: string | null }) {
  return (
    <>
      <DataList
        items={[
          { label: 'File', value: <PlainText value={attachment.filename} /> },
          { label: 'Tipo', value: 'PDF' },
          { label: 'Dimensione', value: fileSizeText(attachment.sizeBytes) },
          { label: 'Impronta SHA-256', value: <HashView hash={attachment.sha256} /> },
        ]}
      />
      {downloadHref && (
        <p>
          <a href={downloadHref} download={attachment.filename} className={buttonClass('secondary', 'sm')}>
            Scarica il PDF allegato
          </a>
        </p>
      )}
      <p className="card-note">{ATTACHMENT_NOTE}</p>
    </>
  );
}

/** Riga «Allegato» dell'anteprima dell'invio: il PDF che partirebbe, o i blocchi del PDF in parole. */
export function ProposalPdfPreview({
  preview,
  previewHref,
}: {
  preview: Pick<ProposalEmailPreviewResponse, 'attachment' | 'blockers'>;
  previewHref: string;
}) {
  const blockers = preview.blockers.filter(isPdfBlocker);
  return (
    <div aria-label="Allegato della email">
      <h3 className="report-subtitle">Allegato</h3>
      {preview.attachment ? (
        <>
          <DataList
            items={[
              { label: 'File', value: <PlainText value={preview.attachment.filename} /> },
              { label: 'Dimensione', value: fileSizeText(preview.attachment.sizeBytes) },
            ]}
          />
          <p>
            <a href={previewHref} download={preview.attachment.filename} className={buttonClass('secondary', 'sm')}>
              Scarica l’anteprima del PDF
            </a>
          </p>
          <p className="card-note">{ATTACHMENT_NOTE}</p>
        </>
      ) : blockers.length > 0 ? (
        <ul className="inv-issues">
          {blockers.map((blocker) => (
            <li key={`${blocker.code}:${blocker.field}`}>
              <span className="mail-text">{blocker.message}</span> {PDF_BLOCKER_TEXT[blocker.code]} <code className="gov-code">{blocker.code}</code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="card-note">Nessun PDF: prima si deve poter comporre l’email della versione.</p>
      )}
    </div>
  );
}
