// Parti della pagina delle notifiche Telegram: che cosa Telegram non fa, i passi del collegamento con l'esito di
// ciascuno e che cosa fare, la notifica di prova, l'elenco degli avvisi con lo stato in parole. Solo aspetto: gli stati
// li calcola l'API, le parole stanno in lib/notification-labels.ts. Nessun valore del token o della conversazione:
// l'API non li conosce. Lo stile sta in globals.css (classi "ntf-").
import type { NotificationConnectionResponse, NotificationResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { sendTestNotification } from '../app/impostazioni/notifiche/actions';
import { countLabel, formatDateTime } from '../lib/format';
import { notificationErrorText } from '../lib/governance-labels';
import {
  type ConnectionStep,
  connectionSteps,
  budgetLines,
  reportLines,
  reportTarget,
  digestLines,
  groupingText,
  kindLabel,
  ledgerTarget,
  linkTarget,
  noticeState,
  STEP_STATE,
  testAvailability,
} from '../lib/notification-labels';
import { ActionForm, SubmitButton } from './form';
import { Button, type Column, DataList, DataTable, Pill } from './ui';

const cx = (...names: Array<string | false | undefined>): string => names.filter(Boolean).join(' ');

// ——— Che cosa Telegram non fa ———

export function TelegramLimits() {
  return (
    <ul className="gov-honest">
      <li>
        <strong>Da Telegram non si approva e non si comanda nulla.</strong> Nessun messaggio, pulsante o risposta nella chat
        decide qualcosa: consensi, arresto di emergenza e chiusure a mano si fanno solo qui, dopo l&apos;accesso.
      </li>
      <li>
        <strong>Il bot non legge.</strong> Quello che scrivi al bot non arriva a Iconweave OS: il sistema manda soltanto.
      </li>
      <li>
        <strong>I messaggi dicono solo che c&apos;è qualcosa e dove guardare.</strong> Frasi fisse con dei numeri e, se
        l&apos;indirizzo pubblico è impostato, il link alla pagina: nessun nome, importo, indirizzo o testo esce verso Telegram.
      </li>
      <li>
        <strong>Ogni invio passa dal Governor e dal Tool Gateway</strong>, a nome dell&apos;agente notifier, e finisce nel{' '}
        <Link href="/impostazioni/registro">registro delle azioni</Link>. Un invio dall&apos;esito incerto non si ripete.
      </li>
    </ul>
  );
}

// ——— Collegamento ———

function StepTodo({ step, connection }: { step: ConnectionStep; connection: NotificationConnectionResponse }) {
  if (step.key === 'bot') {
    return (
      <ol className="em-steps">
        <li>
          In Telegram apri BotFather, crea un bot nuovo (<code className="gov-code">/newbot</code>) e scrivigli un messaggio
          qualsiasi dalla tua conversazione privata.
        </li>
        <li>
          Nel tuo terminale, dalla cartella del progetto, esegui <code className="gov-code">pnpm telegram:setup</code>: chiede il
          token, trova la conversazione e li scrive nel .env del worker senza mostrarli.
        </li>
        <li>Riavvia il worker: all&apos;avvio dichiara se il bot è configurato e questa pagina lo dice.</li>
      </ol>
    );
  }
  if (step.key === 'permission') {
    return (
      <p className="card-note">
        Da concedere (o riattivare, se sospeso) all&apos;agente {connection.agentKey} in{' '}
        <Link href="/impostazioni/agenti">Impostazioni · Agenti e permessi</Link>: operazione{' '}
        <code className="gov-code">{connection.permission.operationType}</code>, livello L0, risorsa{' '}
        <code className="gov-code">{connection.resource}</code> (la conversazione privata del proprietario configurata nel worker).
      </p>
    );
  }
  if (step.key === 'link') {
    return (
      <p className="card-note">
        Nel .env del worker imposta <code className="gov-code">PUBLIC_WEB_URL</code> con l&apos;indirizzo da cui apri questa
        interfaccia (https, oppure http su localhost), poi riavvia il worker. Con un indirizzo localhost il link funziona solo da
        questo computer, non dal telefono.
      </p>
    );
  }
  const blocked = connection.reconfigureCode === 'BOT_BLOCKED';
  return (
    <ol className="em-steps">
      {blocked && <li>In Telegram riapri la conversazione con il bot e sbloccalo (Riavvia o Sblocca).</li>}
      <li>
        Nel tuo terminale esegui di nuovo <code className="gov-code">pnpm telegram:setup</code>.
      </li>
      <li>Riavvia il worker: gli avvisi fermi ripartono da soli.</li>
    </ol>
  );
}

/** I quattro passi, ognuno con il suo esito e, se manca, che cosa fare. */
export function ConnectionSteps({ connection }: { connection: NotificationConnectionResponse }) {
  const steps = connectionSteps(connection);
  return (
    <ol className="ntf-steps">
      {steps.map((step) => (
        <li key={step.key} className={cx('ntf-step', step.key === 'reconfigure' && step.state === 'missing' && 'ntf-step-alert')}>
          <p className="ntf-step-head">
            <span className="ntf-step-title">{step.title}</span>
            <Pill tone={STEP_STATE[step.state].tone}>{STEP_STATE[step.state].label}</Pill>
          </p>
          <p className="ntf-step-text">{step.text}</p>
          {step.state !== 'done' && !(step.key === 'reconfigure' && step.state === 'unknown') && !(step.key === 'link' && step.state === 'unknown') && (
            <StepTodo step={step} connection={connection} />
          )}
          {step.key === 'link' && step.state === 'done' && (
            <p className="card-note">Se l&apos;indirizzo impostato è localhost, il link funziona solo da questo computer.</p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Date del collegamento e nota sull'arresto di emergenza. */
export function ConnectionFacts({ connection }: { connection: NotificationConnectionResponse }) {
  return (
    <>
      <DataList
        items={[
          { label: 'Attivo dal', value: connection.activeSince ? formatDateTime(connection.activeSince) : 'Non ancora attivato' },
          { label: 'Ultimo invio riuscito', value: connection.lastSentAt ? formatDateTime(connection.lastSentAt) : 'Nessuno finora' },
          { label: 'Ultima dichiarazione del worker', value: connection.declaredAt && formatDateTime(connection.declaredAt) },
        ]}
      />
      <p className="card-note">
        Errori e arresti avvenuti prima dell&apos;attivazione non si avvisano. Token e conversazione li conosce solo il worker: qui
        non compaiono.
      </p>
      {connection.emergencyStopActive && (
        <p className="gov-uncertain gov-uncertain-on" role="status">
          <strong>Arresto di emergenza attivo.</strong> Il Governor nega ogni nuova azione degli agenti, tranne le notifiche: gli avvisi
          dell&apos;arresto partono comunque, anche di notte.
        </p>
      )}
    </>
  );
}

// ——— Notifica di prova ———

/**
 * «Invia una notifica di prova», spento con il motivo quando non può funzionare. Sotto, l'esito dell'ultima prova
 * chiesta, in parole (la pagina si aggiorna da sola finché non ne ha uno).
 */
export function TestPanel({ connection, latestTest, now }: { connection: NotificationConnectionResponse; latestTest: NotificationResponse | null; now: Date }) {
  const availability = testAvailability(connection, latestTest);
  const state = latestTest ? noticeState(latestTest, now) : null;
  const waiting = latestTest !== null && (latestTest.status === 'pending' || latestTest.status === 'sending');
  return (
    <div className="ntf-test">
      <p className="card-note">
        Un messaggio fisso («notifica di prova») nella conversazione con il bot, con il link a Impostazioni. Parte anche nel
        silenzio notturno, passando dal Governor come gli altri.
      </p>
      {availability.allowed ? (
        <ActionForm action={sendTestNotification} label="Notifica di prova" className="inv-import-form">
          <SubmitButton pendingLabel="Accodamento…">Invia una notifica di prova</SubmitButton>
        </ActionForm>
      ) : (
        <div className="ntf-test-off">
          <Button variant="primary" disabled aria-describedby="ntf-test-reason">
            Invia una notifica di prova
          </Button>
          <p id="ntf-test-reason" className="card-note">
            {availability.reason}
          </p>
        </div>
      )}
      {latestTest && state && (
        <div className="ntf-test-last" role="status">
          <p className="ntf-step-head">
            <span className="ntf-step-title">Ultima prova, chiesta il {formatDateTime(latestTest.maturedAt)}</span>
            <Pill tone={state.tone}>{state.label}</Pill>
          </p>
          {waiting ? (
            <p className="card-note">Arriva entro un minuto: la pagina si aggiorna da sola finché la prova non ha un esito.</p>
          ) : latestTest.status === 'sent' ? (
            <p className="card-note">Telegram l&apos;ha accettata: controlla la conversazione con il bot.</p>
          ) : (
            state.detail && <p className="card-note">{state.detail}</p>
          )}
          {ledgerTarget(latestTest) && (
            <p className="card-note">
              <Link href={ledgerTarget(latestTest) as string}>Apri la riga nel registro delle azioni</Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// ——— Elenco degli avvisi ———

function NoticeStatusCell({ notice, now }: { notice: NotificationResponse; now: Date }) {
  const state = noticeState(notice, now);
  const code = notice.status === 'failed' ? (notice.lastErrorCode ?? notice.message?.errorCode ?? notice.message?.ruleCode ?? null) : notice.status === 'pending' ? notice.blockedCode : null;
  return (
    <span className="ui-cell-stack ntf-state">
      <Pill tone={state.tone}>{state.label}</Pill>
      {state.detail && <span className="ui-item-detail">{state.detail}</span>}
      {code && notice.status === 'pending' && notice.delivery !== 'permission_missing' && notice.delivery !== 'reconfigure' && (
        <span className="ui-item-detail">
          {notificationErrorText(code)} <code className="gov-code">{code}</code>
        </span>
      )}
    </span>
  );
}

function NoticeLinks({ notice }: { notice: NotificationResponse }) {
  const target = linkTarget(notice.linkPath);
  const ledger = ledgerTarget(notice);
  return (
    <span className="ui-cell-stack">
      {target && (
        <Link href={target.href} className="ui-row-link">
          {target.label}
        </Link>
      )}
      {ledger && (
        <>
          <Link href={ledger} className="ui-row-link">
            Riga nel registro delle azioni
          </Link>
          <span className="ui-item-detail">Lì si chiude a mano, come arrivato o no. L&apos;avviso non verrà reinviato.</span>
        </>
      )}
    </span>
  );
}

function NoticeKind({ notice }: { notice: NotificationResponse }) {
  return (
    <span className="ui-cell-stack">
      <span>{kindLabel(notice.kind)}</span>
      {notice.digest && (
        <ul className="ntf-digest" aria-label="Conteggi del riepilogo">
          {digestLines(notice.digest).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {notice.budget && (
        <ul className="ntf-digest" aria-label="Numeri della soglia di spesa">
          {budgetLines(notice.budget).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {notice.report && (
        <ul className="ntf-digest" aria-label="Rapporto pianificato">
          {reportLines(notice.report).map((line) => (
            <li key={line}>{line}</li>
          ))}
          {reportTarget(notice.report) && (
            <li>
              <Link href={reportTarget(notice.report) as string}>Apri il rapporto</Link>
            </li>
          )}
        </ul>
      )}
      {notice.group === null && <span className="ui-item-detail">Arriva sempre, anche di notte</span>}
    </span>
  );
}

export function NoticesTable({ rows, now, caption }: { rows: readonly NotificationResponse[]; now: Date; caption: string }) {
  const columns: ReadonlyArray<Column<NotificationResponse>> = [
    { header: 'Maturato', primary: true, cell: (notice) => formatDateTime(notice.maturedAt) },
    { header: 'Tipo', cell: (notice) => <NoticeKind notice={notice} /> },
    { header: 'Stato', cell: (notice) => <NoticeStatusCell notice={notice} now={now} /> },
    {
      header: 'Messaggio',
      cell: (notice) => {
        const grouping = groupingText(notice);
        return grouping === null ? (
          <span className="ui-item-detail">Non ancora in un messaggio</span>
        ) : (
          <span className="ui-cell-stack">
            <span>{grouping}</span>
            {notice.attempts > 0 && <span className="ui-item-detail">{countLabel(notice.attempts, 'tentativo non riuscito', 'tentativi non riusciti')}</span>}
          </span>
        );
      },
    },
    { header: 'Porta a', cell: (notice) => <NoticeLinks notice={notice} /> },
  ];
  return (
    <DataTable
      caption={caption}
      rows={rows}
      columns={columns}
      rowKey={(notice) => notice.id}
      rowClassName={(notice) => (notice.status === 'uncertain' ? 'gov-row-overdue' : notice.status === 'pending' && ['reconfigure', 'permission_missing', 'not_configured'].includes(notice.delivery) ? 'gov-row-uncertain' : undefined)}
    />
  );
}
