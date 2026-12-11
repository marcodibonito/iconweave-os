'use client';

// Moduli condivisi: invio a una Server Action, controllo preventivo con lo schema dei contratti, errori accanto
// ai campi e in cima al modulo, conferma per le azioni che non si annullano, finestre di dialogo.
// Lo stile sta in globals.css (classi "ui-"). Nessuna regola di dominio qui.
import {
  type ChangeEvent,
  createContext,
  type FormEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from 'react';
import { flushSync } from 'react-dom';
import { prepare } from '../lib/crm-forms';
import { FORM_SPECS, type FormSpecName } from '../lib/form-specs';
import { type FormState, IDLE } from '../lib/form-state';
import { UNREACHABLE_MESSAGE } from '../lib/unreachable';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

interface FormContextValue {
  state: FormState;
  pending: boolean;
}

const FormContext = createContext<FormContextValue>({ state: IDLE, pending: false });

/** Finestra di dialogo che contiene il modulo: si chiude dopo un invio riuscito. */
const DialogContext = createContext<{ close: () => void } | null>(null);

export type ServerFormAction = (form: FormData) => Promise<FormState | undefined>;

export interface ConfirmText {
  title: string;
  message: string;
  /** Righe sotto il messaggio, quando la conferma ripete più cose (per esempio i limiti di una delega). */
  details?: readonly string[];
  confirmLabel: string;
  /** Conferma di un'azione grave (arresto di emergenza): pulsante rosso. */
  danger?: boolean;
}

interface ActionFormProps {
  action: ServerFormAction;
  /** Modulo dei contratti con cui controllare i campi prima dell'invio. */
  spec?: FormSpecName;
  /**
   * Chiede conferma prima di inviare (azioni che non si annullano). Una funzione decide in base ai valori del modulo
   * (per esempio solo quando il tipo cambia): `null` ⇒ si invia senza chiedere.
   */
  confirm?: ConfirmText | ((data: FormData) => ConfirmText | null);
  /** Etichetta accessibile del modulo. */
  label?: string;
  /** Stato iniziale (per la pagina di anteprima dello stile). */
  initialState?: FormState;
  className?: string;
  children: ReactNode;
}

/**
 * Modulo inviato a una Server Action. Prima dell'invio controlla i campi con lo schema dei contratti (se indicato);
 * dopo, mostra gli errori dell'API. Con un errore il fuoco va al primo campo da correggere, oppure al messaggio
 * in cima; i valori scritti restano (il modulo non si svuota).
 */
export function ActionForm({ action, spec, confirm, label, initialState = IDLE, className, children }: ActionFormProps) {
  const [state, setState] = useState<FormState>(initialState);
  const [pending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const confirmRef = useRef<HTMLDialogElement>(null);
  const waiting = useRef<FormData | null>(null);
  const dialog = useContext(DialogContext);
  const [attempt, setAttempt] = useState(0);
  const titleId = useId();
  const [asked, setAsked] = useState<ConfirmText | null>(typeof confirm === 'object' ? confirm : null);

  // Dopo un errore: fuoco sul primo campo da correggere, altrimenti sul messaggio in cima.
  useEffect(() => {
    if (attempt === 0 || state.status !== 'error' || !formRef.current) return;
    const target =
      formRef.current.querySelector<HTMLElement>('[aria-invalid="true"], [data-field-error]') ??
      formRef.current.querySelector<HTMLElement>('.ui-form-error');
    target?.focus();
  }, [state, attempt]);

  function run(data: FormData) {
    startTransition(async () => {
      let next: FormState;
      try {
        next = (await action(data)) ?? IDLE;
      } catch (error) {
        // Il reindirizzamento di Next.js (redirect) non arriva qui; un guasto di rete sì.
        if (error instanceof Error && 'digest' in error) throw error;
        next = { status: 'error', formError: UNREACHABLE_MESSAGE, fieldErrors: {} };
      }
      setState(next);
      setAttempt((value) => value + 1);
      if (next.status === 'success') {
        formRef.current?.reset();
        dialog?.close();
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    if (spec) {
      const checked = prepare<unknown>(FORM_SPECS[spec], data);
      if (!checked.ok) {
        setState(checked.state);
        setAttempt((value) => value + 1);
        return;
      }
    }
    const question = typeof confirm === 'function' ? confirm(data) : (confirm ?? null);
    if (question) {
      waiting.current = data;
      // il testo della finestra è già quello giusto quando si apre
      flushSync(() => setAsked(question));
      confirmRef.current?.showModal();
      return;
    }
    run(data);
  }

  function onConfirm() {
    confirmRef.current?.close();
    const data = waiting.current;
    waiting.current = null;
    if (data) run(data);
  }

  return (
    <FormContext.Provider value={{ state, pending }}>
      <form ref={formRef} className={cx('ui-form', className)} onSubmit={onSubmit} aria-label={label} aria-busy={pending} noValidate>
        <FormMessages />
        {children}
        {confirm && (
          <dialog ref={confirmRef} className="ui-dialog" aria-labelledby={titleId}>
            <div className="ui-dialog-body">
              <h2 id={titleId} className="ui-dialog-title">
                {asked?.title}
              </h2>
              <p className="ui-dialog-text">{asked?.message}</p>
              {asked?.details && asked.details.length > 0 && (
                <ul className="em-steps">
                  {asked.details.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
              <div className="ui-dialog-actions">
                <button type="button" className="ui-button ui-button-secondary" onClick={() => confirmRef.current?.close()}>
                  Annulla
                </button>
                <button type="button" className={cx('ui-button', asked?.danger ? 'ui-button-danger' : 'ui-button-primary')} onClick={onConfirm}>
                  {asked?.confirmLabel}
                </button>
              </div>
            </div>
          </dialog>
        )}
      </form>
    </FormContext.Provider>
  );
}

/** Esito dell'ultimo invio del modulo in cui si trova il componente (per esempio per i rimandi accanto a un campo). */
export function useFormResult(): FormState {
  return useContext(FormContext).state;
}

/** Errore generale in cima al modulo, oppure conferma dopo un invio riuscito. */
function FormMessages() {
  const { state } = useContext(FormContext);
  return <FormStateMessages state={state} />;
}

/** I messaggi di un esito del modulo, senza il modulo (li usa anche l'anteprima dello stile con esiti dimostrativi). */
export function FormStateMessages({ state }: { state: FormState }) {
  const fieldCount = Object.keys(state.fieldErrors).length;
  if (state.status === 'success' && (state.message || state.results)) {
    return (
      <div role="status">
        {state.message && <p className="ui-form-success">{state.message}</p>}
        {state.results && state.results.length > 0 && <ResultRows rows={state.results} />}
      </div>
    );
  }
  if (state.status !== 'error') return null;
  if (!state.formError) {
    // Solo errori di campo: un riepilogo annunciato, i dettagli accanto ai campi.
    return (
      <p className="sr-only" role="alert">
        {fieldCount === 1 ? 'Un campo da correggere.' : `${fieldCount} campi da correggere.`}
      </p>
    );
  }
  return (
    <>
      <div className="ui-form-error" role="alert" tabIndex={-1}>
        <p>{state.formError}</p>
        {state.formErrorDetails && (
          <ul>
            {state.formErrorDetails.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        )}
      </div>
      {/* rimandi che aiutano a rimediare (per esempio «Registra il conto» dopo un estratto di un conto sconosciuto) */}
      {state.results && state.results.length > 0 && <ResultRows rows={state.results} />}
    </>
  );
}

/** Esito riga per riga (per esempio un sollecito per cliente): testo e, se c'è, il rimando interno. */
function ResultRows({ rows }: { rows: NonNullable<FormState['results']> }) {
  return (
    <ul className="ui-results">
      {rows.map((row) => (
        <li key={row.key} className={cx('ui-result', `ui-result-${row.tone}`)}>
          <span className="ui-result-title">{row.title}</span>
          <span className="ui-result-text">{row.text}</span>
          {row.href && row.href.startsWith('/') && (
            <a href={row.href} className="ui-result-link">
              {row.hrefLabel ?? 'Apri'}
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

// ——— Campi ———

/**
 * Conteggio dei caratteri (e delle righe) di un campo di testo, come aiuto mentre si scrive: i tetti veri li controlla
 * l'API. I caratteri si contano come punti di codice (una lettera accentata o un'emoji valgono uno).
 */
export interface TextCounter {
  maxChars: number;
  maxLines?: number;
}

export function counterText(value: string, counter: TextCounter): { text: string; over: boolean } {
  const chars = Array.from(value).length;
  const lines = value === '' ? 0 : value.split('\n').length;
  const over = chars > counter.maxChars || (counter.maxLines !== undefined && lines > counter.maxLines);
  const charPart = `${chars.toLocaleString('it-IT')} di ${counter.maxChars.toLocaleString('it-IT')} caratteri`;
  const linePart = counter.maxLines === undefined ? '' : ` · ${lines.toLocaleString('it-IT')} di ${counter.maxLines.toLocaleString('it-IT')} righe`;
  return { text: `${charPart}${linePart}`, over };
}

/**
 * Il conteggio segue il campo anche quando il modulo si azzera (`form.reset()` dopo un invio riuscito, che non manda
 * eventi `input`/`change`): all'evento `reset` del modulo, dopo che i valori sono tornati quelli iniziali, `onReset`
 * riceve il valore vero del campo (anche se il reset è stato annullato). Restituisce la funzione che smette di ascoltare.
 */
export function watchFormReset(field: { readonly form: EventTarget | null; readonly value: string }, onReset: (value: string) => void): () => void {
  const form = field.form;
  if (!form) return () => undefined;
  // l'evento `reset` parte prima che i valori tornino quelli iniziali: si legge il campo subito dopo
  const listener = () => queueMicrotask(() => onReset(field.value));
  form.addEventListener('reset', listener);
  return () => form.removeEventListener('reset', listener);
}

/** Contatore riallineato al reset del modulo, solo per i campi con il conteggio. */
function useResetCounter(ref: RefObject<HTMLInputElement | HTMLTextAreaElement | null>, enabled: boolean, setTyped: (value: string) => void) {
  useEffect(() => {
    const field = ref.current;
    if (!enabled || !field) return;
    return watchFormReset(field, setTyped);
  }, [ref, enabled, setTyped]);
}

function Counter({ value, counter, id }: { value: string; counter: TextCounter; id: string }) {
  const { text, over } = counterText(value, counter);
  return (
    <p id={id} className={cx('ui-counter', over && 'ui-counter-over')} aria-live="polite">
      {text}
      {over && ' (oltre il tetto)'}
    </p>
  );
}

interface FieldBase {
  name: string;
  label: string;
  /** Suggerimento sotto il campo. */
  hint?: string;
  required?: boolean;
  /** Occupa tutta la larghezza della griglia del modulo. */
  wide?: boolean;
}

function useField(name: string) {
  const { state } = useContext(FormContext);
  const id = useId();
  const error = state.fieldErrors[name];
  return { id, error, hintId: `${id}-hint`, errorId: `${id}-error` };
}

function describedBy(hint: string | undefined, hintId: string, error: string | undefined, errorId: string): string | undefined {
  const ids = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ');
  return ids || undefined;
}

function FieldFrame({
  id,
  label,
  required,
  hint,
  hintId,
  error,
  errorId,
  wide,
  extra,
  children,
}: {
  id: string;
  label: string;
  required: boolean | undefined;
  hint: string | undefined;
  hintId: string;
  error: string | undefined;
  errorId: string;
  wide: boolean | undefined;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={cx('ui-field', wide && 'ui-field-wide')}>
      <label htmlFor={id} className="ui-label">
        {label}
        {required && (
          <span className="ui-required" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {children}
      {hint && (
        <p id={hintId} className="ui-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-field-error">
          {error}
        </p>
      )}
      {extra}
    </div>
  );
}

interface TextFieldProps extends FieldBase {
  type?: 'text' | 'email' | 'tel' | 'date' | 'datetime-local' | 'time' | 'search';
  defaultValue?: string | null;
  autoComplete?: string;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'email' | 'tel';
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  /** Campo controllato dal componente che lo contiene (per esempio un importo proposto da un aiuto alla compilazione). */
  value?: string;
  onValueChange?: (value: string) => void;
  /** Conteggio dei caratteri sotto il campo (aiuto: il tetto lo controlla l'API). */
  counter?: TextCounter;
}

export function TextField({ name, label, hint, required, wide, type = 'text', defaultValue, value, onValueChange, counter, ...rest }: TextFieldProps) {
  const { id, error, hintId, errorId } = useField(name);
  const [typed, setTyped] = useState(defaultValue ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  useResetCounter(inputRef, counter !== undefined && value === undefined, setTyped);
  const control =
    value === undefined
      ? {
          defaultValue: defaultValue ?? '',
          ...(counter ? { onChange: (event: ChangeEvent<HTMLInputElement>) => setTyped(event.currentTarget.value) } : {}),
        }
      : { value, onChange: (event: ChangeEvent<HTMLInputElement>) => onValueChange?.(event.currentTarget.value) };
  const counterId = `${id}-counter`;
  const described = [describedBy(hint, hintId, error, errorId), counter ? counterId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <FieldFrame
      id={id}
      label={label}
      required={required}
      hint={hint}
      hintId={hintId}
      error={error}
      errorId={errorId}
      wide={wide}
      extra={counter ? <Counter value={value ?? typed} counter={counter} id={counterId} /> : undefined}
    >
      <input
        ref={inputRef}
        id={id}
        name={name}
        type={type}
        className="ui-input"
        {...control}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...rest}
      />
    </FieldFrame>
  );
}

export function TextAreaField({
  name,
  label,
  hint,
  required,
  wide = true,
  defaultValue,
  rows = 4,
  maxLength,
  counter,
  monospace = false,
}: FieldBase & {
  defaultValue?: string | null;
  rows?: number;
  maxLength?: number;
  /** Conteggio di caratteri e righe sotto il campo (aiuto: i tetti li controlla l'API). */
  counter?: TextCounter;
  /** Testo a spaziatura fissa (per esempio un modello con i campi da sostituire). */
  monospace?: boolean;
}) {
  const { id, error, hintId, errorId } = useField(name);
  const [typed, setTyped] = useState(defaultValue ?? '');
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useResetCounter(areaRef, counter !== undefined, setTyped);
  const counterId = `${id}-counter`;
  const described = [describedBy(hint, hintId, error, errorId), counter ? counterId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <FieldFrame
      id={id}
      label={label}
      required={required}
      hint={hint}
      hintId={hintId}
      error={error}
      errorId={errorId}
      wide={wide}
      extra={counter ? <Counter value={typed} counter={counter} id={counterId} /> : undefined}
    >
      <textarea
        ref={areaRef}
        id={id}
        name={name}
        rows={rows}
        maxLength={maxLength}
        className={cx('ui-input ui-textarea', monospace && 'ui-textarea-mono')}
        defaultValue={defaultValue ?? ''}
        onChange={counter ? (event) => setTyped(event.currentTarget.value) : undefined}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
      />
    </FieldFrame>
  );
}

export interface Option {
  value: string;
  label: string;
}

export function SelectField({
  name,
  label,
  hint,
  required,
  wide,
  options,
  defaultValue,
  placeholder,
  extra,
  onValueChange,
}: FieldBase & {
  options: readonly Option[];
  defaultValue?: string | null;
  placeholder?: string;
  /** Contenuto sotto l'errore del campo (per esempio i rimandi che lo spiegano). */
  extra?: ReactNode;
  /** Avvisa della scelta mentre si compila (per esempio per mostrare i campi che ne dipendono); il campo resta libero. */
  onValueChange?: (value: string) => void;
}) {
  const { id, error, hintId, errorId } = useField(name);
  return (
    <FieldFrame id={id} label={label} required={required} hint={hint} hintId={hintId} error={error} errorId={errorId} wide={wide} extra={extra}>
      <select
        id={id}
        name={name}
        className="ui-input ui-select"
        defaultValue={defaultValue ?? ''}
        onChange={onValueChange ? (event) => onValueChange(event.currentTarget.value) : undefined}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint, hintId, error, errorId)}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldFrame>
  );
}

export function CheckboxField({
  name,
  label,
  hint,
  defaultChecked,
  onChange,
}: {
  name: string;
  label: string;
  hint?: string;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
}) {
  const { id, error, hintId, errorId } = useField(name);
  return (
    <div className="ui-field ui-field-wide">
      <span className="ui-checkbox">
        <input
          id={id}
          name={name}
          type="checkbox"
          defaultChecked={defaultChecked}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(hint, hintId, error, errorId)}
          onChange={onChange ? (event) => onChange(event.currentTarget.checked) : undefined}
        />
        <label htmlFor={id}>{label}</label>
      </span>
      {hint && (
        <p id={hintId} className="ui-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="ui-field-error">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Errore di un campo che non è un singolo controllo (per esempio l'elenco delle righe da scegliere): il messaggio
 * dello schema o dell'API, accanto al gruppo. Il fuoco ci arriva come per gli altri errori.
 */
export function FieldMessage({ name }: { name: string }) {
  const { state } = useContext(FormContext);
  const error = state.fieldErrors[name];
  if (!error) return null;
  return (
    <p className="ui-field-error" role="alert" data-field-error="" tabIndex={-1}>
      {error}
    </p>
  );
}

/** Gruppo di campi con un titolo (per esempio "Dati fiscali"). */
/** Scelta di un file da caricare (per esempio un estratto conto): il file lo legge la Server Action, mai il browser. */
export function FileField({ name, label, hint, required, wide = true, accept }: FieldBase & { accept?: string }) {
  const { id, error, hintId, errorId } = useField(name);
  return (
    <FieldFrame id={id} label={label} required={required} hint={hint} hintId={hintId} error={error} errorId={errorId} wide={wide}>
      <input
        id={id}
        name={name}
        type="file"
        className="ui-input ui-input-file"
        accept={accept}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(hint, hintId, error, errorId)}
      />
    </FieldFrame>
  );
}

export function FieldGroup({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="ui-fieldset">
      <legend className="ui-legend">{legend}</legend>
      <div className="ui-form-grid">{children}</div>
    </fieldset>
  );
}

/** Pulsante d'invio: disattivato e con il testo di attesa mentre la richiesta è in corso. */
export function SubmitButton({
  children,
  pendingLabel = 'Salvataggio…',
  variant = 'primary',
  size = 'md',
}: {
  children: ReactNode;
  pendingLabel?: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
}) {
  const { pending } = useContext(FormContext);
  return (
    <button
      type="submit"
      className={cx('ui-button', `ui-button-${variant}`, size === 'sm' && 'ui-button-sm')}
      disabled={pending}
      aria-busy={pending || undefined}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

/** Riga dei pulsanti in fondo al modulo. */
export function FormActions({ children }: { children: ReactNode }) {
  return <div className="ui-form-actions">{children}</div>;
}

// ——— Finestra di dialogo ———

/**
 * Pulsante che apre una finestra di dialogo modale (elemento <dialog>: fuoco trattenuto, Esc per chiudere).
 * Un modulo dentro la finestra la chiude da sé dopo un invio riuscito.
 */
export function DialogButton({
  label,
  title,
  description,
  variant = 'secondary',
  size = 'sm',
  children,
}: {
  label: string;
  title: string;
  description?: string;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  // Il contenuto si monta a ogni apertura: il modulo riparte pulito, senza errori vecchi.
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);

  function show() {
    setRound((value) => value + 1);
    setOpen(true);
    ref.current?.showModal();
  }

  function close() {
    ref.current?.close();
  }

  return (
    <>
      <button type="button" className={cx('ui-button', `ui-button-${variant}`, size === 'sm' && 'ui-button-sm')} onClick={show} aria-haspopup="dialog">
        {label}
      </button>
      <dialog
        ref={ref}
        className="ui-dialog"
        aria-labelledby={titleId}
        aria-describedby={description ? textId : undefined}
        onClose={() => setOpen(false)}
      >
        <div className="ui-dialog-body">
          <div className="ui-dialog-head">
            <h2 id={titleId} className="ui-dialog-title">
              {title}
            </h2>
            <button type="button" className="ui-icon-button" onClick={close} aria-label="Chiudi">
              <span aria-hidden="true">×</span>
            </button>
          </div>
          {description && (
            <p id={textId} className="ui-dialog-text">
              {description}
            </p>
          )}
          <DialogContext.Provider value={{ close }}>{open && <div key={round}>{children}</div>}</DialogContext.Provider>
        </div>
      </dialog>
    </>
  );
}

/** Pulsante "Annulla" che chiude la finestra di dialogo in cui si trova. */
export function DialogCancel({ children = 'Annulla' }: { children?: ReactNode }) {
  const dialog = useContext(DialogContext);
  if (!dialog) return null;
  return (
    <button type="button" className="ui-button ui-button-secondary" onClick={dialog.close}>
      {children}
    </button>
  );
}
