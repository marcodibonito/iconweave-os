# Puntata 111 — Il battito guarda anche la riserva

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il battito dei compiti decide se una chiamata ci sta nei tetti di spesa con la stessa domanda che si
farebbe la porta dei modelli: prima il modello principale, poi la riserva. Un compito non si ferma più (e non manda
l'avviso) quando il principale non ci sta ma la riserva sì.

## Prompt ottimizzati

### Prompt 1 — Riserva nel battito

Origine: punto aperto della puntata 94 («il battito guarda solo il modello principale, quindi può fermarsi (e avvisare)
anche se la riserva ci starebbe»), scelto dal proprietario il 24/12/2026 dopo la lettura del database vero (oggi nessun
agente ha una riserva assegnata: la correzione non cambia nulla finché non se ne assegna una). Baseline sezioni 6 e 26,
regole 1, 3, 6 e 9.

```text
Il battito dei compiti (`packages/database/src/agent-task-heartbeat.ts`) controlla la spesa di un aggiornamento con
`agentReportMaxCost`, che calcola il costo massimo sulla sola voce PRINCIPALE assegnata all'agente, e poi `decideBudget`.
La porta dei modelli invece prova la principale e poi la riserva. Così il battito può saltare un compito con un motivo di
spesa (`CALL_BUDGET_EXCEEDED`, `COST_NOT_COMPUTABLE`, `AGENT_BUDGET_TOO_LOW`, `BUDGET_EXHAUSTED`…) e mandare l'avviso del
battito fermo anche quando la riserva starebbe nei tetti. I rapporti pianificati hanno già la regola giusta,
`checkReportSpending` (puntata 95).

Correggi con codice deterministico:
- il battito usa la stessa regola dei turni pianificati: le voci nell'ordine della porta (`decideModelCall`, principale e
  poi riserva), costo massimo del compito `<agente>.task_update`, `decideBudget` con i tetti generali e quello dell'agente;
  basta una voce che ci sta; nessuna ci sta ⇒ il motivo della prima, tradotto da `budgetSkipCode` come oggi; una sola
  regola condivisa, non una copia;
- il tetto di un compito aperto da una delega (`delegatedTaskCallFits`, puntate 80 e 86) si controlla sulla voce che ci
  sta; nella porta dei modelli verifica che la riserva rispetti lo stesso tetto prima di partire;
- nessuna voce ammessa (modello mancante, regione, agente non attivo) ⇒ i motivi di oggi (`MODEL_NOT_ASSIGNED`,
  `AGENT_MISSING`); tetto dell'agente a zero ⇒ sempre `AGENT_BUDGET_REACHED`;
- il controllo sotto il lock al momento della richiesta (`heartbeatMayRequest`) segue la stessa regola; la stima del mese
  del battito, se usa il costo della principale, lo dice o si allinea (scegli e motiva);
- nessuna prenotazione dal battito, nessuna chiamata vera, nessuna migrazione se non serve.

Prove deterministiche su PostgreSQL: principale oltre il tetto per chiamata e riserva dentro ⇒ il compito non salta e
nasce l'aggiornamento; entrambe oltre ⇒ salto col motivo della principale; senza riserva tutto come prima; compito con
delega e riserva oltre il suo tetto ⇒ `TASK_BUDGET_REACHED`; tetto dell'agente a zero ⇒ `AGENT_BUDGET_REACHED`. Interfaccia
solo se un testo dice ancora «modello principale» dove non è più vero.
```

## Scaletta

- 0:00 — Il punto lasciato aperto nella 94: il battito guardava solo il modello principale.
- 1:15 — Che cosa fa la porta dei modelli: principale, poi riserva.
- 2:30 — Il caso che non tornava: principale troppo cara, riserva che ci starebbe, compito fermo e avviso inutile.
- 3:45 — Una regola sola, pura, per battito e rapporti pianificati.
- 5:15 — I compiti delegati: il tetto del compito vale per la voce che ci sta, e la porta lo controllava già.
- 6:45 — Ciò che resta come prima: modello mancante, agente fermo, rifiuti di regione.
- 8:00 — La stima del mese e i testi dei motivi.
- 9:00 — Sul vero oggi non cambia nulla: nessun agente ha una riserva. Punti aperti.

## Testo completo

Nella puntata 94 il battito dei compiti ha imparato a fermarsi quando la spesa non regge, e a dire perché. Avevamo lasciato
un punto aperto: per decidere guardava solo il modello principale dell'agente.

La porta dei modelli, quella che fa davvero la chiamata, non funziona così. Prova il principale e, se non può, passa alla
riserva. Quindi poteva succedere questo: il principale costa troppo per il tetto di una chiamata, la riserva ci starebbe,
ma il battito si fermava lo stesso e dopo un'ora mandava l'avviso «battito fermo». Un avviso che chiede di fare qualcosa
che non serve.

I rapporti pianificati avevano già la regola giusta, dalla puntata 95. Invece di copiarla, l'abbiamo tirata fuori come
regola pura, una sola, usata da tutti e due. Prende le voci nell'ordine della porta, calcola per ciascuna il costo massimo,
guarda i tetti generali e quello dell'agente. Basta una voce che ci sta. Se nessuna ci sta, il motivo è quello della prima,
cioè quello che il proprietario deve sistemare per primo.

Poi i compiti aperti da una delega, che hanno un tetto proprio. Il tetto si controlla sulla voce che ci starebbe davvero.
E abbiamo verificato la porta: controllava già il tetto del compito a ogni tentativo, riserva compresa, anche con un
trigger nel database. Lì non serviva cambiare nulla, solo una prova in più: principale fuori dal tetto del compito, la porta
la nega senza chiamarla e parte la sola riserva.

Ciò che non è spesa resta com'era: modello non assegnato, agente non attivo, tetto dell'agente a zero. Anche i rifiuti di
regione restano guardati sul solo principale; è una scelta da confermare.

La stima del mese del battito ora usa il costo della voce che il battito userebbe adesso. E i testi dei motivi non dicono
più «scegli un modello principale meno caro», ma parlano di principale e riserva.

Un'avvertenza onesta: oggi nessun agente ha una riserva assegnata, quindi sul vero non cambia nulla finché non se ne
assegna una. Restano due punti aperti: una riserva con la strada non configurata nel worker, e un aggiornamento che prova
principale e riserva e le paga entrambe.
