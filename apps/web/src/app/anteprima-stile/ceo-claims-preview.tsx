// Riscontro dell'audit con dati dimostrativi (anteprima dello stile, solo in sviluppo; puntata 79): l'elenco e le sezioni
// della scheda in tutti i casi. Nessuna chiamata all'API né a un modello.
import { ClaimReviewsTable, ClaimReviewView } from '../../components/ceo-claims';
import { Card, Notice } from '../../components/ui';
import { claimCountsText } from '../../lib/ceo-claims-labels';
import {
  DEMO_CLAIM_BRIEFING_OK,
  DEMO_CLAIM_BRIEFING_TAMPERED,
  DEMO_CLAIM_CLOSED,
  DEMO_CLAIM_COUNTS,
  DEMO_CLAIM_EVENING_BAD,
  DEMO_CLAIM_EVENING_OK,
  DEMO_CLAIM_ITEMS,
  DEMO_CLAIM_UNREADABLE,
} from './ceo-claims-preview-data';

const CASES = [
  ['sera, tutto combacia', DEMO_CLAIM_EVENING_OK],
  ['sera, discordanze', DEMO_CLAIM_EVENING_BAD],
  ['briefing, dati cambiati', DEMO_CLAIM_BRIEFING_TAMPERED],
  ['non verificabile', DEMO_CLAIM_UNREADABLE],
  ['discordanza chiusa', DEMO_CLAIM_CLOSED],
  ['briefing, nessuna discordanza', DEMO_CLAIM_BRIEFING_OK],
  ['lettura non riuscita', null],
] as const;

export function ClaimReviewsPreview() {
  return (
    <>
      <Card title="Riscontri del CEO (demo)" className="span-12" id="demo-riscontri">
        <Notice tone="info">{claimCountsText(DEMO_CLAIM_COUNTS, 30)}</Notice>
        <ClaimReviewsTable items={DEMO_CLAIM_ITEMS} />
      </Card>
      {CASES.map(([name, review]) => (
        <Card key={name} title={`Riscontro dell’audit: ${name} (demo)`} className="span-12">
          <ClaimReviewView review={review} />
        </Card>
      ))}
    </>
  );
}
