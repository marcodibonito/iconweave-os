# Puntata 14 — Quando il sistema non sa

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata un'azione rimasta in stato incerto ha una via d'uscita: il proprietario rilancia la verifica
presso il fornitore e, se non basta, chiude il caso a mano con una prova scritta.

## Prompt ottimizzati

### Prompt 1 — La riconciliazione del proprietario

Origine: richiesta del proprietario ("procedi con la riconciliazione manuale del proprietario"), ottimizzata con le
sezioni 13–15 della baseline, con le regole 4 e 7 di `CLAUDE.md` e con le tre risposte del proprietario su ordine,
esiti dichiarabili e prova. Eseguito da un agente con il modello Opus 5.5.

```text
Dai al proprietario il modo di chiudere un'azione rimasta in stato incerto.

Contesto: quando una chiamata a un servizio esterno non restituisce un esito certo, l'azione resta «incerta» nel
registro e nulla la riprova: è la regola che evita il doppio effetto. Oggi esce da quello stato solo se il worker,
durante il suo lavoro, trova da sé la prova presso il fornitore. Il proprietario la vede nel registro ma non può fare
niente. Leggi `CLAUDE.md` (regole 4, 5, 7, 10) e la sezione 14 della baseline prima di iniziare.

Decisioni già prese:
- Prima la verifica automatica: il proprietario la rilancia dalla dashboard. La esegue il worker, perché solo lui ha i
  fornitori e le credenziali; l'API accoda.
- La chiusura a mano si apre solo se l'ultima verifica non ha concluso o se il fornitore non sa verificare.
- A mano si può dichiarare «avvenuto» o «non avvenuto». Serve sempre una descrizione di cosa è stato controllato e
  dove; per «avvenuto» il riferimento dell'effetto presso il servizio; per «non avvenuto» come si evita un secondo
  effetto.
- Qualunque sia l'esito, la stessa azione logica non viene mai rieseguita. Nessuna chiave nuova per aggirare il blocco.
- Decide solo il proprietario, dalla sessione. Ogni passaggio resta nell'audit con chi, quando e la prova.
- Un'azione incerta da oltre 24 ore è segnalata.

Cosa fare:
1. Worker: il lavoro di verifica di una riga del registro, ripetibile, che registra l'esito anche quando non conclude
   o il fornitore non sa verificare.
2. API: avvio della verifica; chiusura a mano con la prova; stato di ciò che è ammesso per ogni riga; conteggio delle
   azioni incerte e di quelle oltre le 24 ore.
3. Dopo una chiusura a mano le funzioni che dipendono da quell'azione riprendono correttamente: la sincronizzazione
   del calendario su quella scadenza e un consenso consumato collegato.
4. Interfaccia: nella scheda dell'azione i due comandi con le spiegazioni, il modulo della prova con conferma, la
   storia delle verifiche; in registro e in Home le azioni incerte in evidenza, con quelle oltre le 24 ore distinte.

Vincoli: prove prima del codice, con gli identificativi T05, T06 e T16 del catalogo; il Governor non si simula; solo
fornitori finti; le transizioni del registro restano quelle imposte nel database; la prova scritta è un dato e si
mostra come testo semplice.

Verifica: typecheck, build, prove e prove su database; prova nel browser del giro completo. Riferisci l'esito reale e
ciò che non è coperto.
```
