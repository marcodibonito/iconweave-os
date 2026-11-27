// Azioni logiche con dati dimostrativi (anteprima dello stile, solo in sviluppo): elenco con le incerte in cima (una da
// oltre 24 ore in rosso), una negata senza riga nel registro, una lettura e un'operazione non più nel registro; la
// scheda di un'azione incerta con «Verifica presso il fornitore» e quella di una negata con il motivo. Nessuna chiamata
// all'API.
import { ActionDetailView, ActionsTable } from '../../components/actions';
import { ActionForm, FormActions, SubmitButton } from '../../components/form';
import { Card } from '../../components/ui';
import { previewActionVerification } from './actions';
import { DEMO_ACTION_DENIED, DEMO_ACTION_UNCERTAIN, DEMO_ACTIONS } from './actions-preview-data';

export function ActionsPreview() {
  return (
    <>
      <Card title="Azioni: elenco (demo)" className="span-12">
        <ActionsTable items={DEMO_ACTIONS} caption="Azioni dimostrative: prima le incerte, poi dalla più recente" />
      </Card>
      <div className="span-12">
        <h2 className="ui-step-title">Scheda di un’azione incerta (demo)</h2>
        <ActionDetailView
          action={DEMO_ACTION_UNCERTAIN}
          verification={
            <ActionForm
              action={previewActionVerification}
              spec="actionReconcile"
              confirm={{ title: 'Chiedere la verifica (demo)?', message: 'Esempio: nulla viene accodato.', confirmLabel: 'Chiedi la verifica' }}
              label="Verifica presso il fornitore (demo)"
            >
              <FormActions>
                <SubmitButton pendingLabel="Attendi…" variant="secondary">
                  Verifica presso il fornitore
                </SubmitButton>
              </FormActions>
            </ActionForm>
          }
        />
      </div>
      <div className="span-12">
        <h2 className="ui-step-title">Scheda di un’azione negata (demo)</h2>
        <ActionDetailView action={DEMO_ACTION_DENIED} verification={null} />
      </div>
    </>
  );
}
