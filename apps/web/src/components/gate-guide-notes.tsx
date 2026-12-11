'use client';

// Note delle attestazioni nella guida al verbale e il loro passaggio al modulo (puntata 83). Le regole stanno in
// lib/gate-guide-notes.ts: `sessionStorage` per scheda, mai l'indirizzo; due clic del proprietario (salva e apri il
// modulo; nel modulo, inserisci nei soli campi delle note ancora vuoti). Il modulo non si compila mai da solo e nessuna
// casella «Attesto» viene spuntata.
import type { GateKeyValue } from '@iconweave/contracts';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { attestNoteField } from '../lib/gate-forms';
import { gateFormHref } from '../lib/gate-guide';
import {
  decodeGateGuideNotes,
  encodeGateGuideNotes,
  GATE_GUIDE_NOTES_EXPLAIN,
  gateGuideNotesFoundText,
  gateGuideNotesInsertedText,
  gateGuideNotesKey,
  planGateGuideNotesInsert,
} from '../lib/gate-guide-notes';
import { gateEvidenceText } from '../lib/gate-labels';
import { buttonClass } from './ui';

const NOTE_MAX = 500;

function readStorage(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeStorage(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Niente da fare: senza sessionStorage non c'era nulla da togliere.
  }
}

/** Nella guida: una nota per attestazione, poi «Porta le note al modulo» (salva nella scheda e apre il modulo). */
export function GateGuideNotesEditor({ gate, codes }: { gate: GateKeyValue; codes: readonly string[] }) {
  const router = useRouter();
  const baseId = useId();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  if (codes.length === 0) return <p className="card-note">Nessuna attestazione di questo gate si può dare oggi: non ci sono note da scrivere.</p>;

  const carry = () => {
    const value = encodeGateGuideNotes(gate, notes, codes);
    if (value === null) {
      setMessage('Non hai scritto nessuna nota: apri il modulo con il collegamento qui sotto.');
      return;
    }
    try {
      window.sessionStorage.setItem(gateGuideNotesKey(gate), value);
    } catch {
      setMessage('Questo browser non lascia conservare le note nella scheda: copiale a mano nel modulo.');
      return;
    }
    router.push(gateFormHref(gate));
  };

  return (
    <div className="gate-guide-notes">
      <p className="ui-hint">{GATE_GUIDE_NOTES_EXPLAIN}</p>
      {codes.map((code) => {
        const id = `${baseId}-${code}`;
        return (
          <div key={code} className="ui-field ui-field-wide">
            <label htmlFor={id} className="ui-label">
              Nota su {gateEvidenceText(code).title} (facoltativa)
            </label>
            <textarea
              id={id}
              className="ui-input ui-textarea"
              rows={2}
              maxLength={NOTE_MAX}
              value={notes[code] ?? ''}
              onChange={(event) => {
                const next = event.currentTarget.value;
                setNotes((current) => ({ ...current, [code]: next }));
              }}
            />
          </div>
        );
      })}
      <div className="gate-guide-actions">
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={carry}>
          Porta le note al modulo
        </button>
      </div>
      {message && (
        <p className="ui-hint" role="status">
          {message}
        </p>
      )}
    </div>
  );
}

/** Nel modulo del verbale: se nella guida ci sono note per questo gate, le offre; le inserisce solo con un clic. */
export function GateGuideNotesImport({ gate, codes }: { gate: GateKeyValue; codes: readonly string[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<Record<string, string> | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const key = gateGuideNotesKey(gate);
  const codesKey = codes.join(',');

  useEffect(() => {
    const allowed = codesKey === '' ? [] : codesKey.split(',');
    const decoded = decodeGateGuideNotes(readStorage(key), gate, allowed);
    if (decoded === null) {
      // Un valore non valido non serve a nessuno: si toglie.
      if (readStorage(key) !== null) removeStorage(key);
      return;
    }
    setFound(decoded.notes);
  }, [gate, key, codesKey]);

  if (done) {
    return (
      <p className="ui-hint gate-guide-import" role="status">
        {done}
      </p>
    );
  }
  if (found === null) return <div ref={ref} hidden />;

  const insert = () => {
    const form = ref.current?.closest('form');
    if (!form) return;
    const current: Record<string, string> = {};
    const fields: Record<string, HTMLInputElement | HTMLTextAreaElement> = {};
    for (const code of Object.keys(found)) {
      const field = form.elements.namedItem(attestNoteField(code));
      if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
        fields[code] = field;
        current[code] = field.value;
      }
    }
    const available = Object.fromEntries(Object.entries(found).filter(([code]) => fields[code] !== undefined));
    const plan = planGateGuideNotesInsert(available, current);
    for (const [code, note] of Object.entries(plan.insert)) {
      const field = fields[code];
      if (field) field.value = note;
    }
    removeStorage(key);
    setDone(gateGuideNotesInsertedText(Object.keys(plan.insert).length, plan.skipped.length));
  };

  const discard = () => {
    removeStorage(key);
    setFound(null);
    setDone('Note della guida lasciate da parte e tolte da questa scheda.');
  };

  return (
    <div ref={ref} className="gate-guide-import" role="region" aria-label="Note scritte nella guida">
      <p className="ui-hint">
        {gateGuideNotesFoundText(Object.keys(found).length)} Le inserisci tu, solo nei campi «Nota su …» ancora vuoti; nessun «Attesto» viene spuntato.
      </p>
      <div className="gate-guide-actions">
        <button type="button" className={buttonClass('secondary', 'sm')} onClick={insert}>
          Inserisci le note della guida
        </button>
        <button type="button" className={buttonClass('ghost', 'sm')} onClick={discard}>
          Lascia perdere
        </button>
      </div>
    </div>
  );
}
