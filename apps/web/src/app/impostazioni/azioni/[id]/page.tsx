import { type ActionDetailResponse, LOGICAL_ACTION_ID_PATTERN } from '@iconweave/contracts';
import { notFound } from 'next/navigation';
import { ACTIONS_BASE, ActionDetailView, ActionStatePill, actionHref } from '../../../../components/actions';
import { AutoRefresh } from '../../../../components/auto-refresh';
import { ActionForm, FormActions, SubmitButton } from '../../../../components/form';
import { Notice } from '../../../../components/ui';
import { ACTION_OUTCOMES, readActionOutcome, shouldAutoRefreshAction } from '../../../../lib/action-labels';
import { apiGet } from '../../../../lib/api-data';
import { formatDateTime } from '../../../../lib/format';
import type { SearchParams } from '../../../../lib/list-params';
import { requireOwner } from '../../../../lib/session';
import { ServiceUnavailable } from '../../../service-unavailable';
import { SettingsFrame } from '../../settings-frame';
import { requestActionVerification } from '../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Azione · Iconweave OS' };

const BACK = { href: ACTIONS_BASE, label: 'Azioni' };

/** Conferma prima di chiedere la verifica: che cosa fa e che cosa non fa. */
const VERIFY_CONFIRM = {
  title: 'Chiedere la verifica presso il fornitore?',
  message: 'Il worker legge presso il servizio esterno se l’effetto c’è, tramite il Tool Gateway. Non riesegue l’azione e non crea una chiave nuova. Se la verifica non conclude, l’azione resta incerta e la chiudi a mano dalla riga del registro.',
  confirmLabel: 'Chiedi la verifica',
};

export default async function ActionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SearchParams> }) {
  const { id: raw } = await params;
  let id: string;
  try {
    id = decodeURIComponent(raw);
  } catch {
    notFound();
  }
  if (!LOGICAL_ACTION_ID_PATTERN.test(id)) notFound();
  const href = actionHref(id);
  const owner = await requireOwner();
  if (!owner) return <ServiceUnavailable retryHref={href} />;
  const result = await apiGet<ActionDetailResponse>(`/actions/${encodeURIComponent(id)}`);
  if (result.kind === 'not-found') notFound();
  if (result.kind === 'unreachable') return <ServiceUnavailable retryHref={href} />;
  if (result.kind === 'error') {
    return (
      <SettingsFrame tab="azioni" title="Azione" back={BACK}>
        <Notice tone="error">{result.message}</Notice>
      </SettingsFrame>
    );
  }
  const action = result.data;
  const outcome = readActionOutcome((await searchParams).esito);

  return (
    <SettingsFrame
      tab="azioni"
      title="Azione"
      back={BACK}
      meta={
        <>
          <ActionStatePill state={action.state} />
          {action.agentKey && <span>Agente {action.agentKey}</span>}
          <span>{formatDateTime(action.startedAt)}</span>
        </>
      }
    >
      <AutoRefresh active={shouldAutoRefreshAction(action.state, action.reconciliation?.verificationPending ?? false)} />
      {outcome && <Notice tone={ACTION_OUTCOMES[outcome].tone}>{ACTION_OUTCOMES[outcome].text}</Notice>}
      <ActionDetailView
        action={action}
        verification={
          <ActionForm action={requestActionVerification.bind(null, action.logicalActionId)} spec="actionReconcile" confirm={VERIFY_CONFIRM} label="Verifica presso il fornitore">
            <FormActions>
              <SubmitButton pendingLabel="Attendi…" variant="secondary">
                Verifica presso il fornitore
              </SubmitButton>
            </FormActions>
          </ActionForm>
        }
      />
    </SettingsFrame>
  );
}
