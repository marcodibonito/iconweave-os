# Puntata 49 — Le iniziative e i loro tetti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata Iconweave OS tiene il registro delle iniziative: ipotesi strategiche o di ricerca, distinte da
lead e commesse. Ognuna ha un obiettivo misurabile, evidenze, rischi, alternative, un costo massimo, una scadenza e una
regola di arresto. Il codice applica i due tetti della regola 6, entrambi proposti: al massimo tre nuove iniziative
autonome al giorno e al massimo due iniziative di ricerca contemporanee. Nessun agente crea, autorizza o chiude
un'iniziativa: oggi il CEO è al grado A e osserva soltanto.

## Prompt ottimizzati

### Prompt 1 — Registro delle iniziative con i tetti

Origine: richiesta del proprietario del 22/11/2026 («Ok, continuiamo», scelto «Iniziative con i tetti»).
Riferimenti:
- baseline, sezione 16 «Workflow task e iniziative»: ciclo di vita e contenuto dell'iniziativa;
- baseline, sezione 19 «UC 03 Iniziative del CEO e Ricerca»: almeno tre alternative, revisore distinto, consuntivo
  con decisione;
- baseline, sezione 6 «Vincoli iniziali proposti»: tre iniziative autonome al giorno, due di ricerca contemporanee;
- regola 6 di CLAUDE.md e D11 di `docs/DECISIONI.md`: numeri proposti, applicati comunque come tetti;
- regola 9: il CEO è al grado A; creare iniziative in bozza è il grado C.

Valgono le regole 1, 6, 9, 10, 11 e 12. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il
modello Opus 5.5.

```text
Aggiungi il registro delle iniziative con i due tetti della regola 6. Nessun modello, nessuna chiamata vera.

1. Un'iniziativa è un'ipotesi strategica o di ricerca, distinta da lead e trattative (si possono collegare, mai
   generare in automatico). Contiene:
   - origine (proprietario, CEO, R&D) e tipo (strategica o ricerca);
   - obiettivo misurabile e responsabile;
   - evidenze con fonte e grado di certezza (fatto, inferenza, ipotesi);
   - rischi e alternative;
   - costo massimo in euro e scadenza;
   - criterio di conclusione e regola di arresto;
   - consuntivo ed esito.
2. Ciclo di vita della baseline: DRAFT → PROPOSED → EVALUATING → AUTHORIZED → IN_PROGRESS → UNDER_REVIEW → COMPLETED,
   più REJECTED, BLOCKED e CANCELLED con motivo. Una revisione negativa riporta a IN_PROGRESS.
   - Le transizioni le impone il database.
   - Per autorizzare servono almeno tre alternative, il costo massimo, la scadenza e la regola di arresto.
   - A chiudere è un revisore distinto dal responsabile.
   - Chiudere chiede il consuntivo: esito, costo effettivo dichiarato e decisione, anche quella di fermarsi.
   - Storia delle transizioni in sola aggiunta; contenuto modificabile solo prima dell'autorizzazione.
3. Tetti nella policy a versioni, valori proposti 3 e 2:
   - nuove iniziative autonome al giorno, nel fuso di Roma: contano solo quelle con origine diversa dal proprietario;
   - iniziative di ricerca contemporanee: autorizzate e non ancora concluse.
   Il controllo avviene sotto un lock per azienda, anche nel database. Oltre il tetto la richiesta è rifiutata con un
   codice chiaro, mai messa in coda né approvata da sola. Alzare un tetto è un allentamento: solo il proprietario, con
   motivo. Abbassarlo è una restrizione. Oggi nessun agente crea iniziative: il CEO è al grado A.
4. Interfaccia:
   - pagina delle iniziative con filtri e conteggi rispetto ai tetti;
   - scheda con il contenuto, la storia e i comandi ammessi dallo stato, ciascuno con conferma;
   - moduli di inserimento e modifica;
   - i due tetti in Impostazioni, detti «proposti».

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Lead, commessa, iniziativa: tre cose diverse.
- **1:00–3:00** · Che cosa contiene un'iniziativa: obiettivo, evidenze, alternative, costo, regola di arresto.
- **3:00–5:00** · Il ciclo di vita, dalla bozza al consuntivo, con un revisore distinto.
- **5:00–7:00** · I due tetti: tre al giorno, due di ricerca insieme. Rifiuto, mai coda.
- **7:00–9:30** · Nel browser: creare, autorizzare, chiudere con il consuntivo, sbattere contro il tetto.
- **9:30–10:00** · Un'iniziativa può anche concludersi con la decisione di fermarsi.

## Testo completo

Un lead è una richiesta commerciale. Una commessa è lavoro per un cliente. Un'iniziativa è un'altra cosa: un'ipotesi
strategica o di ricerca, da verificare. Si possono collegare, ma un lead non diventa mai da solo un'iniziativa.

Un'iniziativa seria dice che cosa vuole ottenere, in modo misurabile, e chi ne risponde. Raccoglie le evidenze,
ciascuna con la fonte e con quanto è certa: un fatto, un'inferenza o un'ipotesi. Elenca rischi e alternative, ha un
costo massimo, una scadenza e una regola di arresto, cioè quando ci si ferma.

Il ciclo di vita parte dalla bozza, passa dalla proposta e dalla valutazione e arriva all'autorizzazione. Per
autorizzare servono almeno tre alternative, il costo massimo, la scadenza e la regola di arresto. Poi c'è l'esecuzione,
la revisione e la chiusura con il consuntivo. Chi rivede non è chi ha eseguito. E fermarsi è un esito valido.

Poi ci sono i tetti, proposti e applicati comunque: al massimo tre nuove iniziative autonome al giorno e al massimo due
iniziative di ricerca contemporanee. Il controllo avviene sotto un lock, anche nel database. Oltre il tetto la
richiesta viene rifiutata, non messa in coda. Alzare un tetto lo decide solo il proprietario.

Oggi nessun agente crea iniziative: il CEO è al grado A, osserva. Il registro e i tetti sono pronti per quando salirà.

Nel browser creiamo un'iniziativa, la portiamo fino all'autorizzazione, proviamo a superare il tetto della ricerca e
chiudiamo con il consuntivo. Il CEO non sarà premiato per quante iniziative apre, ma per quelle che chiude con una
decisione valida.
