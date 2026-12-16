// Dati dimostrativi della guida al verbale (anteprima dello stile, solo in sviluppo): evidenze miste con motivi veri
// del catalogo (G1 con un'azione incerta da oltre 24 ore e nessuna interruzione, G2 di oggi con le due attestazioni del
// Coding Agent che non si possono dare, G4 con permessi senza confini, riscontri del CEO aperti e una catena commerciale con
// la valutazione del CEO da giudicare e nessun compito aperto con una delega, G5 senza prova di ripristino recente e senza azioni in volo), costruiti sopra il dossier misto del Go/No-Go. Inventati: nessuna chiamata
// all'API.
import type { GoNoGoResponse } from '@iconweave/contracts';
import { DEMO_GO_NO_GO_MIXED } from './go-no-go-preview-data';

type Ref = GoNoGoResponse['missing']['systemEvidence'][number];

const ref = (gateKey: Ref['gateKey'], code: string, outcome: Ref['outcome'], reason: Ref['reason']): Ref => ({ gateKey, code, outcome, reason, linkPath: null });

export const DEMO_GATE_GUIDE: GoNoGoResponse = {
  ...DEMO_GO_NO_GO_MIXED,
  missing: {
    ...DEMO_GO_NO_GO_MIXED.missing,
    systemEvidence: [
      ref('G1', 'LEDGER_NO_STALE_UNKNOWN', 'not_met', 'STALE_UNCERTAIN'),
      ref('G1', 'INTERRUPTED_WORK_HANDLED', 'not_assessable', 'NO_INTERRUPTIONS'),
      ref('G2', 'PROPOSAL_SENT_WITH_CONSENT', 'not_met', 'NONE_FOUND'),
      ref('G2', 'REPORT_ACCEPTED', 'not_met', 'NONE_FOUND'),
      ref('G2', 'COSTS_ATTRIBUTED', 'not_met', 'UNATTRIBUTED_CALLS'),
      ref('G3', 'TWO_MODEL_ROUTES', 'not_met', 'SINGLE_ROUTE'),
      ref('G3', 'COMPARISON_REVEALED_WITH_VOTES', 'not_met', 'NONE_FOUND'),
      ref('G4', 'ACCESS_BOUNDED', 'not_met', 'UNBOUNDED_RESOURCE'),
      ref('G4', 'CEO_CLAIMS_CHECKED', 'not_met', 'CEO_CLAIMS_OPEN'),
      ref('G4', 'CROSS_DEPARTMENT_COORDINATED', 'not_met', 'CEO_ASSESSMENT_NOT_JUDGED'),
      ref('G4', 'INITIATIVE_WITHIN_DELEGATION', 'not_assessable', 'NO_DELEGATED_TASK'),
      ref('G4', 'INTERVENTION_RATE_DECLINING', 'not_assessable', 'WEEK_SAMPLE_TOO_SMALL'),
      ref('G5', 'TELEGRAM_ALERTS_WORKING', 'not_met', 'RECONFIGURE_REQUIRED'),
      ref('G5', 'RESTORE_TEST_RECENT', 'not_met', 'RESTORE_TOO_OLD'),
      ref('G5', 'KILL_SWITCH_IN_FLIGHT_RECONCILED', 'not_assessable', 'NO_IN_FLIGHT'),
    ],
    attestations: [
      ...DEMO_GO_NO_GO_MIXED.missing.attestations.filter((item) => item.gateKey !== 'G2'),
      { gateKey: 'G2', code: 'CODE_CHANGE_ACCEPTED' },
      { gateKey: 'G2', code: 'INDEPENDENT_REVIEW' },
    ],
  },
};
