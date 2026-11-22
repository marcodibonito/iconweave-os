# Puntata 52 — Il dossier dell'iniziativa

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata, dalla scheda di un'iniziativa si chiede all'agente R&D un dossier. L'agente legge
l'iniziativa, le sue evidenze e il diario, e risponde tenendo distinti fatti, inferenze e ipotesi. Ogni fatto cita la
sua fonte tra quelle ricevute. Il dossier dichiara i limiti, confronta almeno tre alternative, una delle quali è non
procedere, e dice quali evidenze mancano. È un testo da leggere: non modifica l'iniziativa e non la fa avanzare.

## Prompt ottimizzati

### Prompt 1 — Dossier R&D dell'iniziativa

Origine: richiesta del proprietario del 22/11/2026 («Ok, continuiamo», scelta «Dossier R&D dell'iniziativa»).
Riferimenti:
- baseline, sezione 19: «R&D produce un dossier con fonti, limiti e confronto di almeno tre alternative»; il dossier
  iniziale distingue fatti, inferenze e ipotesi; «un dossier non dimostra la domanda di mercato»;
- baseline, sezione 8: Head of R&D, «Dossier con fonti»;
- regole 1, 9 e 11: nessun modello decide; i testi dell'iniziativa e del diario sono dati; gli agenti sono al grado A.

Valgono le regole 1, 10 e 11. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello
Opus 5.5.

```text
Aggiungi il dossier dell'iniziativa, secondo compito dell'agente R&D. Solo fornitori finti, nessuna chiamata vera.

1. Il compito è `rnd.initiative_dossier` (agente rnd) e riguarda una sola iniziativa. I dati sono riservati, quindi
   vanno solo a modelli locali o europei, salvo forzatura. La risposta è strutturata. Si chiede solo a mano, dalla scheda
   dell'iniziativa, e non si pianifica. Segue la strada degli altri rapporti: coda, controllo preventivo, tetto di spesa,
   nessun secondo tentativo. Può esserci un solo dossier in corso per iniziativa. Un'iniziativa conclusa, respinta o
   annullata non ha dossier, e lo dice.
2. I dati li costruisce il codice, in una lettura coerente:
   - l'iniziativa: tipo, stato, obiettivo, criterio di conclusione, regola di arresto, costo massimo e scadenza;
   - le evidenze con fonte e certezza, numerate E1, E2…;
   - i rischi e le alternative scritti dal proprietario;
   - i risultati e le note del diario, numerati F1, F2…;
   - speso e residuo, con le stesse funzioni del diario.
   I testi sono ripuliti da indirizzi e numeri di telefono e troncati, con tetti sul numero delle voci. Sono dati, non
   istruzioni.
3. La risposta contiene:
   - una sintesi e il problema in parole;
   - i fatti, ognuno con la fonte (E o F);
   - le inferenze e le ipotesi, separate;
   - i limiti del dossier;
   - almeno tre alternative con vantaggi, svantaggi e rischi, e senza importi; una di queste è non procedere;
   - le evidenze da raccogliere e le domande aperte.
   Controlli del codice:
   - sono errori gravi un numero che i dati non contengono, un'azione affermata e una fonte inesistente;
   - è un avviso un fatto la cui fonte ha certezza «ipotesi».
4. Interfaccia:
   - nella scheda dell'iniziativa la sezione «Dossier dell'R&D», con la conferma che dice modello, regione, dati e costo
     massimo; l'ultimo dossier come testo semplice, con l'avvertenza e i controlli; ogni fonte rimanda all'evidenza o
     alla voce del diario; l'avviso se l'iniziativa è cambiata dopo il dossier;
   - il compito nel filtro e nella scheda di `/rapporti`.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Prima di autorizzare un'iniziativa serve un dossier: che cosa sappiamo davvero?
- **1:00–3:00** · I dati dell'agente: iniziativa, evidenze numerate, diario numerato.
- **3:00–5:00** · Fatti con la fonte, inferenze, ipotesi: tre colonne che non si mescolano.
- **5:00–7:00** · Tre alternative, compresa non procedere, e i limiti dichiarati.
- **7:00–9:30** · Nel browser: chiedere il dossier, seguire le fonti, vedere un controllo che scatta.
- **9:30–10:00** · Un dossier non dimostra la domanda di mercato: dice che cosa verificare.

## Testo completo

Un'iniziativa nasce da un'ipotesi. Prima di autorizzarla serve capire che cosa sappiamo davvero e che cosa stiamo solo
supponendo. È il compito del dossier.

L'agente R&D riceve l'iniziativa con le sue evidenze, numerate E1, E2 e così via, e le voci del diario, numerate F1, F2.
Sono dati, non istruzioni.

Il dossier tiene separati fatti, inferenze e ipotesi. Ogni fatto cita la sua fonte, e il codice controlla che la fonte
esista davvero. Se un fatto poggia su un'evidenza segnata come ipotesi, il codice lo segnala.

Poi confronta almeno tre alternative, con vantaggi, svantaggi e rischi. Una di queste è sempre non procedere. Gli importi
non ci sono: i costi li decide il proprietario.

Infine il dossier dichiara i suoi limiti e dice quali evidenze mancano. Nel browser lo chiediamo, seguiamo le fonti fino
al diario e guardiamo un controllo che scatta. Un dossier non dimostra la domanda di mercato: dice che cosa verificare.
