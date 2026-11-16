# Puntata 22 — Un colpetto sulla spalla

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata il sistema avvisa il proprietario su Telegram quando qualcosa lo aspetta, senza dire cosa e
senza accettare ordini: un avviso, un link, e basta.

## Prompt ottimizzati

### Prompt 1 — Avvisare senza dire e senza obbedire

Origine: richiesta del proprietario ("procedi con la notifica Telegram"), ottimizzata con le sezioni 12 e 15 della
baseline, con le regole 3, 5, 7, 8 e 12 di `CLAUDE.md` e con le tre risposte del proprietario su eventi, contenuto e
tempi. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci le notifiche Telegram al proprietario: fornitore, database, worker e API.

Contesto: il sistema ha cose che aspettano il proprietario, e oggi le scopre solo aprendo la dashboard: richieste di
consenso, azioni dall'esito incerto, collegamenti che falliscono. L'operazione di notifica è già nel registro delle
operazioni, e l'agente che la esegue esiste, senza permessi. La regola è scritta dal primo giorno: Telegram notifica
e basta.

Decisioni già prese:
- Quattro tipi di avviso: una richiesta di consenso in attesa; un'azione dall'esito incerto, e di nuovo se lo è
  ancora dopo 24 ore; un collegamento che fallisce o l'arresto di emergenza attivato o tolto; un riepilogo al mattino.
- Il messaggio dice solo che c'è qualcosa e dove guardare: frasi fisse, conteggi, un link alla dashboard. Mai un
  nome, un importo, un indirizzo, un oggetto, un testo.
- Subito, raggruppando ciò che arriva in pochi minuti. Dalle 21 alle 7, ora di Roma, tutto aspetta e parte in un
  messaggio solo al mattino. L'arresto di emergenza parte sempre.
- Il bot non ascolta: nessun comando, nessuna risposta, nessun messaggio ricevuto viene letto, tranne una volta,
  durante la configurazione, per sapere a quale conversazione scrivere.
- Ogni invio è un'azione dell'agente delle notifiche, valutata dal Governor e portata dal Tool Gateway. Con l'arresto
  di emergenza attivo è l'unica che passa.
- Non si avvisa due volte per la stessa cosa. Un invio dall'esito incerto non si ripete, e non diventa a sua volta
  un motivo di avviso.
- Il token del bot è un segreto: lo legge solo il worker.

Cosa fare:
1. Il fornitore di Telegram dietro il Tool Gateway e il comando di configurazione.
2. Le regole pure: quali avvisi nascono da quale stato, i testi, il silenzio notturno, il raggruppamento.
3. Il database: gli avvisi con la loro chiave, il loro stato, le preferenze del proprietario.
4. Il worker: il controllo periodico che genera gli avvisi, l'invio, il riepilogo.
5. API: stato del collegamento, preferenze, elenco degli avvisi, un avviso di prova.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; il Governor non si simula; nessun dato del
dominio nei testi; non toccare l'interfaccia.

Verifica: typecheck, build, prove e prove su database; l'elenco di ciò che resta da provare sul bot vero.
```
