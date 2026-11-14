# Puntata 14 — Quando il sistema non sa

Durata prevista: circa 10 minuti.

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

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, un'azione «incerta» nel registro, ferma | Il sistema sa di non sapere, ed è un bene |
| 0:50–2:10 | Perché non si riprova: il doppio effetto | Meglio fermi che due volte |
| 2:10–3:30 | Le tre domande e le risposte | Prima la macchina, poi l'uomo, sempre con una prova |
| 3:30–5:00 | Prompt 1: chi può verificare, chi accoda, chi decide | Le credenziali stanno solo nel worker |
| 5:00–6:30 | Nel browser: «Chiudi a mano» spento, la verifica, «non verificabile» | La chiusura a mano va guadagnata |
| 6:30–8:00 | Il modulo della prova: avvenuto con riferimento, non avvenuto con strategia | Una dichiarazione resta scritta |
| 8:00–9:00 | Il caso in cui la verifica trova la prova da sola; le 24 ore | Il caso buono non chiede niente |
| 9:00–10:00 | Cosa resta aperto | Una dichiarazione non è una prova del fornitore |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Guarda questa riga del registro: stato «incerta». Il sistema ha chiamato un servizio esterno e non
ha avuto risposta. L'effetto c'è stato? Non lo sa. E la cosa giusta che fa è dirlo, e fermarsi. Oggi costruiamo la
via d'uscita.

**Perché non si riprova (0:50–2:10)**

La tentazione è riprovare. Ma pensa a un'email a un cliente: se la prima è partita e la risposta si è persa,
riprovare vuol dire mandarla due volte. Per questo la regola, dalla puntata sette, è che un esito incerto blocca.
Non si riprova e non si cambia chiave per aggirare il blocco. Si cerca una prova.

Finora la prova poteva trovarla solo il worker, da solo. Io vedevo la riga e non potevo fare niente.

**Tre domande (2:10–3:30)**

Tre decisioni. In che ordine? Prima la verifica automatica, poi la mano: non voglio dichiarare io ciò che il sistema
può controllare. Posso dichiarare anche che l'effetto non è avvenuto? Sì, ma è la dichiarazione pericolosa: se
sbaglio, il sistema può rifare la cosa. Quindi prova e conferma. E cosa scrivo nella prova? Cosa ho controllato e
dove; se è avvenuto, il riferimento presso il servizio; se non è avvenuto, come evito il doppione.

**Chi fa cosa (3:30–5:00)**

Nel prompt c'è un dettaglio di architettura che conta. Chi verifica presso il fornitore? Il worker, perché le
credenziali le ha solo lui. L'API non le ha e non le deve avere. Quindi il tasto nella dashboard non verifica:
accoda. Il worker verifica e scrive l'esito, sempre, anche quando l'esito è "non ho concluso niente".

Ed è quell'esito scritto che apre la chiusura a mano.

**La chiusura va guadagnata (5:00–6:30)**

Apro la scheda di un'azione incerta. «Chiudi a mano» non c'è: la pagina dice che prima serve la verifica. Premo
«Verifica presso il fornitore». In coda. Pochi secondi dopo: «non verificabile», questo fornitore non sa controllare.
Solo adesso compare il modulo.

**Una dichiarazione resta scritta (6:30–8:00)**

Scelgo «avvenuto» e invio a campi vuoti: due errori, accanto ai campi. Scrivo cosa ho controllato e il riferimento
dell'evento. Conferma. La riga è completata, e sotto c'è la mia prova, con il mio nome e l'ora, mostrata come testo.

Su un'altra riga scelgo «non avvenuto». I campi cambiano: ora mi chiede come evito un secondo effetto. E la conferma
me lo ricorda. In entrambi i casi quella azione non verrà mai rieseguita.

**Il caso buono (8:00–9:00)**

Terza riga: premo verifica e il fornitore risponde che l'evento c'è. La riga passa a completata da sola, con la prova
del servizio. Nessun modulo: quando la macchina sa, l'uomo non dichiara niente.

E in Home, le azioni incerte hanno il loro numero. Quelle ferme da più di un giorno sono in rosso.

**Chiusura (9:00–10:00)**

Cosa resta aperto. La chiusura «non avvenuto» è una mia dichiarazione, non una prova del fornitore: è scritto nel
registro delle decisioni, e andrà nel verbale del gate. Oggi sa verificare solo il calendario. E per le azioni ferme
da un giorno non arriva ancora nessun avviso fuori dalla dashboard.

Nel mio registro, oggi, di azioni incerte non ce n'è nessuna. È una funzione che spero di usare poco. Ci vediamo.
