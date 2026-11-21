import { type CfoCommentaryFacts, cfoCommentaryFactsFromDashboard, cfoCommentaryFactsSchema } from '@iconweave/contracts';
import { romeDate } from '@iconweave/core';
import { readCommissionSummary } from './commission-summary.js';
import { composeFinanceDashboard, financeFactsRange } from './finance-composition.js';
import { FINANCE_READ_TRANSACTION, readFinanceFacts } from './finance-dashboard.js';
import type { Database } from './index.js';

// Dati in ingresso del commento del CFO ai numeri del cruscotto (`cfo.commentary`): il cruscotto dell'amministrazione
// di UN anno, ricavato con le stesse letture e la stessa composizione pura dell'API (`readFinanceFacts`,
// `readCommissionSummary`, `composeFinanceDashboard`) in UNA transazione `repeatable read, read only`, quindi gli stessi
// numeri di `GET /finance/dashboard?year=` per costruzione. Dal cruscotto si tengono solo importi, conteggi, date e
// codici (`cfoCommentaryFactsFromDashboard`): mai nomi di clienti, fornitori o agenti, identificativi, rimandi o testi;
// la forma chiusa `cfoCommentaryFactsSchema` (`.strict()` a ogni livello) lo ricontrolla prima di uscire.

type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface CfoCommentaryFactsInput {
  organizationId: string;
  /** Istante di riferimento (orologio iniettabile): il giorno di Roma che lo contiene è «oggi» del cruscotto. */
  now: Date;
  /** Anno del cruscotto commentato (2000–2099). */
  year: number;
}

/** Legge i dati in una transazione di sola lettura (`FINANCE_READ_TRANSACTION`, la stessa del cruscotto). */
export async function readCfoCommentaryFacts(db: Database, input: CfoCommentaryFactsInput): Promise<CfoCommentaryFacts> {
  return db.transaction((tx) => readCfoCommentaryFactsIn(tx, input), FINANCE_READ_TRANSACTION);
}

/** Come `readCfoCommentaryFacts`, dentro una transazione già aperta dal chiamante. */
export async function readCfoCommentaryFactsIn(tx: Transaction, input: CfoCommentaryFactsInput): Promise<CfoCommentaryFacts> {
  const today = romeDate(input.now);
  const facts = await readFinanceFacts(tx, input.organizationId, financeFactsRange(input.year, today));
  const commissions = await readCommissionSummary(tx, input.organizationId);
  const dashboard = composeFinanceDashboard(facts, { year: input.year, today, generatedAt: input.now.toISOString() }, commissions);
  return cfoCommentaryFactsSchema.parse(cfoCommentaryFactsFromDashboard(dashboard));
}
