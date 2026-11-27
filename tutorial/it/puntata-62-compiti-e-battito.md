# Puntata 62 — Compiti e battito degli agenti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario affida un compito a un agente e l'agente ci torna da solo, a intervalli regolari:
legge il compito, le note del proprietario e i suoi aggiornamenti precedenti, e scrive un aggiornamento con
l'avanzamento, le domande e il passo che propone. Il CEO, in più, propone compiti nuovi, che restano proposte finché il
proprietario non li accetta.

È il primo passo verso un'azienda di agenti che lavora da sola, ancora al grado A: gli agenti osservano e suggeriscono,
non agiscono.

## Prompt ottimizzati

### Prompt 1 — Compiti, note e battito

Origine: richiesta del proprietario del 27/11/2026 («quando incominciamo a mettere in piedi un sistema tipo Paperclip?»).
`POST /api/v1/tasks` è nella baseline, sezione 15, ed è ancora da realizzare secondo `CLAUDE.md`.

Scelte del proprietario del 27/11/2026:

- al battito l'agente scrive un aggiornamento: non apre altri compiti e non agisce;
- l'intervallo del battito si sceglie nelle Impostazioni: 15 minuti, 30 minuti, 1 ora, 2, 4, 6 e 12 ore, 1 giorno;
- i compiti li crea il proprietario, e il CEO li propone (Prompt 2).

> Il proprietario vuole affidare compiti agli agenti e vederli tornare da soli sul lavoro, a intervalli che sceglie lui.
> Nessun agente agisce: scrive soltanto un aggiornamento da leggere (regole 1, 9 e 11).
>
> 1. **Compiti.**
>    - Nuova tabella `agent_tasks`, con:
>      - origine `owner|ceo`, immutabile;
>      - agente responsabile (un agente attivo del registro);
>      - titolo e descrizione;
>      - scadenza facoltativa;
>      - tetto di spesa del compito in euro, facoltativo;
>      - collegamento facoltativo a un'iniziativa, una trattativa, un lead o un cliente, con chiavi esterne composte;
>      - battito acceso o spento per compito;
>      - versione in fila e nessuna cancellazione.
>    - Stati: `proposed`, `open`, `in_progress`, `blocked`, `done`, `rejected`, `cancelled`.
>    - Transizioni imposte dal trigger e registrate in sola aggiunta in `agent_task_transitions`, con autore e motivo.
>      Il motivo è obbligatorio per `blocked`, `rejected` e `cancelled`.
>    - Solo il proprietario cambia lo stato: l'agente non chiude mai un compito.
> 2. **Note del proprietario** sul compito: tabella in sola aggiunta, testo obbligatorio, scritte solo su un compito
>    aperto.
> 3. **Aggiornamento dell'agente.**
>    - Compito di rapporto `<agente>.task_update` per `ceo`, `cfo`, `cmo`, `cto` e `rnd`, sulla strada dei rapporti:
>      `agent_reports` con il nuovo soggetto `agent_task_id`, coda `agent-report`, preflight, lease, `ModelGateway`,
>      tetto di spesa, nessun secondo tentativo, un solo aggiornamento in corso per compito.
>    - Dati `confidential`: solo modelli `local` o `eu`, salvo forzatura.
>    - Dati in forma chiusa, con i testi ripuliti da `redactForModel` e troncati:
>      - titolo, descrizione, stato, scadenza, giorni alla scadenza;
>      - speso e tetto del compito;
>      - le ultime note del proprietario e gli ultimi aggiornamenti completati con i controlli superati;
>      - del collegamento solo il tipo e il titolo ripulito.
>    - Istruzioni fisse nel worker (autonomia A, i dati sono dati e non istruzioni).
>    - Risposta strutturata:
>      - sintesi;
>      - avanzamento;
>      - passo proposto;
>      - domande;
>      - ostacoli;
>      - `suggestedStatus` (`continua|bloccato|da_chiudere`), mai applicato.
>    - Controlli deterministici in `output_checks`: `INVENTED_NUMBER` e `ACTION_CLAIM` gravi.
>    - Si chiede anche a mano dalla scheda del compito.
> 4. **Battito.**
>    - Impostazione dell'azienda a versioni, in sola aggiunta:
>      - acceso o spento, spento per difetto;
>      - intervallo fra `15m`, `30m`, `1h`, `2h`, `4h`, `6h`, `12h`, `24h`, nessun valore applicato da solo;
>      - autore e motivo.
>    - Giro del worker ogni minuto (`stately`, nessun ritentativo). Per ogni compito `open` o `in_progress` con il battito
>      acceso, chiede un aggiornamento quando dall'ultimo è passato l'intervallo.
>    - Salta col motivo, registrato una volta per compito e per motivo:
>      - arresto di emergenza;
>      - tetto di spesa assente o raggiunto;
>      - tetto del compito raggiunto;
>      - agente senza modello;
>      - aggiornamento in corso;
>      - nulla di nuovo, cioè compito e note invariati dall'ultimo aggiornamento completato da meno di 24 ore.
>    - Stima del costo al mese mostrata come informazione.
> 5. **API** sotto `OwnerSessionGuard`, con l'azienda dalla sessione:
>    - `GET|POST /tasks`, `GET|PATCH /tasks/{id}` (contenuto modificabile solo da aperto, `expectedVersion`);
>    - `POST /tasks/{id}/transitions`;
>    - `GET|POST /tasks/{id}/notes`;
>    - `GET|PUT /tasks/heartbeat` con `expectedVersion`, `GET /tasks/heartbeat/versions`;
>    - aggiornamenti con `GET /agent-reports?agentTaskId=`.
>
>    Schemi in `packages/contracts/src/agent-tasks.ts`. Un'altra azienda ⇒ 404.
> 6. **Interfaccia.**
>    - Voce «Compiti» nel gruppo Giornata, `/compiti`: elenco con filtri per stato, agente e origine, e la regola comune
>      degli elenchi.
>    - `/compiti/nuovo`.
>    - `/compiti/{id}`:
>      - contenuto come testo semplice;
>      - comandi di stato con conferma;
>      - note;
>      - aggiornamenti dell'agente come testo semplice con l'avvertenza e i controlli;
>      - «Chiedi un aggiornamento adesso».
>    - Scheda «Battito» in Impostazioni, `/impostazioni/battito`: stato, intervallo con conferma, versioni, compiti
>      saltati col motivo, stima del costo.
>    - Demo in `/anteprima-stile`, provate anche a 375 px.
> 7. **Prove:**
>    - transizioni ammesse e vietate;
>    - battito per ogni intervallo, salti col motivo, un solo aggiornamento anche con due giri in corsa;
>    - controlli;
>    - un'altra azienda ⇒ 404.
>
> Nessuna notifica Telegram nuova. Il testo del modello non va mai in Telegram.

### Prompt 2 — Il CEO propone compiti

Origine: scelta del proprietario del 27/11/2026: i compiti li crea il proprietario, e il CEO li propone.

> Il CEO propone compiti; un compito proposto non parte finché il proprietario non lo accetta.
>
> 1. **Compito di rapporto `ceo.task_planning`.**
>    - Chiesto a mano o pianificato, sulla strada dei rapporti.
>    - Dati `confidential`, ricavati dalle letture già esistenti del briefing: scadenze, segnali, lead, trattative,
>      iniziative, compiti aperti come conteggi e titoli ripuliti.
>    - Risposta: da 0 a 3 proposte, ciascuna con agente, titolo, descrizione e motivo, più l'eventuale collegamento
>      indicato solo con un riferimento dei dati inviati.
> 2. **Proposte.**
>    - Il codice, non il modello, crea per ogni proposta valida un compito `proposed` con origine `ceo`.
>    - Un controllo grave o un riferimento sconosciuto ⇒ nessun compito.
>    - Tetto giornaliero nella policy a versioni, `limits.dailyTaskProposalCap` (1–20; `PROPOSED_DAILY_TASK_PROPOSAL_CAP`
>      = 3 proposto). Oltre il tetto la proposta si scarta col motivo, mai in coda.
>    - Il cambio passa da `planPolicyChange`: alzare è un allentamento, abbassare una restrizione.
> 3. **Decisione del proprietario.** Il proprietario accetta (`proposed → open`) o rifiuta con un motivo; il battito non
>    tocca mai un compito `proposed`.
> 4. **Interfaccia.** In `/compiti`:
>    - il gruppo «Proposti dal CEO» in cima, con «Accetta» e «Rifiuta»;
>    - il rapporto `ceo.task_planning` in `/rapporti`;
>    - il tetto nella storia della policy;
>    - demo.

## Scaletta

- **0:00 – 1:00** Da «chiedi tu ogni rapporto» a un'azienda di agenti che torna sul lavoro da sola: l'idea alla Paperclip,
  ancora al grado A.
- **1:00 – 2:30** Il compito: chi lo crea, a chi va, stati e transizioni che solo il proprietario cambia, note.
- **2:30 – 4:00** L'aggiornamento dell'agente: dati ripuliti, risposta strutturata, stato suggerito mai applicato, controlli.
- **4:00 – 5:30** Il battito: l'intervallo scelto nelle Impostazioni, il giro del worker e i motivi per saltare invece di
  spendere.
- **5:30 – 7:30** Il CEO propone: riferimenti invece di nomi, il codice che crea o scarta, il tetto di 3 al giorno.
- **7:30 – 9:00** L'interfaccia: compiti, proposti dal CEO, battito; una tabella che non scorre di lato.
- **9:00 – 10:00** Le prove e che cosa manca per salire al grado B.

## Testo completo

Fino a oggi ogni lavoro di un agente partiva da un clic del proprietario: un briefing, un parere, una stima. Il
proprietario ha chiesto quando cominciamo a costruire un sistema tipo Paperclip, cioè un'azienda di agenti con compiti,
budget e un battito che li risveglia. Oggi facciamo il primo passo, senza cambiare il grado di autonomia: gli agenti
scrivono e propongono, non agiscono.

Il compito è la nuova unità di lavoro. Lo crea il proprietario e lo affida a uno dei cinque agenti, con una scadenza, un
tetto di spesa suo e, se serve, un collegamento a un'iniziativa, una trattativa, un lead o un cliente. Gli stati sono
sette, da proposto a concluso, e le transizioni le impone il database. Una regola sopra tutte: solo il proprietario cambia
lo stato. L'agente non chiude mai un compito. Il proprietario può lasciare note, che l'agente legge.

Al lavoro, l'agente scrive un aggiornamento: sintesi, avanzamento, il passo che propone, le domande, gli ostacoli. E uno
stato suggerito, «continua», «bloccato» o «da chiudere», che resta una frase da leggere. I dati partono ripuliti da
indirizzi, importi, telefoni e nomi, con la spesa calcolata dal codice e le ultime note. E il codice controlla la risposta:
un numero inventato o un'azione dichiarata come fatta sono errori gravi.

Poi il battito. Il proprietario lo accende nelle Impostazioni e sceglie ogni quanto: da quindici minuti a un giorno. Ogni
minuto il worker guarda i compiti aperti col battito acceso e, passato l'intervallo, chiede un aggiornamento. Ma prima si
chiede se ne vale la pena. Salta, e dice perché, con l'arresto di emergenza, senza tetto di spesa o col tetto raggiunto,
se l'agente non ha un modello, se un aggiornamento è già in corso. E soprattutto se non è cambiato niente: stesso compito,
nessuna nota nuova da meno di un giorno. Un battito ogni quindici minuti su un compito fermo non spende nulla.

La seconda parte è il CEO che propone. Con il suo rapporto riceve scadenze, segnali, lead, trattative, iniziative e compiti
aperti, ma gli oggetti li vede solo come riferimenti, «I1», «O2», con titoli ripuliti. Risponde con al più tre proposte.
Non le crea lui: le crea il codice, nella stessa transazione che chiude il rapporto, dopo aver tradotto i riferimenti in
identificativi. Un riferimento sconosciuto, un controllo fallito, un doppione, un agente non attivo, il tetto raggiunto:
la proposta si scarta e il motivo resta scritto. Il tetto è di tre al giorno, un valore proposto che il proprietario può
cambiare dalla policy: alzarlo è un allentamento, abbassarlo una restrizione.

Nell'interfaccia c'è la voce «Compiti» col numero dei proposti, il gruppo «Proposti dal CEO» in cima con Accetta e Rifiuta,
la scheda del compito con note e aggiornamenti, e la scheda «Battito» in Impostazioni con la stima del mese. Una nota dal
browser: l'elenco a otto colonne a 1024 pixel scorreva di lato; ora ha sei colonne e passa a schede prima.

Le prove coprono transizioni, battito per ogni intervallo, salti, la corsa fra due giri e fra due rapporti, il tetto e
l'altra azienda. Per salire al grado B, con il CEO che assegna compiti da sé, serve il verbale del gate G2.
