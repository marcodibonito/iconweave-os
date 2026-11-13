// Testo che arriva da un messaggio di posta (mittente, oggetto, estratto): è un dato esterno non fidato. Si mostra
// sempre come testo semplice: mai come HTML, mai come collegamento (nemmeno un indirizzo web o di posta), mai
// interpretato. React rende i figli come testo: qui non si usa dangerouslySetInnerHTML né si cercano indirizzi da
// trasformare in link. Provato in mail-text.test.tsx.
import type { MailCandidateResponse } from '@iconweave/contracts';

const NO_SUBJECT = '(senza oggetto)';

/** Mittente: nome, se c'è, e indirizzo, su due righe. L'indirizzo non è un collegamento `mailto:`. */
export function MailSender({ candidate }: { candidate: Pick<MailCandidateResponse, 'senderName' | 'senderAddress'> }) {
  return (
    <span className="ui-cell-stack mail-text">
      <span>{candidate.senderName ?? candidate.senderAddress}</span>
      {candidate.senderName !== null && <span className="ui-item-detail">{candidate.senderAddress}</span>}
    </span>
  );
}

/** Oggetto come testo semplice; senza oggetto lo si dice. */
export function MailSubject({ subject }: { subject: string | null }) {
  return subject === null || subject.trim() === '' ? (
    <span className="mail-text inv-muted">{NO_SUBJECT}</span>
  ) : (
    <span className="mail-text">{subject}</span>
  );
}

/** Estratto (al massimo 200 caratteri, dall'API) come citazione di testo semplice. */
export function MailExcerpt({ excerpt }: { excerpt: string | null }) {
  if (excerpt === null || excerpt.trim() === '') return <p className="card-note">Nessun estratto: il messaggio non ha testo leggibile.</p>;
  return (
    <div className="ui-quote mail-text">
      <p className="ui-quote-label">Estratto del messaggio</p>
      <p>{excerpt}</p>
    </div>
  );
}
