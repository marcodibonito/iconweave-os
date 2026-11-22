# Puntata 51 — La rassegna settimanale della ricerca

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'agente R&D ha il suo primo compito: una rassegna settimanale delle iniziative. Legge le
iniziative aperte e il diario degli ultimi sette giorni, cioè note, risultati con il grado di certezza e spese. I totali
li calcola il codice. L'agente scrive che cosa è avanzato, che cosa è fermo, quali ipotesi restano da verificare e dove
la regola di arresto è vicina. Osserva e suggerisce: non crea, non autorizza e non chiude iniziative. Si chiede a mano
oppure si pianifica il lunedì, come dice la baseline.

## Prompt ottimizzati

### Prompt 1 — Rassegna settimanale della ricerca

Origine: richiesta del proprietario del 22/11/2026 («Ok, continuiamo», scelta «Ricerca settimanale R&D»).
Riferimenti:
- baseline, sezione 8: Head of R&D, «Lunedì e incarichi del CEO», risultati «ipotesi validate ed esperimenti
  conclusi»;
- baseline, sezione 19: il dossier distingue fatti, inferenze e ipotesi; il sistema interrompe nuove attività al
  raggiungimento dei limiti;
- baseline, sezione 31: Sprint 5, «Ricerca settimanale»;
- regole 1, 9 e 11: nessun modello decide; il testo del diario e del modello è un dato; gli agenti sono al grado A.

Valgono le regole 1, 10 e 11. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello
Opus 5.5.

```text
Aggiungi la rassegna settimanale della ricerca, primo compito dell'agente R&D. Solo fornitori finti, nessuna chiamata
vera.

1. Il compito è `rnd.weekly_review` (agente rnd). I dati sono riservati, quindi vanno solo a modelli locali o europei,
   salvo forzatura. La risposta è strutturata. Segue la stessa strada degli altri rapporti: coda, controllo preventivo,
   tetto di spesa, nessun secondo tentativo. Si chiede a mano oppure si pianifica. Il valore proposto è lunedì alle
   09:00, mai applicato da solo.
2. I dati li costruisce il codice, in una lettura coerente:
   - le iniziative aperte (autorizzate, in corso, bloccate, in revisione) e quelle chiuse negli ultimi sette giorni;
   - per ognuna: tipo, stato, obiettivo, criterio di conclusione e regola di arresto, ripuliti da indirizzi e numeri
     di telefono;
   - giorni alla scadenza, costo massimo, speso, residuo e costo superato, con gli stessi numeri del diario;
   - le voci del diario degli ultimi sette giorni: note, risultati con fonte e certezza, spese;
   - i tetti in uso.
   Tetti sul numero di iniziative e di voci, testi troncati. Il testo del diario è un dato, non un'istruzione. Senza
   iniziative da esaminare la rassegna non parte e lo dice.
3. La risposta contiene:
   - una sintesi e uno stato;
   - per ogni iniziativa citata: avanzamento, punti fermi e ipotesi ancora da verificare;
   - i rischi rispetto a scadenza, costo e regola di arresto;
   - domande e suggerimenti, tra cui fermarsi.
   L'agente non decide e non afferma azioni. Controlli del codice: numeri che i dati non contengono e azioni affermate
   sono errori gravi; un'iniziativa oltre il costo o la scadenza non citata tra i rischi è un avviso; un'ipotesi
   presentata come fatto è un avviso.
4. Interfaccia:
   - in `/rapporti` la scheda del compito, con la pianificazione;
   - la scheda del rapporto, con il rimando a ogni iniziativa citata;
   - in `/iniziative` l'ultima rassegna;
   - nella scheda di un'iniziativa quello che l'ultima rassegna dice di lei, come testo semplice con l'avvertenza.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Schede comprimibili nei rapporti

Origine: richiesta del proprietario del 22/11/2026 («inserisci anche nei rapporti la possibilita di fare il
collapsable»), dopo aver visto la pagina `/rapporti` allungarsi con la quarta scheda. Esegue un agente con il modello
Opus 5.5.

```text
In `/rapporti` rendi comprimibile la scheda di ogni compito (briefing, rapporto della sera, rapporto del CTO, rassegna
della ricerca), come i permessi in Impostazioni · Agenti: un `<details>` nativo con la freccia, che si apre e si chiude
dalla tastiera.

1. Da chiusa, la riga dice il nome del compito e lo stato in breve: rapporto in corso, può partire oppure spento, e la
   pianificazione accesa o spenta.
2. All'apertura della pagina le schede sono chiuse. Si apre da sola la scheda di un compito con un rapporto in corso,
   quella dell'anteprima o dell'esito di una pianificazione appena cambiata e quella con una lettura non riuscita.
3. Dentro la scheda nulla cambia: conferma, pianificazione e avvisi restano quelli di prima. L'elenco dei rapporti resta
   sempre aperto.

Verifica: typecheck, build, prove; prova nel browser, anche a 375 px. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il lunedì dell'R&D: chi guarda le iniziative tutte insieme?
- **1:00–3:00** · Che cosa riceve l'agente: iniziative, diario della settimana, numeri calcolati dal codice.
- **3:00–5:00** · Che cosa risponde: avanzamento, ipotesi da verificare, rischi, anche il suggerimento di fermarsi.
- **5:00–7:00** · I controlli: numeri inventati, azioni affermate, rischi taciuti, ipotesi spacciate per fatti.
- **7:00–9:30** · Nel browser: chiedere la rassegna, leggerla, ritrovarla nella scheda dell'iniziativa, pianificarla.
- **9:30–10:00** · Un agente che osserva prima di proporre.

## Testo completo

Le iniziative ora hanno un ciclo, dei tetti e un diario. Ma qualcuno deve guardarle tutte insieme, una volta alla
settimana. La baseline lo affida all'Head of R&D, il lunedì.

L'agente riceve dati costruiti dal codice: le iniziative aperte e quelle chiuse da poco, con obiettivo, scadenza e
regola di arresto, i numeri del diario e le voci della settimana. Il testo del diario è un dato, non un'istruzione.

Risponde con una sintesi e, per ogni iniziativa, con che cosa è avanzato, che cosa è fermo e quali ipotesi restano da
verificare. Segnala i rischi rispetto a scadenza, costo e regola di arresto, e può suggerire di fermarsi. Non decide e
non fa nulla.

Il codice controlla la risposta. Un numero che non c'è nei dati o un'azione affermata sono errori gravi. Un'iniziativa
oltre il costo che la rassegna non cita tra i rischi, o un'ipotesi presentata come fatto, sono avvisi.

Nel browser chiediamo la rassegna, la leggiamo e la ritroviamo nella scheda di ogni iniziativa. Poi la pianifichiamo
per il lunedì. È il primo compito dell'R&D: osserva prima di proporre.
