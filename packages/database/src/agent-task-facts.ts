import {
  AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION,
  AGENT_TASK_UPDATE_INPUT_LIMITS,
  type AgentTaskLinkKind,
  type AgentTaskUpdateFacts,
  agentTaskUpdateStoredOutputSchema,
  parseAgentTaskUpdateChecks,
} from '@iconweave/contracts';
import {
  type AgentTaskAgentKey,
  agentTaskDaysToDeadline,
  canonicalJson,
  type AgentTaskOrigin,
  type AgentTaskStatus,
  FINAL_AGENT_TASK_STATUSES,
  formatEurAmount,
  parseEurAmount,
  romeDate,
} from '@iconweave/core';
import { and, desc, eq, sql } from 'drizzle-orm';
import { readSubtaskFactsIn } from './agent-subtasks.js';
import { agentTaskLinkOf, readAgentTaskSpending } from './agent-tasks.js';
import { readAgentTaskMessagesBefore } from './agent-task-conversation.js';
import { agentReports, agentTasks, clients, initiatives, leads, opportunities } from './generated/schema.js';
import type { Database } from './index.js';
import { readAgentTaskRecipients } from './outbound-recipients.js';
import { cleanReportText } from './weekly-review-facts.js';

// Dati dell'aggiornamento dell'agente su un compito (`<agente>.task_update`, migrazione 0060): UNA transazione
// `repeatable read, read only`, forma chiusa `agentTaskUpdateFactsSchema` di contracts. Escono il compito (testi del
// proprietario ripuliti da `redactForModel` e dai nomi degli utenti, troncati), la spesa dei modelli del compito
// calcolata dal codice, le ultime note del proprietario con un riferimento «N1»…, gli ultimi aggiornamenti completati
// con i controlli superati «U1»… e del collegamento solo il tipo e il titolo ripulito: di un lead l'azienda, mai il
// contatto; di un cliente il nome solo se è un'azienda. Mai email, telefoni, partite IVA, IBAN né importi delle fatture.
// Dalla puntata 85 (versione 2) anche il permesso di proporre un'email e, solo se acceso, i destinatari ammessi del
// collegamento come «R1»… col solo ruolo in parole (la stessa regola di `GET /outbound-emails/recipients`).
// Dalla puntata 87 (versione 3) le note diventano i messaggi del proprietario «M1»…: solo quelli scritti PRIMA della
// richiesta dell'aggiornamento (l'agente risponde solo a ciò che può vedere; il database lo ricontrolla), al più 10, con
// la precedenza a quelli in attesa di risposta; per ciascuno l'aggiornamento a cui risponde («U…» se è tra quelli inviati),
// se aspetta una risposta e se l'ha già. Gli aggiornamenti precedenti portano anche le loro domande.
// Dalla puntata 88 (versione 4) i sotto-compiti: per un padre i figli «S1»… con la sintesi del loro ultimo aggiornamento
// affidabile (come dato), per un figlio il padre; propone sotto-compiti solo il CEO su un compito principale.
// Dalla puntata 91 (versione 5) il rapporto di ogni aggiornamento precedente (solo per i rimandi dell'interfaccia) e il segno
// dei messaggi con cui il proprietario ha risposto «non ancora» a una chiusura proposta.
// Dalla puntata 98 (stessa versione) i messaggi che rispondono a un aggiornamento con domande escono interi, i 3 più
// recenti, così nessuna risposta si taglia; se i dati superano `AGENT_TASK_UPDATE_FACTS_MAX_BYTES` si lasciano fuori prima gli
// aggiornamenti più vecchi, poi gli altri messaggi e i sotto-compiti, mai le risposte più recenti.

/** Compito sparito (o di un'altra azienda): nulla parte verso il modello. */
export class AgentTaskSubjectMissing extends Error {
  constructor() {
    super('Compito non trovato');
    this.name = 'AgentTaskSubjectMissing';
  }
}

/** Compito concluso, respinto o annullato dopo la richiesta. */
export class AgentTaskSubjectClosed extends Error {
  constructor() {
    super('Compito concluso');
    this.name = 'AgentTaskSubjectClosed';
  }
}

/** Compito affidato nel frattempo a un altro agente. */
export class AgentTaskSubjectAgentMismatch extends Error {
  constructor() {
    super('Compito di un altro agente');
    this.name = 'AgentTaskSubjectAgentMismatch';
  }
}

const L = AGENT_TASK_UPDATE_INPUT_LIMITS;

/**
 * Byte massimi dei dati (JSON canonico): con le istruzioni e lo schema della risposta la richiesta resta sotto
 * `AGENT_REPORT_MAX_INPUT_BYTES` (64 KiB). Un compito normale ne usa molti meno; si arriva qui solo con tutti i testi al
 * massimo della lunghezza.
 */
export const AGENT_TASK_UPDATE_FACTS_MAX_BYTES = 40_000;

const factsBytes = (facts: AgentTaskUpdateFacts): number => new TextEncoder().encode(canonicalJson(facts)).length;

/** Importo `numeric` del database ⇒ euro con quattro decimali. */
const euro4 = (text: string): string => formatEurAmount(parseEurAmount(text));

export async function readAgentTaskUpdateFacts(
  db: Database,
  input: {
    organizationId: string;
    now: Date;
    agentTaskId: string;
    agentKey: AgentTaskAgentKey;
    /** Richiesta dell'aggiornamento: escono solo i messaggi scritti prima (senza, quelli scritti prima di adesso). */
    requestedAt?: Date | null;
  },
): Promise<AgentTaskUpdateFacts> {
  const { organizationId, now, agentTaskId } = input;
  const before = input.requestedAt ?? now;
  return db.transaction(
    async (tx) => {
      const [task] = await tx
        .select()
        .from(agentTasks)
        .where(and(eq(agentTasks.organizationId, organizationId), eq(agentTasks.id, agentTaskId)))
        .limit(1);
      if (!task) throw new AgentTaskSubjectMissing();
      if (FINAL_AGENT_TASK_STATUSES.includes(task.status as AgentTaskStatus)) throw new AgentTaskSubjectClosed();
      if (task.agentKey !== input.agentKey) throw new AgentTaskSubjectAgentMismatch();

      const userRows = await tx.execute<{ full_name: string }>(sql`select full_name from users where organization_id = ${organizationId}`);
      const names = [...userRows].map((row) => row.full_name);

      const [spendingMap, messages, updateRows] = await Promise.all([
        readAgentTaskSpending(tx, organizationId, [agentTaskId]),
        readAgentTaskMessagesBefore(tx, { organizationId, taskId: agentTaskId, before, limit: L.notes }),
        tx
          .select({ id: agentReports.id, output: agentReports.output, outputChecks: agentReports.outputChecks, finishedAt: agentReports.finishedAt })
          .from(agentReports)
          .where(
            and(
              eq(agentReports.organizationId, organizationId),
              eq(agentReports.agentTaskId, agentTaskId),
              eq(agentReports.status, 'completed'),
            ),
          )
          .orderBy(desc(agentReports.finishedAt), desc(agentReports.id)),
      ]);

      const spending = spendingMap.get(agentTaskId) ?? { chargedEur: '0.0000', reservedEur: '0.0000' };
      const charged = parseEurAmount(spending.chargedEur);
      const reserved = parseEurAmount(spending.reservedEur);
      const max = task.maxCostEur === null ? null : parseEurAmount(task.maxCostEur);

      // Aggiornamenti completati con la risposta leggibile e i controlli superati: con errori gravi non si riprendono.
      const usable = updateRows.flatMap((row) => {
        const parsed = agentTaskUpdateStoredOutputSchema.safeParse(row.output);
        const checks = parseAgentTaskUpdateChecks(row.outputChecks);
        if (!parsed.success || !checks?.passed || row.finishedAt === null) return [];
        return [{ id: row.id, output: parsed.data, finishedAt: new Date(row.finishedAt) }];
      });
      // Messaggi che rispondono a un aggiornamento con domande: i più recenti escono interi.
      const withQuestions = new Set(
        updateRows.flatMap((row) => {
          const questions = (row.output as { questions?: unknown } | null)?.questions;
          return Array.isArray(questions) && questions.length > 0 ? [row.id] : [];
        }),
      );
      const answers = messages.rows.filter((note) => note.replyToReportId !== null && withQuestions.has(note.replyToReportId));
      const whole = new Set(answers.slice(0, L.answersNotes).map((note) => note.id));
      const messageText = new Map(
        messages.rows.map((note) => [note.id, cleanReportText(note.body, whole.has(note.id) ? L.answersNote : L.note, names).text ?? '']),
      );

      const link = agentTaskLinkOf(task);
      let linkTitle: string | null = null;
      if (link) linkTitle = await readLinkTitle(tx, organizationId, link.kind, link.id);
      const recipients = task.mayProposeEmail ? await readAgentTaskRecipients(tx, organizationId, task) : { fingerprint: null, items: [] };
      const subtasks = await readSubtaskFactsIn(tx, { organizationId, now, task, names });

      const build = (chosen: { updates: typeof usable; notes: typeof messages.rows; subtasks: typeof subtasks }): AgentTaskUpdateFacts => {
        const sentUpdates = chosen.updates;
        const updateRef = new Map(sentUpdates.map((update, index) => [update.id, `U${index + 1}`]));
        return {
          schemaVersion: AGENT_TASK_UPDATE_FACTS_SCHEMA_VERSION,
          today: romeDate(now),
          agentKey: task.agentKey as AgentTaskAgentKey,
          task: {
            version: task.version,
            origin: task.origin as AgentTaskOrigin,
            status: task.status as AgentTaskStatus,
            title: cleanReportText(task.title, L.title, names).text ?? '',
            description: cleanReportText(task.description, L.description, names).text ?? '',
            deadline: task.deadline,
            daysToDeadline: agentTaskDaysToDeadline(task.deadline, now),
            createdOn: romeDate(new Date(task.createdAt)),
            mayProposeEmail: task.mayProposeEmail,
          },
          spending: {
            maxCostEur: max === null ? null : formatEurAmount(max),
            chargedEur: euro4(spending.chargedEur),
            reservedEur: euro4(spending.reservedEur),
            reached: max !== null && charged + reserved >= max,
          },
          messages: {
            total: messages.total,
            waiting: messages.waiting,
            items: chosen.notes.map((note, index) => {
              const replyTo = note.replyToReportId === null ? null : (updateRef.get(note.replyToReportId) ?? null);
              return {
                ref: `M${index + 1}`,
                noteId: note.id,
                at: new Date(note.createdAt).toISOString(),
                text: messageText.get(note.id) ?? '',
                replyTo,
                repliesToOlderUpdate: note.replyToReportId !== null && replyTo === null,
                expectsAnswer: note.expectsAnswer,
                answered: note.answered,
                declinesClosure: note.declinesClosure,
              };
            }),
          },
          updates: {
            total: usable.length,
            items: sentUpdates.map((update, index) => ({
              ref: `U${index + 1}`,
              at: update.finishedAt.toISOString(),
              summary: cleanReportText(update.output.summary, L.updateText, names).text ?? '',
              nextStep: cleanReportText(update.output.nextStep, L.updateText, names).text ?? '',
              suggestedStatus: update.output.suggestedStatus,
              questions: update.output.questions
                .slice(0, L.updateQuestions)
                .map((question) => cleanReportText(question, L.updateQuestion, names).text ?? ''),
              reportId: update.id,
            })),
          },
          link: link ? { kind: link.kind, title: linkTitle === null ? null : cleanReportText(linkTitle, L.linkTitle, names).text } : null,
          emailRecipients: { fingerprint: recipients.fingerprint, items: recipients.items.map((item) => ({ ref: item.ref, role: item.role })) },
          subtasks: chosen.subtasks,
        };
      };

      // Sotto il tetto di byte: si toglie dalla coda, quindi i riferimenti restano in fila e i totali dicono quanti sono.
      const chosen = { updates: usable.slice(0, L.updates), notes: [...messages.rows], subtasks };
      const keep = answers[0]?.id ?? null;
      const dropNote = (droppable: (note: (typeof chosen.notes)[number]) => boolean): boolean => {
        const index = chosen.notes.findLastIndex((note) => note.id !== keep && droppable(note));
        if (index < 0) return false;
        chosen.notes.splice(index, 1);
        return true;
      };
      let facts = build(chosen);
      while (factsBytes(facts) > AGENT_TASK_UPDATE_FACTS_MAX_BYTES) {
        const children = chosen.subtasks.children;
        if (chosen.updates.length > 1) chosen.updates = chosen.updates.slice(0, -1);
        else if (dropNote((note) => !(note.expectsAnswer && !note.answered))) void 0;
        else if (children.items.length > 0) chosen.subtasks = { ...chosen.subtasks, children: { ...children, items: children.items.slice(0, -1) } };
        else if (!dropNote(() => true)) break;
        facts = build(chosen);
      }
      return facts;
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

type Reader = Pick<Parameters<Parameters<Database['transaction']>[0]>[0], 'select'>;

/** Titolo che può uscire verso il modello: di un lead l'azienda (mai il contatto), di un cliente il nome solo se azienda. */
async function readLinkTitle(tx: Reader, organizationId: string, kind: AgentTaskLinkKind, id: string): Promise<string | null> {
  switch (kind) {
    case 'initiative': {
      const [row] = await tx
        .select({ title: initiatives.title })
        .from(initiatives)
        .where(and(eq(initiatives.organizationId, organizationId), eq(initiatives.id, id)))
        .limit(1);
      return row?.title ?? null;
    }
    case 'opportunity': {
      const [row] = await tx
        .select({ title: opportunities.title })
        .from(opportunities)
        .where(and(eq(opportunities.organizationId, organizationId), eq(opportunities.id, id)))
        .limit(1);
      return row?.title ?? null;
    }
    case 'lead': {
      const [row] = await tx
        .select({ company: leads.companyName })
        .from(leads)
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, id)))
        .limit(1);
      return row?.company ?? null;
    }
    case 'client': {
      const [row] = await tx
        .select({ name: clients.name, kind: clients.kind })
        .from(clients)
        .where(and(eq(clients.organizationId, organizationId), eq(clients.id, id)))
        .limit(1);
      return row?.kind === 'company' ? row.name : null;
    }
  }
}
