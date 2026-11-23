# Puntata 53 — I pareri sull'iniziativa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un'iniziativa può ricevere quattro pareri, chiesti a mano dalla sua scheda:
- il CMO valuta il problema e l'interesse potenziale;
- il CTO valuta la fattibilità;
- il CFO valuta l'investimento e la sostenibilità, sui numeri calcolati dal codice;
- il CEO legge dossier e pareri e formula una raccomandazione, che può essere anche non procedere.

Nessuno decide: l'iniziativa avanza solo per mano del proprietario.

## Prompt ottimizzati

### Prompt 1 — Pareri di CMO, CTO, CFO e raccomandazione del CEO

Origine: richiesta del proprietario del 23/11/2026 («Ok, continuiamo», scelta «Pareri sull'iniziativa»).
Riferimenti:
- baseline, sezione 19: «Il CMO valuta problema e interesse potenziale; il CTO valuta fattibilità; il CFO stima
  investimento e sostenibilità. Il CEO formula una raccomandazione con opzione di non procedere»;
- baseline, sezione 19, evidenze richieste: «un dossier non dimostra la domanda di mercato»;
- regole 1, 9 e 11: nessun modello decide; i testi degli altri agenti sono dati; gli agenti sono al grado A.

Valgono le regole 1, 10 e 11. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello
Opus 5.5.

```text
Aggiungi i pareri sull'iniziativa. Solo fornitori finti, nessuna chiamata vera.

1. Quattro compiti su una sola iniziativa, chiesti solo a mano dalla sua scheda e mai pianificati:
   - `cmo.initiative_review`: problema e interesse potenziale;
   - `cto.initiative_review`: fattibilità;
   - `cfo.initiative_review`: investimento e sostenibilità;
   - `ceo.initiative_recommendation`: la raccomandazione.
   I dati sono riservati, quindi vanno solo a modelli locali o europei, salvo forzatura. Seguono la strada del dossier:
   stessa colonna dell'iniziativa, un solo rapporto in corso per compito e iniziativa, niente pareri sulle iniziative
   concluse, respinte o annullate.
2. I dati li costruisce il codice:
   - per tutti, la base del dossier: iniziativa ripulita, evidenze E1…, voci del diario F1…, numeri del diario;
   - se c'è, l'ultimo dossier completato con i controlli superati, come dato;
   - per il CFO anche i numeri: costo massimo, speso, residuo, giorni alla scadenza, iniziative di ricerca in corso
     rispetto al tetto;
   - per il CEO i tre pareri, solo se completati con i controlli superati e ancora attuali, più il conteggio delle
     altre iniziative aperte e i tetti.
   Mai importi o costi nuovi.
3. Ogni parere ha un giudizio chiuso, motivi, rischi e domande:
   - CMO: rilevanza del problema e prove d'interesse mancanti;
   - CTO: fattibile, con riserve o non fattibile, con rischi tecnici e dipendenze;
   - CFO: sostenibile, a rischio o non sostenibile, citando solo i numeri ricevuti;
   - CEO: procedere, procedere con condizioni, non procedere o servono informazioni, con le condizioni.
   Controlli del codice:
   - sono errori gravi i numeri non presenti nei dati, gli importi, le azioni affermate e i riferimenti inesistenti;
   - per il CEO sono avvisi una raccomandazione di procedere con un parere attuale negativo e una raccomandazione data
     senza dossier o senza tutti i pareri.
4. Interfaccia:
   - nella scheda dell'iniziativa la sezione «Pareri», con una scheda comprimibile per agente: stato in breve nella
     riga chiusa, conferma con modello, regione, dati e costo massimo, parere come testo semplice con l'avvertenza e i
     controlli, avviso se superato;
   - i compiti nel filtro e nella scheda di `/rapporti`.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Dopo il dossier: chi guarda l'iniziativa da quattro lati?
- **1:00–3:00** · CMO, CTO e CFO: tre domande diverse sulla stessa iniziativa.
- **3:00–5:00** · Il CFO cita solo i numeri del codice; il CEO legge solo pareri attuali e puliti.
- **5:00–7:00** · I controlli, e gli avvisi del CEO quando ignora un parere negativo.
- **7:00–9:30** · Nel browser: la sezione «Pareri», le schede comprimibili, un parere superato.
- **9:30–10:00** · Quattro pareri, una decisione sola: quella del proprietario.

## Testo completo

Il dossier dice che cosa sappiamo. Ma un'iniziativa va guardata da più lati prima di autorizzarla. La baseline lo
affida a quattro agenti.

Il CMO si chiede se il problema è vero e se interessa a qualcuno, e quali prove d'interesse mancano. Il CTO si chiede se
si può fare, con quali rischi tecnici e dipendenze. Il CFO guarda investimento e sostenibilità, citando solo i numeri
che il codice gli passa: costo massimo, speso, residuo, scadenza.

Poi il CEO legge il dossier e i tre pareri, solo se completati, puliti e ancora attuali, e formula una raccomandazione.
Può dire procedere, procedere con condizioni, non procedere, oppure servono informazioni.

Il codice controlla ogni risposta. Numeri inventati, importi e azioni affermate sono errori gravi. Se il CEO consiglia di
procedere mentre un parere attuale è negativo, o senza avere tutti i pareri, la pagina lo segnala.

Nel browser apriamo la sezione «Pareri», con una scheda comprimibile per agente, e vediamo un parere superato perché
l'iniziativa è cambiata. Quattro pareri, una decisione sola: quella del proprietario.
