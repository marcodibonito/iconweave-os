# Puntata 78 — Accessi delimitati, misurati

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il sistema misura se i permessi concessi agli agenti sono delimitati: niente permessi validi
su qualunque risorsa né verso qualunque destinatario. Una nuova evidenza dei gate, «Accessi delimitati», rende
misurabile la condizione di stop «Accessi non delimitati» del dossier del Go/No-Go, che finora risultava «non
misurata». La pagina dei permessi mostra quali vanno ristretti.

## Prompt ottimizzati

### Prompt 1 — Evidenza dei permessi senza confini e segni nella pagina degli agenti

Origine: condizione di stop «Accessi non delimitati» della baseline, sezione 31, lasciata «non misurata» nella
puntata 74; regole 5 e 12 (ogni azione esterna dal Tool Gateway, capability per agente e operazione, allentamento solo
umano); sezione 28, G4 (deleghe per capability); scelta del proprietario del 9/12/2026, «Accessi delimitati nel
Go/No-Go».

> Una capability della policy (`packages/governor/src/policy.ts`) ha `allowedResources` e `allowedRecipients`:
> `null` vuol dire «nessun vincolo». Le operazioni del registro (`packages/core/src/operations.ts`) dichiarano
> `resourceField` e, quando mandano qualcosa a qualcuno, `recipientsField`. Oggi nessuno misura quanti permessi
> attivi restano senza confini.
>
> 1. **Regola pura** (core o governor, senza database) sulla policy in vigore. Si guardano solo le capability attive:
>    non sospese, non scadute all'istante dato, su un'operazione ancora nel registro.
>    - **Risorsa senza confini:** `allowedResources: null` su un'operazione che dichiara `resourceField`.
>    - **Destinatari senza confini:** `allowedRecipients: null` su un'operazione che dichiara `recipientsField`.
>    - **Solo informativi**, mai causa di un esito negativo: capability senza scadenza; capability mai usate negli
>      ultimi 30 giorni secondo l'audit delle decisioni del Governor.
>
>    Ogni caso porta agente, operazione, livello massimo e motivo (codici chiusi). Nessun LLM.
> 2. **Evidenza del sistema `ACCESS_BOUNDED`** nel gate G4, letta dalla policy in vigore nella transazione dei fatti dei
>    gate.
>    - Nessuna capability attiva ⇒ non valutabile.
>    - Almeno una senza confini ⇒ non soddisfatta, `UNBOUNDED_RESOURCE` o `UNBOUNDED_RECIPIENTS`.
>    - Altrimenti soddisfatta.
>
>    Fatti solo conteggi. La condizione di stop «Accessi non delimitati» del Go/No-Go si lega a questa evidenza e non è
>    più «non misurata»; i verbali firmati restano leggibili e un codice nuovo è un'evidenza aggiunta, non cambiata.
> 3. **Interfaccia.** In `/impostazioni/agenti` ogni permesso attivo senza confini ha un segno «Senza confini» nella
>    riga chiusa, con la spiegazione dentro e il rimando al comando che restringe. Gli informativi hanno un segno
>    neutro. Un riepilogo in cima conta i permessi da restringere. L'evidenza rimanda alla pagina.
>
>    Restringere resta una modifica della policy del proprietario (`POST /policy/changes`, restrizione). La pagina non
>    cambia nulla da sola; se manca un comando per impostare risorse o destinatari, si dice nel resoconto invece di
>    inventarlo. Demo in `/anteprima-stile`, provata a 375 px.
> 4. **Prove** pure con tutti i casi:
>    - sospesa, scaduta all'istante, operazione tolta dal registro;
>    - operazione senza campo risorsa;
>    - lista vuota (che non ammette nulla, quindi delimitata);
>    - destinatari `null` su un'operazione senza destinatari.
>
>    Poi l'evidenza con i suoi esiti su PostgreSQL reale e nessuna parola di verdetto nei testi. Nessuna migrazione,
>    nessun servizio esterno.

## Scaletta

- **0:00 – 1:30** L'ultima condizione di stop «non misurata» che il sistema può misurare.
- **1:30 – 3:30** Che cosa vuol dire «senza confini»: `null` contro lista, risorsa e destinatari.
- **3:30 – 5:00** Solo permessi attivi, e due informazioni che non bocciano nulla.
- **5:00 – 7:00** L'evidenza «Accessi delimitati» nel gate G4 e la condizione di stop del Go/No-Go.
- **7:00 – 10:00** La pagina dei permessi: il segno, la spiegazione, e come si restringe senza allentare.

## Testo completo

Il dossier del Go/No-Go elenca le condizioni di stop della baseline. Alcune le misura il sistema, altre restano «non
misurate» e lo dice. Una di queste era «Accessi non delimitati». Oggi la rendiamo misurabile, almeno per la parte che il
sistema conosce davvero: i permessi che il proprietario concede agli agenti.

Ogni permesso nella policy a versioni è una capability: un agente, un'operazione, un livello massimo, un tetto di costo,
una scadenza. E due elenchi: le risorse ammesse e i destinatari ammessi. Qui c'è una sottigliezza importante. Un elenco
vuoto non ammette nulla. Un elenco assente, `null`, vuol dire «nessun vincolo»: qualunque casella, qualunque calendario,
qualunque destinatario. Ed è proprio questo che chiamiamo un accesso senza confini.

Ma non tutte le operazioni hanno una risorsa o dei destinatari. Il registro delle operazioni lo dichiara: la lettura
della posta ha il campo della casella, l'invio di email ha anche quello dei destinatari. La regola guarda quindi due casi
soli: un permesso senza elenco delle risorse su un'operazione che ha una risorsa, e un permesso senza elenco dei
destinatari su un'operazione che manda qualcosa a qualcuno. Un permesso su un'operazione senza destinatari non è
«senza confini» solo perché quell'elenco manca.

Contano solo i permessi attivi: non sospesi, non scaduti in quell'istante, e su un'operazione che esiste ancora nel
registro. Un permesso sospeso non apre nessuna porta, e non lo contiamo. Poi ci sono due informazioni che mostriamo ma
che non decidono nulla: i permessi senza scadenza, e quelli che negli ultimi trenta giorni il Governor non ha mai
ammesso, cioè mai usati. Sono buone domande da farsi, non difetti.

Con la regola nasce l'evidenza «Accessi delimitati», nel gate G4, quello delle deleghe per capability. Se non c'è nessun
permesso attivo non è valutabile. Se ce n'è anche uno senza confini, non è soddisfatta, con il motivo: risorsa o
destinatari. Altrimenti è soddisfatta. I fatti sono solo conteggi, letti nella stessa transazione degli altri fatti dei
gate, dall'ultima versione della policy. E la condizione di stop del dossier si lega a questa evidenza: non è più «non
misurata». Per i verbali già firmati è un'evidenza aggiunta dopo, non un cambiamento.

L'ultima parte è la pagina dei permessi degli agenti. In cima un riepilogo dice quanti permessi andrebbero ristretti.
Ogni permesso senza confini porta un segno rosso già nella riga chiusa; dentro c'è la spiegazione e il modo di
restringerlo. E qui una scelta onesta: non esiste un comando apposta per restringere un elenco, e non l'abbiamo
inventato. Si restringe concedendo di nuovo lo stesso permesso con le risorse o i destinatari elencati, e la policy la
classifica come restrizione. Ma attenzione: se nel farlo togli la scadenza o alzi il livello, diventa un allentamento, e
la pagina lo dice. Oppure si sospende o si revoca. La pagina non cambia nulla da sola: decide il proprietario.
