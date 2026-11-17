// Dati dimostrativi della scheda «Modelli» nell'anteprima dello stile (solo in sviluppo). Gli identificativi sono UUID
// fissi e dichiaratamente finti (prefisso 00000000-0000-4000-8000-…): passano lo schema dei contratti usato dal modulo,
// così la demo arriva al pannello delle violazioni come la pagina vera. Provato in models-preview-data.test.ts.
import type { ModelViolationResponse } from '@iconweave/contracts';

export const DEMO_OPUS_ID = '00000000-0000-4000-8000-00000000d001';
export const DEMO_FABLE_ID = '00000000-0000-4000-8000-00000000d002';
export const DEMO_ASSIGNMENT_ID = '00000000-0000-4000-8000-00000000d003';
export const DEMO_OVERRIDE_ID = '00000000-0000-4000-8000-00000000d004';
export const DEMO_EXPIRED_OVERRIDE_ID = '00000000-0000-4000-8000-00000000d005';

/** Le due violazioni con cui risponde l'azione dimostrativa (come un 409 `MODEL_DATA_CLASS_VIOLATION`). */
export const DEMO_VIOLATIONS: ModelViolationResponse[] = [
  {
    taskKey: 'cmo.drafting',
    taskLabel: 'Bozze di offerte ed email (demo)',
    dataClass: 'personal',
    entryId: DEMO_OPUS_ID,
    entryKey: 'opus-api',
    entryLabel: 'Opus 5.5, API diretta (demo)',
    region: 'us',
    role: 'primary',
  },
  {
    taskKey: 'cmo.mail_triage',
    taskLabel: 'Smistamento della posta in arrivo (demo)',
    dataClass: 'personal',
    entryId: DEMO_OPUS_ID,
    entryKey: 'opus-api',
    entryLabel: 'Opus 5.5, API diretta (demo)',
    region: 'us',
    role: 'primary',
  },
];
