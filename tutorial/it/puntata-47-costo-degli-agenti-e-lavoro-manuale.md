# Puntata 47 — Quanto costa un agente rispetto al lavoro fatto a mano

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata sappiamo quanto costa ogni risultato degli agenti e possiamo confrontarlo con lo stesso lavoro
fatto a mano. Il proprietario giudica i rapporti degli agenti (accettato, da rifare, scartato) e dichiara quanto tempo
gli costerebbe fare lo stesso lavoro da solo. Il codice fa i conti e dice quando i dati non bastano. Nessun modello
entra in questo calcolo.

## Prompt ottimizzati

### Prompt 1 — Costo per risultato accettato e confronto con il lavoro manuale

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Costo agenti vs lavoro manuale»).
Riferimenti nella baseline:
- sezione 26, indicatori «Cost per accepted task», «Task success rate», «Rework rate» e «Human intervention rate»;
- regole di calcolo: costo unitario «non determinabile» senza risultati accettati, nessuna percentuale senza denominatore,
  tempo umano mostrato a parte;
- Sprint 4: «costo per task confrontato con la baseline manuale»;
- Sprint 0: la baseline manuale comprende preparazione, revisione e rilavorazione.

Valgono le regole 1 e 11. Il progetto di dettaglio lo ha scritto l'assistente. Esegue un agente con il modello Opus 5.5.

```text
Misura quanto costano i risultati degli agenti e confrontali con il lavoro manuale. Nessun modello, nessuna chiamata
vera: solo letture e calcoli del codice.

1. Giudizio del proprietario su ogni rapporto completato: accettato, da rifare o scartato, con una nota facoltativa.
   Il giudizio si può cambiare, ma la storia resta: sola aggiunta, vale l'ultimo. Nessun agente può giudicare.
2. Riferimento manuale per compito, dichiarato dal proprietario:
   - minuti per risultato, compresi preparazione, revisione e rilavorazione;
   - costo orario facoltativo;
   - descrizione del campione e motivo.
   Il riferimento ha versioni in sola aggiunta e nessun valore proposto.
3. Indicatori per compito e per periodo (mese o anno, nel fuso di Roma):
   - rapporti chiesti, completati e giudicati;
   - tasso di accettazione e tasso di rilavorazione;
   - costo addebitato e prenotato;
   - costo per risultato accettato;
   - costo manuale equivalente e differenza stimata.
   Sotto il campione minimo, senza accettati o senza riferimento, il valore è nullo con il motivo, mai zero.
   I tempi del proprietario restano a parte, in minuti, mai sommati ai costi.
4. Interfaccia:
   - pagina dei costi nei rapporti, con periodo e tabella per compito;
   - modulo del riferimento manuale, con conferma;
   - pulsanti del giudizio nella scheda di ogni rapporto completato.
   Nessuna parola come «risparmio» senza il riferimento e il campione che la reggono.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Gli agenti costano poco a chiamata. Ma quanto costa un risultato che serve davvero?
- **1:00–3:00** · Il giudizio del proprietario: accettato, da rifare, scartato.
- **3:00–5:00** · Il riferimento manuale: quanti minuti costerebbe farlo da soli.
- **5:00–7:00** · I conti del codice: costo per accettato, tassi, differenza stimata, e quando i dati non bastano.
- **7:00–9:30** · Nel browser: giudicare un rapporto, dichiarare il riferimento, leggere la pagina dei costi.
- **9:30–10:00** · Misurare prima di dire che conviene.

## Testo completo

Ogni chiamata a un modello costa pochi centesimi, e il sistema li registra già. Ma un rapporto che non serve, o che va
rifatto, costa comunque. La domanda giusta è un'altra: quanto costa un risultato che il proprietario accetta davvero? E
quanto costerebbe farlo a mano?

Per saperlo servono due cose che solo il proprietario può dare. La prima è il giudizio: per ogni rapporto completato
dice se è accettato, se va rifatto o se lo scarta. Può cambiare idea, ma la storia resta. Nessun agente giudica il
proprio lavoro.

La seconda è il riferimento manuale. Per ogni compito il proprietario dichiara quanti minuti gli costerebbe fare lo
stesso lavoro da solo, contando preparazione, revisione e rilavorazione. Può aggiungere un costo orario e descrive su
quale campione ha misurato. Nessun valore è proposto dal sistema.

Con questi dati il codice fa i conti per compito e per periodo: quanti rapporti sono stati chiesti, completati e
giudicati, quanti accettati e quanti da rifare. Calcola il costo addebitato e quello per risultato accettato, il costo
manuale equivalente e la differenza.

Quando i dati non bastano lo dice: con pochi giudizi, senza accettati o senza riferimento il valore è assente, con il
motivo. Mai zero, mai una percentuale senza il suo denominatore. E il tempo del proprietario resta a parte, in minuti.

Nel browser giudichiamo un rapporto, dichiariamo il riferimento di un compito e apriamo la pagina dei costi. La regola è
semplice: prima si misura, poi si dice se conviene.
