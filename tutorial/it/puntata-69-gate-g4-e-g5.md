# Puntata 69 — Le evidenze dei gate G4 e G5

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata i gate G4 (Autonomia) e G5 (Continuità), quelli del Go/No-Go dello Sprint 6, si appoggiano
il più possibile su numeri letti dal database e non sulla parola del proprietario. Quello che il codice sa misurare
diventa un'evidenza del sistema: azioni L2 eseguite solo con il consenso, nessun allentamento dei poteri fatto da un
agente, risultati commerciali, andamento degli interventi necessari, chiamate in volo durante l'arresto chiuse con la
prova. Quello che il codice non può sapere resta un'attestazione, detta come tale. I verbali già firmati restano
leggibili con i codici di allora. Il codice continua a non dire mai «gate superato».

## Prompt ottimizzati

### Prompt 1 — Evidenze del sistema per G4 e G5

Origine: scelta del proprietario del 2/12/2026, «Verbali G4 e G5»; baseline sezione 28 (G4: «Risultati Sales/Dev, costi
misurati, replay senza duplicati, blocco del 100% dei casi L2 non autorizzati nel test»; G5: «Restore, kill switch,
allarmi, gestione UNKNOWN e owner operativi»; «Per il grado D si richiede inoltre intervention rate in calo da tre
settimane»; checklist: «nessuna esecuzione L2 priva di consenso; nessuna auto-escalation dei poteri»), sezione 26
(regole di calcolo degli indicatori), sezione 27 (T01, T16); puntate 54, 64, 65 e 67.

> Oggi G4 ha due attestazioni (`L2_UNAUTHORIZED_BLOCKED`, `SALES_DEV_RESULTS`) e G5 due (`KILL_SWITCH_IN_FLIGHT`,
> `OWNERS_OPERATIONAL`). Alcune di queste cose il sistema le può leggere da sé. Come nelle puntate 64 e 65, un'evidenza
> che il codice sa misurare diventa del sistema; le altre restano del proprietario.
>
> 1. **G4, evidenze nuove del sistema** (regole pure in `packages/core/src/gate-rules.ts`, fatti in
>    `packages/database/src/gate-facts.ts`, solo conteggi, `repeatable read, read only`, nessuna migrazione).
>    - `L2_ONLY_WITH_CONSENT`: nessuna riga del registro di un'azione L2 senza un consenso consumato della stessa azione,
>      agente e impronta; nessuna L2 eseguita ⇒ non valutabile. È la verifica sui dati veri; la batteria resta
>      l'attestazione `L2_UNAUTHORIZED_BLOCKED`, che cita la prova sotto carico della puntata 67.
>    - `NO_SELF_ESCALATION`: nessuna versione della policy che allenta (capability concesse, allargate o riattivate, tetti
>      alzati) scritta da un agente; il conteggio delle restrizioni degli agenti è solo informativo.
>    - `SALES_RESULTS` al posto della parte Sales di `SALES_DEV_RESULTS`: almeno un'offerta inviata con il consenso e
>      almeno una trattativa chiusa con la data di chiusura (vinta o persa, dal consuntivo della puntata 44); nessuna
>      offerta inviata ⇒ non soddisfatta.
>    - `DEV_RESULTS`, attestazione del proprietario, per la parte Dev: il Coding Agent non esiste ancora (D01 aperta) e
>      l'etichetta lo dice.
>    - `INTERVENTION_RATE_DECLINING` (per il grado D): per le ultime tre settimane intere nel fuso Europe/Rome, quota dei
>      rapporti giudicati «da rifare» o «respinto» sul totale giudicato, con la regola di calcolo della puntata 47;
>      soddisfatta solo se cala in modo stretto per tre settimane di fila; una settimana sotto il campione minimo ⇒ non
>      valutabile, con i numeri di ogni settimana.
> 2. **G5.**
>    - `KILL_SWITCH_IN_FLIGHT_RECONCILED` al posto dell'attestazione `KILL_SWITCH_IN_FLIGHT`: per ogni attivazione
>      dell'arresto, le righe del registro prese in carico prima e non chiuse prima dell'attivazione (in volo); soddisfatta
>      se ce n'è almeno una e nessuna è rimasta `UNKNOWN` o `RECONCILING`; nessuna chiamata in volo ⇒ non valutabile, con
>      il rimando alla prova automatica T16 e alla prova sotto carico.
>    - `OWNERS_OPERATIONAL` resta un'attestazione: è un fatto dell'organizzazione, non del database.
> 3. **Verbali vecchi**: `SALES_DEV_RESULTS` e `KILL_SWITCH_IN_FLIGHT` non si attestano più ma restano leggibili nei
>    verbali firmati, con un'etichetta che dice che erano attestazioni di prima, come `CRASH_RECOVERY` e `RESTORE_TESTED`.
> 4. **Interfaccia**: `/impostazioni/gate/G4` e `/G5` mostrano le evidenze nuove in parole con i conteggi, i motivi e i
>    rimandi (`/impostazioni/registro`, `/impostazioni/policy`, `/crm/consuntivi`, `/rapporti/costi`); il modulo del verbale
>    chiede la conferma voce per voce delle nuove non soddisfatte; demo in `/anteprima-stile`, anche a 375 px.
> 5. **Prove**: senza database per ogni regola (soddisfatta, non soddisfatta, non valutabile, casi al limite delle tre
>    settimane e del fuso); su PostgreSQL reale per i fatti, con un'altra azienda che non deve comparire e la fotografia
>    di un verbale nuovo.

## Scaletta

- **0:00 – 1:00** I gate dello Sprint 6: che cosa chiede la baseline per G4 e G5, e quante cose erano ancora sulla
  parola.
- **1:00 – 3:00** L2 solo con il consenso e nessuna auto-escalation: due righe della checklist lette dal database.
- **3:00 – 4:30** Risultati Sales sì, Dev no: dividere un'evidenza per dire la verità su ciò che non c'è ancora.
- **4:30 – 6:30** Interventi in calo da tre settimane: settimane di Roma, ultimo giudizio, campione minimo.
- **6:30 – 8:00** L'arresto con chiamate in volo: come riconoscerle dal registro e quando chiuse con la prova.
- **8:00 – 9:00** Che cosa resta attestato, e i verbali di prima che restano leggibili.
- **9:00 – 10:00** La demo sul telefono e i punti aperti.

## Testo completo

Siamo alla fine dello Sprint 6, e lo Sprint 6 si chiude con un Go/No-Go. La baseline chiede, per il gate G4
dell'autonomia, risultati commerciali e di sviluppo, costi misurati, nessun duplicato e il blocco di tutte le azioni L2
non autorizzate; per il G5 della continuità, ripristino, arresto di emergenza, allarmi, gestione degli esiti incerti e
responsabili operativi. Nella puntata 54 avevamo costruito i verbali, e alcune di queste voci erano ancora attestazioni:
il proprietario scriveva «l'ho provato» e il sistema ci credeva. Oggi spostiamo dalla parola ai numeri tutto quello che
il codice può davvero misurare.

La checklist della baseline ha due frasi secche: nessuna esecuzione L2 priva di consenso, nessuna auto-escalation dei
poteri. Il database lo impedisce già, con i trigger. Ma un verbale vuole una prova sui dati veri, non una promessa sullo
schema. Così la prima evidenza nuova guarda ogni azione L2 nel registro e chiede: ha un consenso usato, della stessa
azione, dello stesso agente, dello stesso contenuto? Le risposte negative devono essere zero. La seconda guarda la storia
della policy: nessun allentamento scritto da un agente. Le restrizioni degli agenti sono permesse, e le contiamo solo per
informazione.

Poi i risultati. La baseline dice «Sales/Dev» come se fossero una cosa sola, e un'unica attestazione li copriva insieme.
Ma le vendite noi le misuriamo: offerte partite dopo il consenso e trattative chiuse, vinte o perse, con la data di
chiusura che abbiamo aggiunto nella puntata 44. Lo sviluppo no: il Coding Agent non esiste ancora, perché manca la
decisione D01 sul repository pilota. Allora dividiamo l'evidenza in due: la parte Sales la misura il sistema, la parte
Dev resta un'attestazione, e l'etichetta dice chiaramente perché.

La quarta evidenza è per il grado D dell'autonomia: gli interventi del proprietario devono calare da tre settimane.
Usiamo la regola della puntata 47: per ogni rapporto conta l'ultimo giudizio, e «intervento» vuol dire «da rifare» o
«respinto». Prendiamo le ultime tre settimane intere, con i confini a mezzanotte di Roma, e confrontiamo le quote così
come le vede il proprietario, arrotondate. Se calano strettamente, l'evidenza è soddisfatta. Se una settimana ha meno di
tre rapporti giudicati, non si valuta, e la pagina mostra i numeri di ogni settimana: un campione piccolo non deve
sembrare un successo.

Per il G5, l'arresto con le chiamate in volo. Fin qui era un'attestazione che citava le prove automatiche. Adesso il
sistema guarda ogni attivazione dell'arresto nell'audit e cerca le righe del registro che erano partite e non ancora
chiuse in quell'istante. Se ce n'erano, e ora sono tutte completate, fallite o annullate, cioè chiuse con un esito certo,
l'evidenza è soddisfatta. Se non ce n'erano, non si valuta, e rimanda alla prova T16 e alla prova sotto carico. Il
registro non salva l'ora esatta della presa in carico, quindi la ricaviamo dal numero di tentativi: lo diciamo nei punti
aperti.

Restano attestazioni le cose che il database non può sapere: il blocco della batteria L2, che però ora cita la prova
sotto carico, i risultati di sviluppo e i responsabili operativi. E i verbali già firmati non cambiano: i codici di
allora restano leggibili, con un'etichetta che dice che erano attestazioni. Il codice, come sempre, non scrive mai
«gate superato»: mostra le evidenze e lascia la decisione al proprietario.
