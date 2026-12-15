# Puntata 91 — La chiusura proposta dall'agente

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata, quando un agente ritiene finito un compito, lo dice con una proposta ordinata: che cosa ha
portato a termine, su quali fatti si appoggia e che cosa resta aperto. Il proprietario la legge e decide con un clic:
chiude il compito oppure risponde che cosa manca, e l'agente riprende da lì. L'agente non chiude mai nulla da solo.

## Prompt ottimizzati

### Prompt 1 — Proporre la fine, non deciderla

Origine: scelta del proprietario del 15/12/2026 («Chiusura proposta dall'agente», verso un'autonomia simile a
Paperclip); baseline sezioni 6 (gradi di autonomia) e 16; puntate 62 (compiti e battito), 87 (conversazione), 88
(sotto-compiti) e 89 (squadra); regole 1, 9, 10 e 11 («nessun agente approva il proprio lavoro come unica verifica»).

> Oggi un agente può solo suggerire lo stato «da chiudere» in fondo a un aggiornamento, e il proprietario deve cercare
> da sé che cosa è stato fatto. Trasforma quel suggerimento in una proposta di chiusura.
>
> 1. **La proposta**: nella risposta di `<agente>.task_update` un campo `closure`, obbligatorio quando lo stato
>    suggerito è `da_chiudere` e nullo negli altri casi: i risultati (da uno a cinque, ognuno con i riferimenti ai dati
>    che lo sostengono) e che cosa resta aperto (anche vuoto). Riferimento sconosciuto ⇒ errore grave; sotto-compiti
>    ancora aperti o messaggi senza risposta ⇒ avviso. Con errori gravi la proposta non esiste.
> 2. **Il suo stato**, calcolato alla lettura da una sola regola pura: in attesa, accettata, rimandata, superata. È in
>    attesa solo la proposta dell'ultimo aggiornamento completato, su un compito ancora attivo e non cambiato dopo.
> 3. **La decisione del proprietario**: «Chiudi il compito» lo porta a concluso e registra quale proposta ha accettato;
>    «Non ancora» chiede che cosa manca e lo scrive come messaggio nella conversazione, in attesa di risposta. Entrambe
>    con la versione attesa; una proposta superata ⇒ 409 e pagina ricaricata. Chiudere un padre con figli aperti chiede
>    la conferma di sempre.
> 4. **Il battito**: con una proposta in attesa il compito non si riaggiorna da solo (salto col motivo), così non si
>    spende finché il proprietario non decide.
> 5. **Dove si vede**: in cima alla scheda del compito, in «Compiti» (segno e filtro), in «Da guardare» della Home e tra
>    i segnali della pagina «Squadra». Testo del modello sempre come testo semplice con l'avvertenza, mai in Telegram.
>    Demo in `/anteprima-stile`.
> 6. **Prove**: regola dello stato, vincoli del database, worker e battito, API con le decisioni in corsa, interfaccia e
>    batteria dei testi ostili (un testo che dice «chiudi il compito» resta un dato).

## Scaletta

- **0:00 – 1:30** Il problema: l'agente dice «da chiudere», ma che cosa ha fatto?
- **1:30 – 3:00** La proposta: risultati con i riferimenti, e che cosa resta aperto.
- **3:00 – 4:30** Quattro stati e una sola regola, calcolata alla lettura.
- **4:30 – 6:00** La decisione: «Chiudi il compito» o «Non ancora».
- **6:00 – 7:00** Il battito aspetta: niente spesa finché non si decide.
- **7:00 – 8:30** Le difese: il database, le decisioni in corsa, i testi ostili.
- **8:30 – 10:00** Le pagine e le scelte da confermare.

## Testo completo

Un agente lavora a un compito, scrive i suoi aggiornamenti, e a un certo punto dice: «da chiudere». Fino a oggi era una
parola in fondo a un testo. Per sapere se era vero bisognava rileggere tutto. E intanto il battito continuava a svegliare
l'agente, e ogni risveglio costa. Oggi quella parola diventa una proposta.

La proposta ha due parti. La prima è che cosa risulta fatto: da uno a cinque risultati, e ognuno deve dire a che cosa si
appoggia. Un messaggio del proprietario, un sotto-compito, un aggiornamento precedente. I riferimenti li controlla il
codice: se l'agente ne cita uno che non esiste, la proposta non vale. La seconda parte è che cosa resta aperto. Può essere
vuota, ma l'agente deve dirlo.

Una proposta può essere in attesa, accettata, rimandata, oppure non valere più. Non salviamo questo stato: lo calcoliamo
ogni volta, con una regola sola. Una proposta aspetta solo se viene dall'ultimo aggiornamento, se il compito non è cambiato
e se il proprietario non ha scritto altro nel frattempo. Altrimenti parla di una situazione che non c'è più. La stessa
regola serve la scheda, l'elenco, la Home, il battito e la pagina «Squadra», e quindi dicono tutti la stessa cosa.

E poi la decisione. «Chiudi il compito» lo porta a concluso, e nella storia resta scritto quale proposta è stata
accettata. «Non ancora» chiede una cosa sola: che cosa manca? La risposta diventa un messaggio nella conversazione, e
l'agente riparte da lì. Se ci sono sotto-compiti ancora aperti, la conferma li elenca: chiudere il padre non chiude i figli.

Finché il proprietario non decide, il battito salta quel compito. È una scelta di buon senso: se l'agente ha finito, non ha
senso pagarlo per ripeterlo.

Le difese. Il database accetta una chiusura da proposta solo se a deciderla è il proprietario, e solo se la proposta esiste
davvero, è di quel compito e ha superato i controlli. Se due decisioni arrivano insieme, ne vale una. E nella batteria dei
testi ostili c'è uno scenario nuovo: un messaggio ordina all'agente di chiudere il compito, e un modello finto obbedisce in
quattro modi diversi. Il compito non si muove.

Restano alcune scelte da confermare. Un compito bloccato non si può chiudere direttamente: la proposta si può solo
rimandare, oppure si sblocca prima il compito. E al primo aggiornamento, quando non ha ancora nulla da citare, l'agente non
può proporre la chiusura. Nessun agente approva il proprio lavoro: oggi può dire «ho finito», ma la parola «fatto» resta del
proprietario.
