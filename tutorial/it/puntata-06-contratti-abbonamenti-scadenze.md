# Puntata 6 — Contratti, abbonamenti e scadenze

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il proprietario registra contratti, abbonamenti venduti e acquistati e F24, e trova in un
solo scadenzario tutto ciò che sta per scadere, generato dai dati e non inserito a mano.

## Prompt ottimizzati

### Prompt 1 — L'API di contratti, abbonamenti, scadenze e F24

Origine: attività ricavata dal passo 3 dell'ordine di sviluppo in `CLAUDE.md`, dalla sezione 36 della baseline e da
`docs/proposta-dati-contabile-crm.md`, dopo il via libera del proprietario. Eseguito da un agente con il modello
Opus 5.5.

```text
Costruisci l'API per contratti, abbonamenti, F24 e scadenzario, inseriti a mano dal proprietario.

Contesto: le tabelle esistono già, con i vincoli e l'isolamento tra aziende. L'API di clienti, fornitori e CRM è il
modello da seguire per struttura, errori e prove. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese:
- Lo scadenzario non si compila a mano: le scadenze nascono dai record, con regole deterministiche, nella stessa
  transazione che scrive il record. Nessun modello AI decide una data o un importo.
- Rifare la stessa operazione non crea doppioni: la generazione è ripetibile.
- Una scadenza non si chiude da sola quando la data passa. Si chiude con un'evidenza, e resta scritto chi l'ha
  chiusa. "In scadenza" e "scaduta" si calcolano dalla data, non si salvano.
- Il sistema ricorda, non esegue: firmare, disdire, pagare restano azioni del proprietario, che qui le registra.
- Un F24 si inserisce con l'importo comunicato dal commercialista; il sistema non calcola tasse. Risulta pagato solo
  con data, quietanza e conferma, e in quel momento la sua scadenza si chiude.
- Gli abbonamenti sono di due versi: venduti a un cliente, con contratto, e acquistati da un fornitore.
- Rinnovare un abbonamento è un'azione esplicita: chiude la scadenza corrente e apre la successiva.
- Niente cancellazioni; l'azienda si ricava sempre dalla sessione.

Cosa fare:
1. Contratti: inserimento, modifica, passaggi di stato; la data di fine o di rinnovo genera la scadenza, con il
   preavviso di disdetta.
2. Abbonamenti: inserimento, modifica, rinnovo, sospensione, disdetta; il prossimo rinnovo genera la scadenza.
3. F24: inserimento, registrazione del pagamento, annullamento.
4. Scadenzario: elenco con filtri (da oggi, in scadenza, scadute, chiuse, per tipo), scadenze manuali, chiusura con
   evidenza, annullamento.
5. Test su PostgreSQL reale, con l'orologio sostituito per provare le date.

Vincoli: test prima del codice; schemi di validazione nel pacchetto condiviso; non toccare l'interfaccia.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale e ogni scelta fatta da solo.
```

### Prompt 2 — L'interfaccia di contratti, abbonamenti, F24 e scadenzario

Origine: attività ricavata dal passo 3 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci le pagine di contratti, abbonamenti, F24 e scadenzario.

Contesto: l'API esiste ed è provata; le pagine di clienti, fornitori e CRM sono il modello da seguire per moduli,
errori, componenti e invio dei dati. Leggi `CLAUDE.md` e il documento di stile prima di iniziare.

Decisioni già prese:
- Lo scadenzario è la pagina più importante: a colpo d'occhio si vede cosa è scaduto, cosa scade presto e cosa è
  aperto. Lo stato lo calcola l'API, l'interfaccia lo mostra.
- Da ogni scadenza si arriva al record che l'ha generata.
- Chiudere una scadenza richiede un'evidenza; pagare un F24 richiede data e quietanza. Le azioni che non si possono
  annullare chiedono conferma.
- Le scadenze derivate non si modificano dallo scadenzario: si modifica il record di origine.
- Nessun dato inventato; l'interfaccia non contiene logica di dominio.

Cosa fare:
1. Scadenzario: viste (aperte, in scadenza, scadute, chiuse), filtro per tipo, scadenze manuali, chiusura con
   evidenza.
2. Contratti: elenco, scheda con abbonamenti e scadenze collegate, inserimento, modifica, passaggi di stato.
3. Abbonamenti: venduti e acquistati, con rinnovo, sospensione, ripresa e disdetta.
4. F24: elenco, inserimento, registrazione del pagamento, annullamento.
5. Pagina iniziale: scheda delle scadenze con dati veri e, nel calendario, i giorni con una scadenza.

Vincoli: non cambiare l'API; schermi stretti; accessibile da tastiera.

Verifica: typecheck, build, test; poi un percorso dal vivo su un database di prova: contratto attivo con data di
fine, abbonamento acquistato rinnovato, F24 inserito e pagato, scadenza manuale chiusa.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Clienti e trattative della puntata 5 | Manca il tempo: cosa scade, e quando |
| 1:00–3:00 | Il prompt dell'API: le regole dello scadenzario | Le scadenze nascono dai dati; non si chiudono da sole |
| 3:00–4:30 | Le prove con l'orologio spostato | Come si prova qualcosa che dipende dalla data |
| 4:30–5:30 | Il difetto trovato nei tracciati e la migrazione | Anche un documento rivisto può avere un errore |
| 5:30–6:30 | Il prompt dell'interfaccia | "Registra il pagamento", non "Paga" |
| 6:30–8:30 | Il percorso dal vivo: contratto, abbonamento, F24, scadenzario | Tutto in un posto solo |
| 8:30–9:30 | Le tre domande che l'agente lascia al proprietario | Un agente non decide al posto tuo |
| 9:30–10:00 | Riepilogo e anticipo della puntata 7 | Ora servono i collegamenti esterni, e prima un controllo |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Abbiamo clienti, fornitori e trattative. Manca una dimensione: il tempo. Un contratto finisce, un
abbonamento si rinnova, un F24 va pagato entro una data. Oggi costruiamo lo scadenzario, e la regola è una: non si
compila a mano.

**Le regole dello scadenzario (1:00–3:00)**

Guarda le decisioni nel prompt. La prima: le scadenze nascono dai record. Inserisco un contratto con una data di
fine, e la scadenza esiste. Nessuno la scrive, e nessun modello di intelligenza artificiale decide una data: è
codice, con regole fisse.

La seconda: rifare la stessa operazione non crea doppioni. Sembra un dettaglio, ed è la differenza tra uno
scadenzario affidabile e uno pieno di righe ripetute.

La terza è la mia preferita: una scadenza non si chiude da sola. Quando la data passa diventa "scaduta" e resta lì.
Per chiuderla serve un'evidenza: una quietanza, un rinnovo firmato. E resta scritto chi l'ha chiusa.

La quarta: il sistema ricorda, non esegue. Non paga un F24 e non disdice un abbonamento. Registra che l'ho fatto io.

**Provare il tempo (3:00–4:30)**

Come si prova una regola che dipende dalla data di oggi? Non aspettando. Nelle prove l'orologio è un pezzo
sostituibile: lo si sposta in avanti e si guarda cosa succede.

Così l'agente ha provato una scadenza che diventa "in scadenza", poi "scaduta", senza mai chiudersi. E i casi che
di solito si dimenticano: un abbonamento mensile che parte il trentuno gennaio si rinnova a fine febbraio, poi
torna al trentuno marzo. Uno annuale nato il ventinove febbraio si rinnova il ventotto, finché non torna un anno
bisestile.

**Un errore nei tracciati (4:30–5:30)**

Durante il lavoro l'agente ha trovato un difetto nel disegno delle tabelle, che pure avevamo rivisto. Se spostavo la
data di fine di un contratto e poi la riportavo al valore di prima, il database rifiutava: la regola contro i
doppioni contava anche le scadenze annullate.

Lo ha corretto con una migrazione, con il suo test, e lo ha scritto nel resoconto. Poi il documento è stato
aggiornato. Un documento rivisto non è un documento infallibile: per questo esistono le prove.

**L'interfaccia (5:30–6:30)**

Per le pagine c'è una decisione sulle parole. Il pulsante non dice "Paga": dice "Registra il pagamento". Sembra
pignoleria. Ma un pulsante "Paga" promette qualcosa che il sistema non fa e non deve fare. Le parole
dell'interfaccia dicono cosa succede davvero.

**Il percorso dal vivo (6:30–8:30)**

Proviamolo. Creo un contratto in bozza: nessuna scadenza. Registro la firma: il contratto diventa attivo e compare
la scadenza della sua data di fine. Sposto la data: la vecchia scadenza risulta annullata, quella nuova è una sola.

Inserisco un abbonamento acquistato, annuale: quello del programma di fatturazione. Provo a rinnovarlo senza dire
perché: "campo obbligatorio". Indico l'evidenza: la scadenza di quest'anno si chiude, quella dell'anno prossimo si
apre.

Inserisco un F24. Provo a registrare il pagamento senza quietanza: rifiutato. Con la quietanza: pagato, e la
scadenza si chiude nello stesso momento.

Ora lo scadenzario. In alto tre numeri: scadute, in scadenza, aperte. Le scadute sono in testa, e dicono da quanti
giorni. Da ogni riga si arriva al record che l'ha generata. E nella pagina iniziale il calendario segna i giorni con
una scadenza.

**Tre domande per il proprietario (8:30–9:30)**

In fondo al resoconto l'agente lascia tre questioni. Se cesso un contratto, i suoi abbonamenti restano attivi: è
giusto? Non esistono contratti con i fornitori: servono? E la specifica chiede lo storico di ogni modifica, ma le
tabelle non hanno dove scriverlo.

Non ha deciso lui. Sono scelte sul funzionamento dell'azienda, e spettano a chi la guida. Un agente che decidesse da
solo queste cose sarebbe più veloce e meno affidabile.

**Chiusura (9:30–10:00)**

Ricapitoliamo: contratti, abbonamenti, F24 e uno scadenzario che si riempie da solo e non dimentica. Finora tutto è
inserito a mano. Nella prossima puntata prepariamo il passaggio obbligato per collegare il mondo esterno: fatture,
posta e calendario. A presto.
