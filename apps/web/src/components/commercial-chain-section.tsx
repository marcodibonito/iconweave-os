// Sezione «Catena commerciale» nella scheda di una trattativa (puntata 82). Con una catena in corso: il suo avanzamento,
// aggiornato dal vivo, e «Annulla la catena». Altrimenti, a trattativa aperta, l'anteprima dell'API (passi, modelli,
// regioni, costo massimo, ostacoli e avvisi) con «Prepara l'offerta per il consenso», e sotto l'ultima catena finita con
// il motivo o il rimando a «Prepara l'invio». Una lettura non riuscita dice soltanto che non si legge: il resto della
// scheda resta in piedi. La catena non invia nulla al cliente e non cambia la fase della trattativa.
import type { CommercialChainListItem, CommercialChainPreviewResponse, CommercialChainResponse, ListResponse } from '@iconweave/contracts';
import Link from 'next/link';
import { cancelCommercialChain, startCommercialChain } from '../app/crm/trattative/commercial-chain-actions';
import { apiGet } from '../lib/api-data';
import { CHAINS_HREF, CHAIN_STATUS, cancelConfirmText, chainOutcome } from '../lib/commercial-chain-labels';
import { formatDateTime } from '../lib/format';
import { ChainPreviewView, ChainProgressView } from './commercial-chain';
import { CancelChainForm } from './commercial-chain-forms';
import { LiveTopics } from './live-updates';
import { Notice, Pill } from './ui';

/** Quante catene passate si mostrano nella scheda. */
export const CHAIN_HISTORY = 5;

const READ_FAILED = 'Non riesco a leggere ora la catena commerciale: il resto della trattativa è qui sotto. Riprova più tardi.';

export async function CommercialChainSection({ opportunityId, open, outcome }: { opportunityId: string; open: boolean; outcome?: string | string[] }) {
  try {
    return await Section({ opportunityId, open, outcome });
  } catch (error) {
    // Il reindirizzamento a /login (sessione scaduta) e i segnali di Next.js passano; il resto non rompe la scheda.
    if (error instanceof Error && 'digest' in error) throw error;
    return <Notice tone="error">{READ_FAILED}</Notice>;
  }
}

async function Section({ opportunityId, open, outcome }: { opportunityId: string; open: boolean; outcome?: string | string[] }) {
  const opportunity = encodeURIComponent(opportunityId);
  const list = await apiGet<ListResponse<CommercialChainListItem>>(`/commercial-chains?opportunityId=${opportunity}&limit=${CHAIN_HISTORY}`);
  const notice = chainOutcome(outcome);
  if (list.kind !== 'ok') {
    return (
      <div className="report-text">
        <LiveTopics topics={['reports']} />
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        <Notice tone="error">{READ_FAILED}</Notice>
      </div>
    );
  }
  const items = list.data.items;
  const running = items.find((item) => item.status === 'running') ?? null;
  const latest = running ?? items[0] ?? null;
  const [detail, preview] = await Promise.all([
    latest ? apiGet<CommercialChainResponse>(`/commercial-chains/${encodeURIComponent(latest.id)}`) : Promise.resolve(null),
    open && running === null ? apiGet<CommercialChainPreviewResponse>(`/commercial-chains/preview?opportunityId=${opportunity}`) : Promise.resolve(null),
  ]);
  const cancel = running ? cancelCommercialChain.bind(null, opportunityId, running.id) : null;
  const older = items.filter((item) => item.id !== latest?.id);

  return (
    <div className="report-text">
      <LiveTopics topics={['reports']} />
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
      <p className="card-note">
        La catena chiede uno dopo l’altro qualificazione del lead (se serve), bozza del CMO, stima del CTO, parere del CFO e valutazione del CEO, e scrive la
        versione dell’offerta in bozza dal listino. Ogni passo è un rapporto come quelli che chiedi a mano qui sotto, con gli stessi controlli e il tetto di spesa.
      </p>

      {running === null && (
        <>
          <h3 className="report-subtitle">Prepara l’offerta per il consenso</h3>
          {!open ? (
            <p className="card-note">La trattativa è chiusa: la catena non parte più.</p>
          ) : preview?.kind === 'ok' ? (
            <ChainPreviewView preview={preview.data} opportunityId={opportunityId} action={startCommercialChain.bind(null, opportunityId)} />
          ) : (
            <Notice tone="error">Non riesco a calcolare ora che cosa partirebbe: riprova più tardi.</Notice>
          )}
        </>
      )}

      {latest && (
        <>
          <h3 className="report-subtitle">{running ? 'Catena in corso' : 'Ultima catena'}</h3>
          <ChainProgressView
            chain={detail?.kind === 'ok' ? detail.data : latest}
            events={detail?.kind === 'ok' ? detail.data.events : undefined}
            cancel={cancel ? <CancelChainForm action={cancel} confirmText={cancelConfirmText(running ?? latest)} /> : undefined}
          />
        </>
      )}

      {older.length > 0 && (
        <>
          <h3 className="report-subtitle">Catene precedenti</h3>
          <ul className="report-suggestions">
            {older.map((item) => (
              <li key={item.id}>
                {formatDateTime(item.startedAt)} · <Pill tone={CHAIN_STATUS[item.status].tone}>{CHAIN_STATUS[item.status].label}</Pill>
                {item.proposalVersion !== null && <span className="ui-item-detail"> · versione {item.proposalVersion}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {items.length > 0 && (
        <p className="card-note">
          <Link href={`${CHAINS_HREF}?trattativa=${opportunity}`} className="ui-row-link">
            Tutte le catene di questa trattativa
          </Link>
        </p>
      )}
    </div>
  );
}
