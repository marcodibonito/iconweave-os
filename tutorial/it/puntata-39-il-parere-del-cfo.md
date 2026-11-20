# Puntata 39 — Il parere del CFO

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il CFO dà il suo parere su un'offerta, su richiesta del proprietario. Legge il margine
calcolato dal codice, la stima del CTO e le voci della versione e segnala che cosa non torna: margine sotto la soglia,
ipotesi deboli, lavoro non coperto, un cliente che paga in ritardo. Il parere è solo da leggere: i numeri restano quelli
del codice e non approva né cambia nulla. Con il parere si chiude il primo caso d'uso della baseline: il CMO
qualifica, il CTO stima, il CFO guarda il margine.

## Prompt ottimizzati

### Prompt 1 — Parere del CFO sull'offerta

Origine: richiesta del proprietario del 20/11/2026 («Ok, continuiamo», scelto «Commento del CFO»). La baseline
(sezione 17, UC 01: «il CFO verifica costi diretti, margine e ipotesi») e la regola 1. Il progetto di dettaglio lo ha
scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi il parere del CFO sull'offerta di una trattativa, chiesto a mano dal proprietario. Nessuna chiamata vera.

1. Compito nuovo del CFO su una trattativa, dati riservati (solo modelli locali o europei, salvo forzatura), risposta
   strutturata, mai pianificabile. Stessa strada dei rapporti: preflight, coda, porta dei modelli, tetto di spesa,
   nessun secondo tentativo.
2. Dati preparati dal codice. Il margine dell'ultima versione, come lo calcola il codice: totali, costo, margine,
   percentuali, soglia e base. La stima usata, cioè fasi, giornate, rischi, ipotesi e sicurezza. Le voci con tipo,
   quantità e importi. Per il cliente, solo i conteggi e le somme dello scaduto. Mai nomi, email, partite IVA o testi
   liberi del cliente. Se il margine dell'ultima versione non si calcola, il parere non parte e se ne dice il motivo.
3. Risposta: sintesi, valutazione da un elenco chiuso (nessun rilievo, rilievi, rilievi gravi), rilievi per argomento,
   domande al proprietario e suggerimenti. I controlli del codice segnalano come errori gravi i numeri che non sono nei
   dati (quindi niente prezzi o margini nuovi) e le azioni dichiarate come fatte.
4. Nella scheda della trattativa, sotto il margine, la sezione «Parere del CFO»: richiesta con la conferma (modello,
   regione, dati, costo massimo), parere come testo semplice con l'avvertenza e i controlli. Un richiamo non bloccante
   in «Prepara l'invio».

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · L'ultimo pezzo del primo caso d'uso: CMO, CTO e ora il CFO.
- **1:00–3:00** · I numeri li fa il codice: il CFO riceve il margine già calcolato e non lo ricalcola.
- **3:00–4:30** · Che cosa parte: margine, stima, voci, scaduto del cliente come somme. Niente nomi.
- **4:30–6:00** · La risposta, cioè valutazione, rilievi e domande. Un numero inventato è un errore grave.
- **6:00–9:00** · Nel browser: «Chiedi il parere al CFO», la conferma, il parere sotto la tabella del margine, il
  richiamo prima dell'invio.
- **9:00–10:00** · Che cosa resta: l'offerta in PDF, IVA e sconti.

## Testo completo

Il primo caso d'uso della baseline ha tre agenti: il CMO qualifica, il CTO stima e il CFO guarda il margine. Il CMO e il
CTO li abbiamo già. Oggi tocca al CFO.

Una premessa conta più di tutto: il margine non lo calcola il CFO. Lo calcola il codice, dalle giornate del CTO per il
costo giornaliero dichiarato dal proprietario, sulle sole righe di lavoro. Il CFO riceve quel risultato già fatto e ci
ragiona sopra: se il margine regge, se le ipotesi della stima sono deboli, se c'è lavoro che nessuna voce copre.

Che cosa parte? Il margine dell'ultima versione con tutti i suoi numeri, la stima usata, le voci con il tipo e gli
importi. Del cliente, solo quanto deve e da quanto tempo, come somme e conteggi. Nessun nome, nessuna email, nessuna
partita IVA. Sono dati riservati, quindi vanno a un modello locale o europeo. Se il margine non si calcola, per esempio
perché manca la stima, il parere non parte e la pagina dice il perché.

Il CFO risponde con una valutazione scelta da un elenco chiuso: nessun rilievo, rilievi o rilievi gravi. Poi i rilievi
per argomento, le domande al proprietario e i suggerimenti. Il codice controlla ogni numero: se nella risposta compare
una cifra che non era nei dati, come un prezzo nuovo o un margine diverso, è un errore grave. Lo stesso vale se il
modello scrive di aver già fatto qualcosa.

Nel browser, sotto la tabella del margine, c'è «Chiedi il parere al CFO». La conferma dice modello, regione, dati e
costo massimo. Il parere arriva come testo semplice, con l'avvertenza e l'esito dei controlli. Quando si prepara
l'invio dell'offerta, un richiamo ricorda l'ultimo parere. Non blocca nulla: la decisione resta del proprietario.

Che cosa resta? L'offerta in PDF da allegare all'email, e IVA e sconti nelle voci.
