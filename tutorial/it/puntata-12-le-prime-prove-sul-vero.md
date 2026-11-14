# Puntata 12 — Le prime prove sul vero

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata posta e calendario hanno parlato per la prima volta con i servizi veri, e i difetti che le
prove con i servizi finti non potevano vedere sono corretti, ognuno con la sua prova.

## Prompt ottimizzati

### Prompt 1 — La ricerca senza risultati e il perché degli scarti

Origine: prima lettura reale della casella avviata dal proprietario il 14/11/2026 ("ho concesso i permessi e avviato
sincronizzazione e lettura"); difetto diagnosticato in revisione dal registro di audit. Eseguito da un agente con il
modello Opus 5.5.

```text
Correggi la lettura della posta: una ricerca senza risultati oggi fa fallire la lettura.

Contesto: alla prima prova sulla casella vera, la lettura dei lead ha letto 48 messaggi e si è chiusa bene. Le tre
letture successive (F24 due volte, lead una volta su una finestra di un giorno) sono fallite in meno di mezzo secondo
con «Risposta di Gmail non leggibile»: una sola richiesta, quella dell'elenco. La differenza tra chi è riuscito e chi
no è che le ricerche fallite non avevano risultati. Ipotesi da cui partire: chiedendo solo alcuni campi, quando non c'è
nulla da restituire Gmail risponde 200 con un corpo vuoto, che non è JSON. Il servizio finto delle prove rispondeva
sempre con un oggetto.

In più: dei 48 messaggi letti, 48 sono stati scartati e nessuno è diventato candidato. Può essere giusto, ma oggi non
si può sapere: dei messaggi scartati resta solo il totale.

Cosa fare:
1. Elenco dei messaggi: una risposta 200 con corpo vuoto è una pagina senza messaggi, non un errore. Vale solo per
   l'elenco: per un messaggio o un allegato il corpo vuoto resta un errore. Chiedi a Gmail anche il campo con la stima
   dei risultati, così la risposta non resta vuota.
2. Quando una risposta non si legge, il messaggio d'errore dice quanti byte aveva, e nient'altro del contenuto.
3. Il servizio finto delle prove impara a rispondere con il corpo vuoto, e le prove coprono: elenco vuoto alla prima
   pagina, lettura dei lead e degli F24 che chiudono bene con zero messaggi, corpo vuoto su un messaggio che resta
   errore.
4. Gli scarti si contano per motivo: a fine lettura un avviso informativo riporta quanti messaggi sono stati scartati
   per ciascun motivo delle regole. Solo numeri: nessun mittente, nessun oggetto. La pagina delle letture lo mostra in
   parole.

Vincoli: prove prima del codice; nessuna chiamata al servizio vero; nessuna modifica allo schema se l'elenco degli
avvisi basta; le regole di scarto non cambiano.

Verifica: typecheck, build, prove e prove su database, con l'esito reale.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, le tre pagine con "mai provato sul vero" | Codice pronto non vuol dire codice provato |
| 0:50–2:20 | Console di Google: progetto, permesso, client; i due comandi di consenso | I segreti si scrivono nel terminale, mai in chat |
| 2:20–3:30 | Impostazioni: i permessi concessi con motivazione ed evidenze | Ogni permesso ha una ragione scritta |
| 3:30–5:10 | Prima lettura della posta: una riuscita, tre fallite; il registro di audit | Il servizio finto rispondeva sempre con qualcosa |
| 5:10–6:30 | Prompt 1, le prove nuove, la lettura che ora chiude bene | Un'ipotesi dichiarata, una correzione che regge comunque |
| 6:30–8:00 | Sincronizza ora: 100 eventi, la ripresa, altri 28; Google Calendar | La prima scrittura, al primo tentativo |
| 8:00–9:10 | Evento cancellato, evento spostato, scadenza chiusa | Fa fede lo scadenzario, e lo dimostra |
| 9:10–10:00 | Cosa resta aperto, cosa viene dopo | Si scrive anche quello che non si sa |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Nelle ultime puntate ho chiuso ogni volta con la stessa frase: questo codice non ha mai parlato con
il servizio vero. Oggi ci parla. Collego la posta e il calendario, lancio le prime esecuzioni e guardiamo insieme cosa
succede. Ti anticipo il risultato: una cosa ha funzionato al primo tentativo, un'altra no.

**Il collegamento (0:50–2:20)**

Prima il lavoro mio, quello che l'assistente non può fare. Nella console di Google creo un progetto, abilito le due
API, aggiungo un permesso per ciascuna: sola lettura per la posta, e per il calendario il permesso che vale solo sui
calendari creati dall'app. Poi creo un client e copio identificativo e segreto nel file delle impostazioni.

Guarda dove li scrivo: nel mio editor, non nella chat. E il consenso lo do con due comandi nel mio terminale. Il
comando scrive il token nel file e non lo mostra. Se un segreto finisce in chat, va cambiato.

**I permessi (2:20–3:30)**

Collegare non basta. Gli agenti non hanno nessun permesso finché non glielo do io. Dalla pagina delle impostazioni
concedo otto permessi: cinque per il calendario, tre per la posta. Per ognuno il sistema chiede una motivazione e le
evidenze, cioè su cosa mi baso. Non è burocrazia: tra sei mesi vorrò sapere perché quel permesso esiste, e sarà
scritto lì, senza possibilità di modificarlo.

**La posta fallisce (3:30–5:10)**

Lancio la lettura della posta. La prima va bene: quarantotto messaggi letti. Le tre successive falliscono in meno di
mezzo secondo, con "risposta di Gmail non leggibile".

L'assistente non tira a indovinare: guarda il registro di audit. Ogni lettura fallita ha fatto una sola richiesta,
l'elenco dei messaggi. E cosa hanno in comune le tre fallite? Cercavano in una finestra dove non c'era niente. Quando
non c'è niente da restituire, Gmail risponde con un corpo vuoto. Il nostro servizio finto, nelle prove, rispondeva
sempre con un oggetto. Più di mille prove verdi, e nessuna poteva vedere questo caso.

**La correzione (5:10–6:30)**

Il prompt dice tre cose. Primo: è un'ipotesi, e lo dichiara, perché nessuno può interrogare Gmail per confermarla.
Quindi la correzione deve reggere in ogni caso. Secondo: il servizio finto impara a rispondere con il corpo vuoto, e
le prove nuove falliscono prima della correzione. Terzo: se una risposta non si legge, l'errore dice quanti caratteri
aveva. Solo il numero, mai il contenuto: la prossima volta sapremo subito dove guardare.

Rilancio: le due letture chiudono bene, con zero messaggi. E zero è la risposta giusta.

**Il calendario scrive (6:30–8:00)**

Ora la parte delicata. Premo "Sincronizza ora". Cento eventi in un minuto, poi il sistema si ferma: è il tetto di
scritture per esecuzione. Accoda da solo la ripresa, che scrive gli altri ventotto e trova i primi cento già a posto.
Centoventotto scadenze, centoventotto eventi, centoventotto azioni nel registro, ognuna approvata dal Governor.

Apro Google Calendar: eventi di giornata intera, nel giorno giusto, senza invitati. La prima scrittura del sistema su
un servizio esterno ha funzionato al primo tentativo. Non è fortuna: è il lavoro delle puntate sette e undici.

**Fa fede lo scadenzario (8:00–9:10)**

Adesso provo a rompere qualcosa. Cancello un evento a mano e sincronizzo: ricompare, ed è segnalato tra le cose da
guardare. Lo sposto a un altro giorno e sincronizzo: torna al suo posto. Chiudo una scadenza nello scadenzario: il suo
evento sparisce. Il calendario è una vista; la verità sta nel sistema.

**Chiusura (9:10–10:00)**

Cosa resta aperto, perché va detto. Dei quarantotto messaggi scartati non so il motivo: il conteggio per motivo è
arrivato dopo. Nessun F24 è stato trovato, e il riconoscimento va ancora tarato su un F24 vero. E il consenso di
Google, così com'è, scade tra sette giorni.

Tutto questo è scritto nel registro delle decisioni, compreso quello che non sappiamo. Con gli otto passi chiusi e
tre servizi collegati, nella prossima puntata torniamo al cuore del sistema: le approvazioni. Ci vediamo.
