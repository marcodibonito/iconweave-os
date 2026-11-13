import type { MailCandidateResponse } from '@iconweave/contracts';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MailExcerpt, MailSender, MailSubject } from './mail-text';

// Il testo di un messaggio è un dato non fidato: markup e indirizzi restano testo, mai HTML né collegamenti.
const HOSTILE_SUBJECT = '<a href="https://truffa.example/login">Clicca qui</a> <script>alert(1)</script> https://truffa.example/paga';

const sender: Pick<MailCandidateResponse, 'senderName' | 'senderAddress'> = {
  senderName: '<img src=x onerror=alert(1)> Ufficio "Pagamenti"',
  senderAddress: 'pagamenti@truffa.example',
};

function render(node: ReactElement): string {
  return renderToStaticMarkup(node);
}

describe('testo della posta come testo semplice', () => {
  it('un oggetto con markup resta testo: nessun elemento creato, i caratteri sono sfuggiti', () => {
    const html = render(<MailSubject subject={HOSTILE_SUBJECT} />);
    expect(html).not.toContain('<a');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;a href=&quot;https://truffa.example/login&quot;&gt;Clicca qui&lt;/a&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('un indirizzo web nell’oggetto o nell’estratto non diventa un collegamento', () => {
    for (const html of [render(<MailSubject subject="Vedi https://truffa.example/paga" />), render(<MailExcerpt excerpt="Paga su www.truffa.example oggi" />)]) {
      expect(html).not.toContain('<a');
      expect(html).not.toContain('href');
    }
    expect(render(<MailSubject subject="Vedi https://truffa.example/paga" />)).toContain('Vedi https://truffa.example/paga');
  });

  it('mittente: nome con markup sfuggito, indirizzo senza mailto', () => {
    const html = render(<MailSender candidate={sender} />);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('mailto:');
    expect(html).not.toContain('<a');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; Ufficio &quot;Pagamenti&quot;');
    expect(html).toContain('pagamenti@truffa.example');
  });

  it('senza oggetto né estratto lo dice, senza inventare', () => {
    expect(render(<MailSubject subject={null} />)).toContain('(senza oggetto)');
    expect(render(<MailExcerpt excerpt={null} />)).toContain('Nessun estratto');
    expect(render(<MailSender candidate={{ senderName: null, senderAddress: 'a@b.example' }} />)).toContain('a@b.example');
  });
});
