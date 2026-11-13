# Puntata 5 — Clienti, fornitori e CRM

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario può inserire e consultare clienti, referenti, fornitori, lead, trattative e
offerte. È la prima parte del prodotto che si usa davvero.

## Prompt ottimizzati

### Prompt 1 — L'API di anagrafiche e CRM

Origine: attività ricavata dal passo 2 dell'ordine di sviluppo in `CLAUDE.md` e da
`docs/proposta-dati-contabile-crm.md`, dopo il via libera del proprietario. Eseguito da un agente con il modello
Opus 5.5; le decisioni di progetto sono prese prima e riportate nel prompt.

```text
Costruisci l'API per clienti, referenti, fornitori, lead, trattative e offerte, inseriti a mano dal proprietario.

Contesto: le tabelle esistono già in `packages/database`, con i loro vincoli. L'API ha l'accesso del proprietario e
una protezione riutilizzabile per gli indirizzi riservati. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese:
- Ogni indirizzo è riservato al proprietario. L'azienda si ricava sempre dalla sessione, mai da ciò che arriva nella
  richiesta: nessuno deve poter leggere o scrivere i dati di un'altra azienda.
- Niente cancellazioni: un cliente o un fornitore si disattiva, un lead si scarta con un motivo, una trattativa si
  chiude come vinta o persa (persa richiede il motivo).
- Un'offerta modificata è una versione nuova: la versione precedente non si riscrive.
- Gli stati che dipendono dall'approvazione (in approvazione, approvata) non si possono impostare a mano: arriveranno
  con il motore delle approvazioni.
- Gli schemi di validazione stanno in un pacchetto condiviso, `packages/contracts`, usato da API e interfaccia.
- Un errore di vincolo del database (per esempio partita IVA già presente) diventa una risposta chiara in italiano,
  non un errore generico.

Cosa fare:
1. Crea `packages/contracts` con gli schemi Zod di richieste e risposte, compresi i controlli di formato su partita
   IVA, codice fiscale, codice destinatario, CAP e provincia.
2. Nell'API: elenco con ricerca, filtri e paginazione, dettaglio, creazione e modifica per ogni entità; conversione
   di un lead in cliente; passaggi di stato di trattative e offerte.
3. Test su PostgreSQL reale per ogni entità, compreso l'isolamento tra due aziende.

Vincoli: test prima del codice; nessuna dipendenza nuova se non indispensabile; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ogni scelta fatta da solo.
```

### Prompt 2 — Rafforzare lo schema sui punti segnalati dall'agente

Origine: problemi dello schema segnalati dall'agente nel resoconto del prompt 1; decisione presa in revisione.
Eseguito dallo stesso agente (Opus 5.5).

```text
Nel resoconto hai segnalato cinque regole che oggi garantisce solo l'API e non il database. Portale nel database con
una migrazione nuova.

Decisione: le regole che proteggono i dati stanno nel database, perché valgono per chiunque scriva, oggi e in
futuro. Le tabelle sono ancora quasi vuote: farlo ora costa poco, farlo dopo costa molto.

Cosa fare:
1. Isolamento tra aziende: un record non deve poter puntare a un record di un'altra azienda. Applicalo a tutte le
   tabelle di contabilità, CRM, scadenze e accesso.
2. Un solo referente principale per cliente.
3. Un lead convertito ha sempre il cliente; un lead scartato ha sempre il motivo; una trattativa persa ha sempre il
   motivo.
4. La partita IVA di un fornitore è unica dentro l'azienda, come per i clienti.

Vincoli: la migrazione deve applicarsi anche a un database che contiene già dati validi; un test per ogni vincolo,
visto fallire prima; rigenera lo schema tipizzato; le prove esistenti devono continuare a passare.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale.
```

### Prompt 3 — L'interfaccia di clienti, fornitori e CRM

Origine: attività ricavata dal passo 2 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci le pagine per consultare e inserire clienti, referenti, fornitori, lead, trattative e offerte.

Contesto: l'API esiste ed è provata; gli schemi di validazione sono in `packages/contracts`; lo stile e i componenti
condivisi sono in `apps/web/src/components/`. Leggi `CLAUDE.md` e il documento di stile prima di iniziare.

Decisioni già prese:
- L'interfaccia non contiene logica di dominio: chiede all'API e mostra. Le regole di validazione sono quelle del
  pacchetto condiviso, non riscritte.
- Si usano i componenti e le variabili di stile esistenti; se serve un componente nuovo, entra tra quelli condivisi.
- Nessun dato inventato. Un elenco vuoto mostra uno stato vuoto con l'azione per aggiungere il primo elemento.
- Gli errori dell'API si mostrano accanto al campo a cui si riferiscono, in italiano.
- Niente cancellazioni: le azioni sono disattivare, scartare, chiudere, come nell'API.

Cosa fare:
1. Clienti: elenco con ricerca e filtro, scheda del cliente con i referenti, inserimento e modifica.
2. Fornitori: elenco, scheda, inserimento e modifica, con il tipo "agente di vendita".
3. CRM: lead (inserimento, qualifica, scarto con motivo, conversione in cliente) e trattative (inserimento, offerte a
   versioni, chiusura come vinta o persa).
4. Aggiorna la navigazione e, nella pagina iniziale, la scheda dei clienti con dati veri.
5. Test per la logica isolabile.

Vincoli: non cambiare l'API; deve funzionare su schermi stretti; accessibile da tastiera.

Verifica: typecheck, build, test e test sul database; poi, con API e interfaccia avviate su un database di prova e
segreti di prova, percorri un caso completo: nuovo lead, conversione in cliente, trattativa, offerta, chiusura.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | La dashboard con le schede vuote | Oggi le riempiamo: clienti, fornitori, trattative |
| 1:00–2:30 | Il prompt dell'API: le decisioni già prese | Niente cancellazioni, azienda dalla sessione, offerte a versioni |
| 2:30–4:00 | Il resoconto dell'agente: i cinque punti deboli dello schema | Un buon agente segnala ciò che non gli è stato chiesto |
| 4:00–5:30 | Il secondo prompt e la migrazione | Le regole che proteggono i dati stanno nel database |
| 5:30–6:30 | Il terzo prompt: l'interfaccia | Riusare le regole, non riscriverle |
| 6:30–8:30 | Il percorso dal vivo: lead, cliente, trattativa, offerta, chiusura | La prima parte del prodotto che si usa davvero |
| 8:30–9:30 | L'errore della partita IVA doppia accanto al campo | Un errore utile dice dove e perché |
| 9:30–10:00 | Riepilogo e anticipo della puntata 6 | Arrivano contratti, abbonamenti e scadenze |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Abbiamo una dashboard con lo stile giusto e le schede vuote. Oggi costruiamo la prima parte che si usa
davvero: clienti, fornitori, lead, trattative e offerte. Sono tre prompt, e il secondo non era previsto.

**Le decisioni dell'API (1:00–2:30)**

Il primo prompt chiede l'API. Come sempre, la parte importante sono le decisioni prese prima.

Niente cancellazioni: un cliente si disattiva, un lead si scarta con un motivo, una trattativa si chiude come vinta
o persa. In un gestionale i dati non spariscono.

L'azienda si ricava sempre dalla sessione, mai dalla richiesta. Oggi l'azienda è una sola, ma il prodotto diventerà
un servizio per più aziende, e questa regola costa poco adesso e moltissimo dopo.

E le offerte sono a versioni: una modifica crea una versione nuova, quella vecchia resta com'era.

**L'agente segnala cinque punti deboli (2:30–4:00)**

L'agente consegna l'API con le prove, tutte verdi. Ma in fondo al resoconto c'è un paragrafo che non avevo chiesto:
"problemi trovati nello schema".

Dice: l'isolamento tra aziende lo garantisce solo l'API. Il database non impedisce che un cliente di un'azienda sia
collegato a una trattativa di un'altra. E ci sono altre quattro regole nella stessa situazione.

Non ha corretto di testa sua, e non ha taciuto. Ha segnalato. È il comportamento che cerco: l'agente fa il suo
compito e porta in superficie quello che vede.

**Le regole nel database (4:00–5:30)**

Da qui il secondo prompt. La decisione è mia: le regole che proteggono i dati stanno nel database, perché valgono
per chiunque scriva. E si fa adesso, a tabelle quasi vuote.

La nuova migrazione rende impossibile collegare record di aziende diverse, in trentanove punti, ognuno con il suo
test. In più: un solo referente principale per cliente, un lead scartato ha sempre il motivo, una trattativa persa
ha sempre il motivo.

Durante il lavoro è emerso un difetto dello strumento che ricava lo schema dal database. L'agente l'ha aggirato e
l'ha dichiarato. Anche questo va nel resoconto.

**L'interfaccia (5:30–6:30)**

Terzo prompt: le pagine. La regola principale è non duplicare. Le regole di validazione esistono già in un pacchetto
condiviso: l'interfaccia le riusa per controllare un modulo prima di inviarlo, e l'API le applica comunque.
L'aspetto esiste già nei componenti della scorsa puntata: le pagine nuove si compongono con quelli.

**Il percorso dal vivo (6:30–8:30)**

Proviamolo dall'inizio alla fine. Inserisco un lead: un'azienda che ha scritto per un preventivo. Lo segno come
qualificato. Lo converto: nasce il cliente, e insieme una trattativa da quattromilaottocento euro.

Aggiungo un'offerta: la trattativa passa da sola a "in offerta". Il cliente chiede uno sconto: creo una seconda
versione. La prima resta lì, in bozza, a ricordare da dove siamo partiti. Segno la seconda come inviata, poi come
accettata, e chiudo la trattativa come vinta.

Nota cosa non è successo: il sistema non ha inviato nulla al cliente. Ha registrato quello che ho fatto io. L'invio
vero arriverà più avanti, e passerà da un'approvazione.

**Un errore utile (8:30–9:30)**

Ultima prova: inserisco un cliente con una partita IVA che esiste già. L'errore compare accanto al campo: "esiste
già un cliente con questa partita IVA". I dati che avevo scritto sono ancora lì.

Dietro c'è una catena: il database rifiuta il doppione, l'API lo traduce in un messaggio che dice quale campo,
l'interfaccia lo mette nel posto giusto. Ogni livello fa una cosa sola.

**Chiusura (9:30–10:00)**

Ricapitoliamo: un'API con le sue regole, un database che le fa rispettare, un'interfaccia che le riusa. Nella
prossima puntata arrivano contratti, abbonamenti e scadenze. A presto.
