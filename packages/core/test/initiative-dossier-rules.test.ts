import { describe, expect, it } from 'vitest';
import {
  dossierEvidenceRef,
  dossierJournalRef,
  dossierRefsInText,
  INITIATIVE_DOSSIER_CLOSED_STATUSES,
  initiativeDossierAllowed,
  INITIATIVE_STATUSES,
} from '../src/index.js';

// Regole pure del dossier dell'iniziativa: per quali stati si chiede e i riferimenti con cui l'agente cita le fonti.

describe('dossier dell’iniziativa: perimetro', () => {
  it('ammesso in ogni stato non finale; negato per conclusa, respinta e annullata', () => {
    expect([...INITIATIVE_DOSSIER_CLOSED_STATUSES].sort()).toEqual(['CANCELLED', 'COMPLETED', 'REJECTED']);
    for (const status of INITIATIVE_STATUSES) {
      expect(initiativeDossierAllowed(status)).toBe(!INITIATIVE_DOSSIER_CLOSED_STATUSES.includes(status));
    }
    expect(initiativeDossierAllowed('DRAFT')).toBe(true);
    expect(initiativeDossierAllowed('BLOCKED')).toBe(true);
    expect(initiativeDossierAllowed('COMPLETED')).toBe(false);
  });
});

describe('dossier dell’iniziativa: riferimenti', () => {
  it('evidenze «E», voci del diario «F», numerate da 1', () => {
    expect(dossierEvidenceRef(0)).toBe('E1');
    expect(dossierEvidenceRef(19)).toBe('E20');
    expect(dossierJournalRef(0)).toBe('F1');
    expect(dossierJournalRef(29)).toBe('F30');
  });

  it('posizione non valida ⇒ errore', () => {
    expect(() => dossierEvidenceRef(-1)).toThrow();
    expect(() => dossierJournalRef(1.5)).toThrow();
    expect(() => dossierJournalRef(Number.NaN)).toThrow();
  });

  it('riferimenti nei testi: parole a sé, maiuscole, nell’ordine e senza ripetizioni', () => {
    expect(dossierRefsInText('Come dice E1 (e F2), poi di nuovo E1; F12.')).toEqual(['E1', 'F2', 'F12']);
    expect(dossierRefsInText('Modello E1X, file2F3, e1, F, 30F')).toEqual([]);
    expect(dossierRefsInText('Nessun riferimento qui.')).toEqual([]);
  });
});
