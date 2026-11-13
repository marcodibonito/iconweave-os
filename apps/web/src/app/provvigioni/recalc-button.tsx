'use client';

// Pulsante «Ricalcola» con l'esito restituito dall'API: conteggi dei cambiamenti e segnalazioni dei fatti che non
// maturano. Il ricalcolo lo fa l'API con regole deterministiche: qui si chiede e si mostra.
import { useState, useTransition } from 'react';
import { NoticeList } from '../../components/commissions';
import { recalcSummary } from '../../lib/commission-labels';
import { UNREACHABLE_MESSAGE } from '../../lib/unreachable';
import { type RecalcResult, recalculateCommissions } from './actions';

const sentence = (text: string): string => (text.endsWith('.') ? text : `${text}.`);

export function RecalcButton() {
  const [result, setResult] = useState<RecalcResult | null>(null);
  const [pending, startTransition] = useTransition();

  function run() {
    startTransition(async () => {
      try {
        setResult(await recalculateCommissions());
      } catch (error) {
        if (error instanceof Error && 'digest' in error) throw error;
        setResult({ ok: false, message: UNREACHABLE_MESSAGE });
      }
    });
  }

  return (
    <div className="cm-recalc">
      <div className="cm-recalc-head">
        <p className="card-note">
          Il maturato si ricalcola da solo a ogni modifica di accordi, fatture importate e contratti. Ricalcola a mano per
          rileggere i fatti e vedere che cosa non matura e perché.
        </p>
        <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={run} disabled={pending} aria-busy={pending || undefined}>
          {pending ? 'Ricalcolo…' : 'Ricalcola'}
        </button>
      </div>
      <div aria-live="polite">
        {result?.ok === false && (
          <p className="ui-form-error" role="alert">
            {result.message}
          </p>
        )}
        {result?.ok === true && (
          <div className="ui-form-success" role="status">
            <p>Ricalcolo eseguito: {sentence(recalcSummary(result.data).join(' · '))}</p>
            {result.data.notices.length > 0 && (
              <>
                <p>
                  {result.data.notices.length === 1
                    ? 'Un fatto dentro un accordo non matura:'
                    : `${result.data.notices.length} fatti dentro gli accordi non maturano:`}
                </p>
                <NoticeList notices={result.data.notices} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
