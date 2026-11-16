'use client';

// Modulo del tema personalizzato: i 44 colori raggruppati, ognuno con il selettore e il campo #rrggbb sincronizzati e
// «Ripristina»; «Parti da Green» e «Parti da Blue»; anteprima e avvisi di contrasto dal vivo, solo dentro la pagina.
// Gli avvisi non bloccano: con avvisi il salvataggio chiede conferma. Nessuna regola qui: colori validi, coppie e
// soglie vengono dalle funzioni pure (theme-style, palette-pairs, theme-forms) e dagli schemi di @iconweave/contracts.
import type { ThemeColorKey } from '@iconweave/contracts';
import { useState } from 'react';
import { contrastIssues } from '../lib/palette-pairs';
import { colorField, formContrastIssues } from '../lib/theme-forms';
import { COLOR_GROUPS, COLOR_LABEL, CONTRAST_KIND, contrastIssueText } from '../lib/theme-labels';
import { safeThemeEntries } from '../lib/theme-style';
import { PRESET_THEMES, type ThemeColors } from '../lib/themes';
import { ActionForm, FormActions, type ServerFormAction, SubmitButton, useFormResult } from './form';
import { ThemePreview } from './theme';

type Typed = Record<ThemeColorKey, string>;

/** Colori in vigore nell'anteprima: quelli scritti bene, altrimenti quelli di partenza. */
function effective(start: ThemeColors, typed: Typed): ThemeColors {
  const lower = Object.fromEntries(Object.entries(typed).map(([key, value]) => [key, value.trim().toLowerCase()]));
  return { ...start, ...Object.fromEntries(safeThemeEntries(lower)) };
}

export function ThemeEditor({ start, version, action }: { start: ThemeColors; version: number; action: ServerFormAction }) {
  const [typed, setTyped] = useState<Typed>({ ...start });
  const colors = effective(start, typed);
  const issues = contrastIssues(colors);
  const set = (key: ThemeColorKey, value: string) => setTyped((current) => ({ ...current, [key]: value }));

  return (
    <ActionForm
      action={action}
      spec="themeSettings"
      label="Colori personalizzati"
      className="theme-editor"
      confirm={(data) => {
        const count = formContrastIssues(data).length;
        if (count === 0) return null;
        return {
          title: 'Salvare con i contrasti sotto la soglia?',
          message: `${count === 1 ? 'Una coppia di colori è' : `${count} coppie di colori sono`} sotto la soglia di leggibilità: qualche testo o segno sarà difficile da leggere. Puoi salvare lo stesso e correggere dopo.`,
          confirmLabel: 'Salva e applica',
        };
      }}
    >
      <input type="hidden" name="theme" value="custom" />
      <input type="hidden" name="expectedVersion" value={version} />
      <div className="theme-editor-start">
        <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={() => setTyped({ ...PRESET_THEMES.green })}>
          Parti da Green
        </button>
        <button type="button" className="ui-button ui-button-secondary ui-button-sm" onClick={() => setTyped({ ...PRESET_THEMES.blue })}>
          Parti da Blue
        </button>
        <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={() => setTyped({ ...start })}>
          Torna ai colori di partenza
        </button>
      </div>

      <div className="theme-editor-live">
        <ThemePreview colors={colors} />
        <div className="theme-issues" role="status" aria-live="polite">
          {issues.length === 0 ? (
            <p className="theme-issues-ok">Tutte le coppie di colori superano la soglia di leggibilità.</p>
          ) : (
            <>
              <p className="theme-issues-title">
                {issues.length === 1 ? 'Una coppia sotto la soglia' : `${issues.length} coppie sotto la soglia`} (avviso: si può salvare lo stesso)
              </p>
              <ul className="theme-issues-list">
                {issues.map((issue) => (
                  <li key={`${issue.fg}|${issue.bg}`}>
                    {contrastIssueText(issue)} <span className="theme-issue-kind">({CONTRAST_KIND[issue.kind]})</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {COLOR_GROUPS.map((group) => (
        <fieldset key={group.title} className="ui-fieldset theme-group">
          <legend className="ui-legend">{group.title}</legend>
          <div className="theme-rows">
            {group.keys.map((key) => (
              <ColorRow key={key} name={key} value={typed[key]} shown={colors[key]} start={start[key]} onChange={(value) => set(key, value)} />
            ))}
          </div>
        </fieldset>
      ))}

      <FormActions>
        <SubmitButton pendingLabel="Salvataggio…">Salva e applica</SubmitButton>
      </FormActions>
    </ActionForm>
  );
}

const VALID = /^#[0-9a-fA-F]{6}$/;

function ColorRow({ name, value, shown, start, onChange }: { name: ThemeColorKey; value: string; shown: string; start: string; onChange: (value: string) => void }) {
  const { fieldErrors } = useFormResult();
  const field = colorField(name);
  const id = `tema-${name}`;
  const info = COLOR_LABEL[name];
  const apiError = fieldErrors[field];
  const localError = VALID.test(value.trim()) ? undefined : 'Colore non valido: usa #rrggbb';
  const error = apiError ?? localError;
  const changed = value.trim().toLowerCase() !== start;
  return (
    <div className="theme-row">
      <div className="theme-row-text">
        <label htmlFor={id} className="ui-label">
          {info.label}
        </label>
        <p id={`${id}-uso`} className="ui-hint">
          {info.use}
        </p>
      </div>
      <div className="theme-row-controls">
        <input
          type="color"
          className="theme-color-input"
          value={shown}
          onChange={(event) => onChange(event.currentTarget.value)}
          aria-label={`${info.label}: scegli il colore`}
        />
        <input
          id={id}
          name={field}
          type="text"
          className="ui-input theme-hex-input"
          value={value}
          onChange={(event) => onChange(event.currentTarget.value)}
          maxLength={7}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-uso ${id}-errore` : `${id}-uso`}
        />
        <button type="button" className="ui-button ui-button-ghost ui-button-sm" onClick={() => onChange(start)} disabled={!changed} title={`Riporta a ${start}`}>
          Ripristina
        </button>
      </div>
      {error && (
        <p id={`${id}-errore`} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}
