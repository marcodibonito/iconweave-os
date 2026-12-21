// Componenti del governo delle azioni: schede di Impostazioni, fascia dell'arresto di emergenza, livelli, esiti,
// regole in parole, permessi di un agente, filtri di audit e registro. Solo aspetto: le regole le applica l'API.
// Lo stile sta in globals.css (classi "gov-"). Tutti compaiono anche in /anteprima-stile con dati dimostrativi.
import type {
  CapabilityResponse,
  DecisionOutcome,
  EmergencyStopResponse,
  ConnectionsResponse,
  FicWriteConnectionResponse,
  LedgerStatus,
  ModelConnectionResponse,
  NotificationConnectionResponse,
  RiskLevel,
} from '@iconweave/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { ACCESS_INFO_TEXT, ACCESS_RESTRICT_HOW, ACCESS_UNBOUNDED_MARK, ACCESS_UNBOUNDED_TEXT, type CapabilityAccessMarks } from '../lib/access-boundary-labels';
import { countLabel, formatDateTime } from '../lib/format';
import { getEmergencyStop } from '../lib/governance-data';
import {
  centsText,
  findOperationInfo,
  LEDGER_STATUS,
  LEVEL,
  operationLabel,
  OUTCOME,
  ruleText,
  UNREGISTERED_OPERATION_LABEL,
} from '../lib/governance-labels';
import { ConnectionList } from './connections';
import { CHATGPT_NOTE, chatgptHonestStatus, CLAUDE_PLAN_NOTE, modelRoutesSummary, ROUTE_TEXT } from '../lib/model-labels';
import { connectionHeadline } from '../lib/notification-labels';
import { ficWriteConnectionLines } from '../lib/fic-payment-labels';
import { ChevronRightIcon } from './icons';
import { buttonClass, DataList, Pill } from './ui';

// ——— Schede di Impostazioni ———

export type GovernanceTab = 'arresto' | 'agenti' | 'policy' | 'audit' | 'registro' | 'azioni' | 'notifiche' | 'modelli' | 'tema' | 'gate' | 'deleghe' | 'battito' | 'backup' | 'ripresa' | 'conservazione';

/**
 * Le quindici parti delle impostazioni (le sette del governo, con le azioni logiche, i modelli degli agenti, il tema dell'interfaccia, i gate G1–G5, le deleghe al CEO, il battito dei compiti, i backup, la ripresa del lavoro interrotto e la conservazione dei dati), ognuna con il suo indirizzo: filtri e pagine restano nell'indirizzo e ogni pagina legge
 * solo i dati che mostra. L'arresto di emergenza è la prima, perché è l'azione più importante.
 */
export const GOVERNANCE_TABS: ReadonlyArray<{ key: GovernanceTab; href: string; label: string }> = [
  { key: 'arresto', href: '/impostazioni', label: 'Arresto e stato' },
  { key: 'agenti', href: '/impostazioni/agenti', label: 'Agenti e permessi' },
  { key: 'policy', href: '/impostazioni/policy', label: 'Storia della policy' },
  { key: 'audit', href: '/impostazioni/audit', label: 'Audit' },
  { key: 'registro', href: '/impostazioni/registro', label: 'Registro delle azioni' },
  { key: 'azioni', href: '/impostazioni/azioni', label: 'Azioni' },
  { key: 'notifiche', href: '/impostazioni/notifiche', label: 'Notifiche' },
  { key: 'modelli', href: '/impostazioni/modelli', label: 'Modelli' },
  { key: 'tema', href: '/impostazioni/tema', label: 'Tema' },
  { key: 'gate', href: '/impostazioni/gate', label: 'Gate' },
  { key: 'deleghe', href: '/impostazioni/deleghe', label: 'Deleghe' },
  { key: 'battito', href: '/impostazioni/battito', label: 'Battito' },
  { key: 'backup', href: '/impostazioni/backup', label: 'Backup' },
  { key: 'ripresa', href: '/impostazioni/ripresa', label: 'Ripresa' },
  { key: 'conservazione', href: '/impostazioni/conservazione', label: 'Conservazione' },
];

export function GovernanceTabs({ active }: { active: GovernanceTab }) {
  return (
    <nav className="ui-tabs gov-tabs" aria-label="Parti delle impostazioni">
      {GOVERNANCE_TABS.map((tab) => (
        <Link key={tab.key} href={tab.href} className="ui-tab" aria-current={tab.key === active ? 'page' : undefined}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

// ——— Arresto di emergenza ———

/** Fascia ben visibile quando l'arresto è attivo. Il testo dice lo stato: il colore non è l'unico segnale. */
export function EmergencyStopBanner({ state, href = '/impostazioni' }: { state: EmergencyStopResponse; href?: string }) {
  return (
    <section className="gov-stop-banner" aria-label="Arresto di emergenza">
      <strong className="gov-stop-badge">Arresto di emergenza attivo</strong>
      <span className="gov-stop-text">
        Il Governor nega ogni nuova azione degli agenti, tranne la notifica Telegram al proprietario.
        {state.changedAt && <> Attivo dal {formatDateTime(state.changedAt)}.</>}
        {state.lastChangeReason && <> Motivo: {state.lastChangeReason}</>}
        {state.uncertainActions > 0 && (
          <> · {countLabel(state.uncertainActions, 'azione', 'azioni')} con esito incerto da riconciliare.</>
        )}
      </span>
      <Link href={href} className={buttonClass('secondary', 'sm')}>
        Vai a Impostazioni
      </Link>
    </section>
  );
}

/**
 * Lettura dello stato dall'API e fascia, in ogni pagina della dashboard. Se lo stato non si legge lo si dice:
 * meglio un avviso che una fascia mancante per sbaglio.
 */
export async function EmergencyStopNotice() {
  const result = await getEmergencyStop();
  if (result.kind === 'ok') return result.data.active ? <EmergencyStopBanner state={result.data} /> : null;
  return (
    <p className="gov-stop-unknown" role="status">
      Stato dell&apos;arresto di emergenza non disponibile: {result.kind === 'error' ? result.message : 'servizio non raggiungibile.'}{' '}
      <Link href="/impostazioni">Controlla in Impostazioni</Link>
    </p>
  );
}

// ——— Livelli, esiti, stati ———

export function LevelPill({ level }: { level: RiskLevel }) {
  return (
    <span className="gov-level" title={`${LEVEL[level].name}: ${LEVEL[level].text}`}>
      <Pill tone={LEVEL[level].tone}>
        {level} · {LEVEL[level].name}
      </Pill>
    </span>
  );
}

export function OutcomePill({ outcome }: { outcome: DecisionOutcome }) {
  return <Pill tone={OUTCOME[outcome].tone}>{OUTCOME[outcome].label}</Pill>;
}

export function LedgerStatusPill({ status }: { status: LedgerStatus }) {
  return <Pill tone={LEDGER_STATUS[status].tone}>{LEDGER_STATUS[status].label}</Pill>;
}

/** Regola in parole, con il codice registrato nell'audit accanto. */
export function RuleText({ code }: { code: string | null }) {
  if (code === null) return <>—</>;
  return (
    <span className="gov-rule">
      <span>{ruleText(code)}</span>
      <code className="gov-code">{code}</code>
    </span>
  );
}

/** Nome leggibile dell'operazione con il tipo tecnico sotto. */
export function OperationName({ type }: { type: string | null }) {
  if (type === null) return <>—</>;
  const info = findOperationInfo(type);
  return (
    <span className="gov-operation">
      <span>{info ? info.label : UNREGISTERED_OPERATION_LABEL}</span>
      <code className="gov-code">{type}</code>
      {info && <span className="gov-operation-provider">{info.provider}</span>}
    </span>
  );
}

// ——— Permesso di un agente ———

const listText = (values: string[] | null, none: string): ReactNode =>
  values === null ? none : values.length === 0 ? 'Nessuno' : (
    <ul className="gov-values">
      {values.map((value) => (
        <li key={value}>
          <code className="gov-code">{value}</code>
        </li>
      ))}
    </ul>
  );

/** Stessa regola di `listText`, in una riga di testo: nel summary di un details ci va solo contenuto di frase. */
const listLine = (values: string[] | null, none: string): string =>
  values === null ? none : values.length === 0 ? 'Nessuno' : values.join(', ');

/**
 * Un permesso (capability) della policy vigente: operazione, livello massimo, risorse e destinatari ammessi, tetto di
 * costo, scadenza, sospensione. `now` serve solo a dire se la scadenza è passata (lo decide comunque il Governor).
 *
 * È una sezione comprimibile (details nativo, senza JavaScript), chiusa salvo `defaultOpen`: la riga chiusa dice
 * operazione, livello massimo, risorse in breve (troncate con i puntini, intere nel `title`) e stato; i comandi stanno
 * nel contenuto, mai nel summary.
 */
export function CapabilityView({
  capability,
  now,
  actions,
  defaultOpen = false,
  access,
  unusedDays = 30,
}: {
  capability: CapabilityResponse;
  now: Date;
  actions?: ReactNode;
  defaultOpen?: boolean;
  /** Confini del permesso dall'API (`GET /policy`, campo `access`): segni nella riga chiusa e spiegazione dentro. */
  access?: CapabilityAccessMarks;
  /** Giorni guardati per «non usato di recente» (dall'API). */
  unusedDays?: number;
}) {
  const info = findOperationInfo(capability.operationType);
  const expired = capability.expiresAt !== null && Date.parse(capability.expiresAt) <= now.getTime();
  const resources = info?.resource === undefined ? null : listLine(capability.allowedResources, `Tutte (${info.resource})`);
  const unregistered = info === undefined;
  return (
    <details className={capability.suspension || expired || unregistered ? 'gov-cap gov-cap-off' : 'gov-cap'} open={defaultOpen || undefined}>
      <summary className="gov-cap-sum">
        <ChevronRightIcon className="gov-cap-arrow" size={18} />
        <h3 className="gov-cap-title">{operationLabel(capability.operationType)}</h3>
        <span className="gov-cap-pills">
          <LevelPill level={capability.maxLevel} />
          {resources !== null && (
            <span className="gov-cap-res" title={`Risorse ammesse: ${resources}`}>
              <span className="gov-cap-res-label">Risorse </span>
              <code className="gov-code">{resources}</code>
            </span>
          )}
          {unregistered ? (
            <Pill tone="neutral">Non più nel registro</Pill>
          ) : capability.suspension ? (
            <Pill tone="orange">Sospeso</Pill>
          ) : expired ? (
            <Pill tone="neutral">Scaduto</Pill>
          ) : (
            <Pill tone="success">In vigore</Pill>
          )}
          {access && access.unbounded.length > 0 && <Pill tone="danger">{ACCESS_UNBOUNDED_MARK}</Pill>}
          {access?.informative.map((reason) => (
            <Pill key={reason} tone="neutral">
              {ACCESS_INFO_TEXT[reason].label}
            </Pill>
          ))}
        </span>
      </summary>
      <div className="gov-cap-body">
        {access && access.unbounded.length > 0 && (
          <div className="gov-cap-access" role="note">
            {access.unbounded.map((reason) => (
              <p key={reason}>
                <strong>{ACCESS_UNBOUNDED_TEXT[reason].label}.</strong> {ACCESS_UNBOUNDED_TEXT[reason].text}
              </p>
            ))}
            <p>{ACCESS_RESTRICT_HOW}</p>
          </div>
        )}
        {access?.informative.map((reason) => (
          <p key={reason} className="gov-cap-base">
            {ACCESS_INFO_TEXT[reason].text(unusedDays)}
          </p>
        ))}
        {info && <p className="gov-cap-base">Livello di base {info.baseLevel}</p>}
        {unregistered && (
          <p className="gov-cap-base">
            L&apos;operazione non è più nel registro: il Governor ignora questo permesso e la nega. Si può solo revocare.
          </p>
        )}
        <DataList
          items={[
            { label: 'Operazione', value: <OperationName type={capability.operationType} /> },
            { label: 'Livello massimo', value: <LevelPill level={capability.maxLevel} /> },
            { label: 'Risorse ammesse', value: info?.resource === undefined ? 'Non si applica' : listText(capability.allowedResources, `Tutte (${info.resource})`) },
            { label: 'Destinatari ammessi', value: info?.recipients ? listText(capability.allowedRecipients, 'Tutti') : 'Non si applica' },
            { label: 'Tetto di costo', value: `${centsText(capability.maxCostCentsPerAction)} per azione` },
            { label: 'Scadenza', value: capability.expiresAt === null ? 'Nessuna' : `${formatDateTime(capability.expiresAt)}${expired ? ' (passata)' : ''}` },
            {
              label: 'Sospensione',
              value: capability.suspension ? `Dal ${formatDateTime(capability.suspension.at)}: ${capability.suspension.reason}` : 'No',
            },
          ]}
        />
        {actions !== undefined && <div className="ui-button-row">{actions}</div>}
      </div>
    </details>
  );
}

// ——— Dati grezzi ———

/** Contenuto JSON (payload, risultato, prova) così com'è registrato, leggibile e senza scorrere la pagina. */
export function JsonBlock({ value, label }: { value: unknown; label: string }) {
  if (value === null || value === undefined) return <>—</>;
  return (
    <pre className="gov-json" aria-label={label} tabIndex={0}>
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

// ——— Filtri ———

export interface FilterField {
  name: string;
  label: string;
  value: string;
  /** Prima voce: nessun filtro. */
  allLabel: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  /** `date`: campo data al posto dell'elenco (vuoto = nessun filtro; `allLabel` e `options` non servono). */
  type?: 'select' | 'date';
}

/**
 * Filtri come modulo GET semplice (funziona anche senza JavaScript): ogni scelta è un elenco con la sua etichetta.
 * Un nuovo filtro riparte dalla prima pagina; `keep` conserva parametri che il modulo non mostra.
 */
export function FilterForm({
  action,
  fields,
  resetHref,
  active,
  label,
  keep = {},
}: {
  action: string;
  fields: readonly FilterField[];
  resetHref: string;
  active: boolean;
  label: string;
  keep?: Record<string, string>;
}) {
  return (
    <form className="gov-filters" action={action} method="get" aria-label={label}>
      {fields.map((field) => (
        <div key={field.name} className="ui-field">
          <label className="ui-label" htmlFor={`filtro-${action}-${field.name}`}>
            {field.label}
          </label>
          {field.type === 'date' ? (
            <input id={`filtro-${action}-${field.name}`} name={field.name} type="date" defaultValue={field.value} className="ui-input" />
          ) : (
            <select id={`filtro-${action}-${field.name}`} name={field.name} defaultValue={field.value} className="ui-input ui-select">
              <option value="">{field.allLabel}</option>
              {field.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
      {Object.entries(keep).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="gov-filters-actions">
        <button type="submit" className={buttonClass('secondary')}>
          Filtra
        </button>
        {active && (
          <Link href={resetHref} className={buttonClass('ghost')}>
            Togli i filtri
          </Link>
        )}
      </div>
    </form>
  );
}

// ——— Onestà sullo stato ———

/**
 * Che cosa il sistema oggi non fa ancora. Niente pulsanti per funzioni che non esistono. `telegram`: stato del
 * collegamento delle notifiche letto dall'API (null se non si legge; assente nell'anteprima dello stile).
 */
export function HonestStatus({
  telegram,
  models,
  ficWrite,
  connections,
}: {
  telegram?: NotificationConnectionResponse | null;
  models?: ModelConnectionResponse | null;
  ficWrite?: FicWriteConnectionResponse | null;
  /** Collegamenti da rinnovare (puntata 97); null se non si legge, assente nell'anteprima dello stile. */
  connections?: ConnectionsResponse | null;
}) {
  const headline = telegram ? connectionHeadline(telegram) : null;
  const ficLines = ficWrite ? ficWriteConnectionLines(ficWrite) : null;
  const chatgpt = chatgptHonestStatus(models);
  return (
    <ul className="gov-honest">
      {connections !== undefined && (
        <li>
          <strong>Le credenziali valgono ancora?</strong> Lo dicono gli ultimi usi registrati, non una prova fatta adesso.
          <ConnectionList connections={connections} />
        </li>
      )}
      <li>
        <strong>Cinque collegamenti esterni, tutti tramite il Tool Gateway.</strong> Ognuno funziona solo con le chiavi nel .env
        del worker e il permesso dell&apos;agente; se e come sono collegati lo dice la pagina di ciascuno (per le notifiche anche qui).
        Fatture in Cloud in lettura (fatture, rate, conti di pagamento, categorie delle spese ed email di clienti e fornitori): <Link href="/fatture/importazioni">Fatture · Importazioni</Link>.
        In scrittura solo incassi, pagamenti e storni delle rate, uno alla volta e sempre con il tuo consenso, con un token
        distinto:{' '}
        {ficLines ? (
          <>{ficLines.map((line) => line.text).join(' ')} </>
        ) : ficWrite === null ? (
          <>stato non disponibile adesso. </>
        ) : null}
        La posta in lettura (lead e F24 del commercialista): <Link href="/posta/letture">Posta · Letture</Link>. L&apos;invio di
        email, sempre con il tuo consenso, con un permesso Google distinto: <Link href="/posta/inviate">Posta · Email in uscita</Link>. Il
        calendario in scrittura, solo sul calendario dedicato delle scadenze:{' '}
        <Link href="/calendario/sincronizzazioni">Calendario · Sincronizzazioni</Link>. Le notifiche Telegram al proprietario, che
        avvisano e basta:{' '}
        {headline ? (
          <>
            <Pill tone={headline.tone}>{headline.label}</Pill> {headline.text}.{' '}
          </>
        ) : telegram === null ? (
          <>stato non disponibile adesso. </>
        ) : null}
        <Link href="/impostazioni/notifiche">Impostazioni · Notifiche</Link>.
      </li>
      <li>
        <strong>Cosa non c&apos;è ancora.</strong> Da Telegram non si approva né si comanda nulla, e il bot non legge i messaggi. Nessuna
        email parte da sola né a orario: le scrivi tu o prepari tu i solleciti, e ognuna aspetta il tuo consenso. Nessun agente
        chiama ancora un modello AI: in <Link href="/impostazioni/modelli">Impostazioni · Modelli</Link> scegli e prepari il
        modello di ciascuno, con la classe dei dati di ogni compito
        {models ? <>; oggi {modelRoutesSummary(models)}</> : models === null ? <>; lo stato delle strade dei modelli non è disponibile adesso</> : null}.{' '}
        {CHATGPT_NOTE}{' '}
        {chatgpt ? (
          <>
            {ROUTE_TEXT.openai_chatgpt}: <Pill tone={chatgpt.tone}>{chatgpt.label}</Pill> {chatgpt.text}.{' '}
          </>
        ) : models === null ? (
          <>{ROUTE_TEXT.openai_chatgpt}: stato non disponibile adesso. </>
        ) : null}
        {CLAUDE_PLAN_NOTE}
      </li>
      <li>
        <strong>Le azioni L2 partono solo con il tuo consenso.</strong> Il Governor risponde «serve il consenso» e la richiesta
        compare in <Link href="/approvazioni">Approvazioni</Link>, dove decidi sul contenuto esatto; approvata, l&apos;azione
        riparte dal worker e viene rivalutata. Se la rivalutazione la nega (per esempio per l&apos;arresto di emergenza), tolta la
        causa puoi riprovare l&apos;esecuzione dalla scheda finché il consenso vale. Oggi l&apos;unica funzione che produce azioni L2 è
        l&apos;invio di email.
      </li>
      <li>
        <strong>Le azioni con esito incerto si chiariscono con una prova.</strong> Nessun nuovo tentativo automatico parte: dalla
        scheda nel <Link href="/impostazioni/registro">registro delle azioni</Link> chiedi la verifica presso il fornitore (la fa
        il worker, è solo una lettura) e, se non conclude o il fornitore non sa verificare, la chiudi tu a mano come avvenuta o
        non avvenuta, con la prova. La stessa azione non si riesegue mai. Oggi sanno verificare un esito il calendario e l&apos;invio di
        email (cerca il messaggio tra gli inviati); le azioni incerte da oltre 24 ore sono segnalate.
      </li>
      <li>
        <strong>Le operazioni L3 restano al proprietario.</strong> Pagamenti ed emissione di fatture verso SDI non si
        concedono mai a un agente.
      </li>
    </ul>
  );
}
