import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEMO_CHAIN_CANCELLED,
  DEMO_CHAIN_PREVIEW_BLOCKED,
  DEMO_CHAIN_PREVIEW_READY,
  DEMO_CHAIN_READY,
  DEMO_CHAIN_RUNNING,
  DEMO_CHAIN_STOPPED_MARGIN,
  DEMO_OPPORTUNITY_ID,
} from '../app/anteprima-stile/commercial-chain-preview-data';
import type { FormState } from '../lib/form-state';
import { ChainPreviewView, ChainProgressView } from './commercial-chain';

// Viste della catena commerciale: modulo solo se può partire, ostacoli con i rimandi, passi con il rapporto, catena pronta
// con «Prepara l'invio» e la nota sulla validità, testi liberi come testo semplice, ogni cella con la sua etichetta.

const action = async (): Promise<FormState> => ({ status: 'idle', fieldErrors: {} });
const clean = (html: string) => html.replace(/ /g, ' ');

describe('anteprima della catena', () => {
  it('con ostacoli: niente modulo, motivi in parole e rimandi', () => {
    const html = clean(renderToStaticMarkup(<ChainPreviewView preview={DEMO_CHAIN_PREVIEW_BLOCKED} opportunityId={DEMO_OPPORTUNITY_ID} action={action} />));
    expect(html).not.toContain('name="capEur"');
    expect(html).toContain('Un passo non ha un modello ammesso');
    expect(html).toContain('href="/impostazioni/modelli/ceo"');
    expect(html).toContain('href="/amministrazione/costo-interno"');
    expect(html).toContain('href="/crm/listino?tipo=missing"');
    expect(html).toContain('il lead ha già una qualificazione');
    expect(html).toContain('Non calcolabile');
  });

  it('che può partire: modulo con il tetto vuoto e il costo massimo visto', () => {
    const html = clean(renderToStaticMarkup(<ChainPreviewView preview={DEMO_CHAIN_PREVIEW_READY} opportunityId={DEMO_OPPORTUNITY_ID} action={action} />));
    expect(html).toContain('name="capEur"');
    expect(html).toMatch(/name="capEur"(?![^>]*value="[^"]+")/);
    expect(html).toContain('name="expectedMaxCostEur" value="0.2750"');
    expect(html).toContain('Prepara l’offerta per il consenso');
    expect(html).toContain('nessuna email');
    expect(html).toContain('eu.anthropic.claude-sonnet');
    for (const cell of html.match(/<td[^>]*>/g) ?? []) expect(cell).toContain('data-label=');
  });
});

describe('avanzamento della catena', () => {
  it('in corso: un passo per riga, rapporto e versione collegati', () => {
    const html = clean(renderToStaticMarkup(<ChainProgressView chain={DEMO_CHAIN_RUNNING} events={DEMO_CHAIN_RUNNING.events} />));
    expect(html).toContain('In preparazione');
    expect(html).toContain(`href="/rapporti/${DEMO_CHAIN_RUNNING.steps[3]?.reportId}"`);
    expect(html).toContain('Versione 2');
    expect(html).toContain('Storia della catena');
    for (const cell of html.match(/<td[^>]*>/g) ?? []) expect(cell).toContain('data-label=');
  });

  it('pronta: «Prepara l’invio» della versione e la nota sulla validità', () => {
    const html = clean(renderToStaticMarkup(<ChainProgressView chain={DEMO_CHAIN_READY} />));
    expect(html).toContain(`/offerta/${DEMO_CHAIN_READY.proposalId}/invio`);
    expect(html).toContain('senza «valida fino al»');
  });

  it('ferma per il margine: motivo e rimando al costo interno', () => {
    const html = clean(renderToStaticMarkup(<ChainProgressView chain={DEMO_CHAIN_STOPPED_MARGIN} />));
    expect(html).toContain('Margine non calcolabile');
    expect(html).toContain('href="/amministrazione/costo-interno"');
    expect(html).not.toContain('Prepara l’invio');
  });

  it('annullata: il motivo come testo semplice', () => {
    const html = renderToStaticMarkup(<ChainProgressView chain={DEMO_CHAIN_CANCELLED} />);
    expect(html).toContain('&lt;b&gt;non&lt;/b&gt;');
    expect(html).not.toContain('<b>non</b>');
  });
});
