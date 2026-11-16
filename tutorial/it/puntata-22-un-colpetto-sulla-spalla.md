# Puntata 22 — Un colpetto sulla spalla

Durata prevista: circa 10 minuti.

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

### Prompt 2 — La pagina delle notifiche

Origine: attività ricavata dalla stessa richiesta del proprietario e da `docs/design/stile-dashboard.md`, dopo la
consegna del Prompt 1. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la pagina delle notifiche: stato del collegamento, preferenze, cosa è partito e cosa no.

Contesto: l'API dice se Telegram è configurato, se l'agente delle notifiche ha il permesso, quali avvisi sono
maturati e che fine hanno fatto, e accetta le preferenze e un avviso di prova. La pagina non invia niente da sé.

Decisioni già prese:
- Una sottopagina delle Impostazioni, accanto alle altre pagine di governo.
- Lo stato detto con onestà, un passo alla volta: bot non configurato, permesso mancante, indirizzo pubblico
  mancante, da riconfigurare, pronto. Per ogni passo che manca, cosa deve fare il proprietario. Mai un valore del
  token o della conversazione.
- Le preferenze: quali dei quattro tipi di avviso, l'orario del silenzio, l'ora del riepilogo. Si salvano sulla
  versione che la pagina ha mostrato.
- «Invia una notifica di prova», spento quando non può funzionare, con il motivo.
- L'elenco degli avvisi con lo stato in parole: in attesa, in silenzio fino al mattino, inviato, esito incerto, non
  inviato e perché, non più necessario.
- La pagina spiega ciò che Telegram non fa: non si approva, non si comanda, il bot non legge.
- Un avviso dall'esito incerto rimanda alla sua riga nel registro, dove si chiude a mano.

Cosa fare:
1. La pagina con stato, preferenze, prova ed elenco.
2. Le etichette del nuovo collegamento nelle pagine di governo e nello stato dei collegamenti.
3. In Home, solo se c'è qualcosa che non va con le notifiche.

Vincoli: nessuno stato ricavato nell'interfaccia; stile e componenti esistenti; leggibile da telefono e da tastiera;
non toccare API, worker o database.

Verifica: typecheck, build e prove; nel browser con il servizio finto: prova inviata, silenzio notturno, permesso
mancante, bot da riconfigurare, esito incerto.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Le approvazioni con una richiesta in attesa da ore | Il sistema aspetta me, e io non lo so |
| 0:50–2:10 | La regola scritta dal primo giorno: Telegram notifica e basta | Il canale più comodo è anche il meno fidato |
| 2:10–3:30 | Le tre domande: quali eventi, quanto dire, quando | Un messaggio su Telegram esce dal sistema |
| 3:30–5:00 | Prompt 1: frasi fisse, soli conteggi, il bot che non ascolta | Avvisare senza dire, avvisare senza obbedire |
| 5:00–6:20 | Mai due volte, e mai un ciclo | Una notifica incerta non può generare una notifica |
| 6:20–7:30 | La revisione: il permesso meno stretto, i segnali mancanti | Due cose piccole, rimandate indietro |
| 7:30–9:10 | Prompt 2: la pagina, i passi, la prova, il silenzio, il bot bloccato | Lo stato detto un passo alla volta |
| 9:10–10:00 | Cosa non è provato: il bot vero | Quattro passi miei per accenderlo |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Questa richiesta di consenso è qui da stamattina. Il sistema ha preparato una email, si è fermato
come doveva, e aspetta. Io non lo sapevo, perché per saperlo devo aprire la dashboard. Un sistema che aspetta il mio
sì deve anche potermi dare un colpetto sulla spalla.

**Una regola antica (0:50–2:10)**

Nel file delle regole, dal primo giorno, c'è una frase: Telegram notifica e basta, nessun comando che approva.

È lì da prima che esistesse una riga di codice, e il motivo è semplice. Un telefono si perde, una chat si legge
sopra la spalla, un messaggio si inoltra. Se da Telegram potessi approvare, chiunque avesse in mano il mio telefono
potrebbe far partire una email a nome mio. Quindi Telegram mi dice che c'è qualcosa. Per decidere devo entrare,
con i due fattori.

**Tre domande (2:10–3:30)**

Quali eventi? Tutti e quattro: una richiesta di consenso, un'azione dall'esito incerto, un collegamento che fallisce,
e un riepilogo al mattino. Quanto deve dire il messaggio? Il minimo: che c'è qualcosa, e dove. Niente nomi, niente
importi. Quando? Subito, ma non di notte.

La seconda è quella che conta. Un messaggio su Telegram esce dal mio sistema e passa da quello di qualcun altro.
«Una richiesta di consenso ti aspetta» non dice niente a nessuno. «Email a Mario Rossi, oggetto: sollecito» dice
troppo.

**Senza dire, senza obbedire (3:30–5:00)**

Nel prompt i testi non sono lasciati al caso: sono frasi fisse, con dentro solo un numero. E c'è una prova che lo
garantisce: riempie il database di nomi e oggetti scritti apposta per infilarsi dove non devono, e controlla che in
nessun messaggio ne compaia uno.

E poi: il bot non ascolta. Non ha comandi, non risponde, non legge quello che gli scrivo. Una volta sola, durante la
configurazione, guarda a quale conversazione deve scrivere. Poi smette.

Ogni messaggio è un'azione come le altre: la valuta il Governor, la porta il Tool Gateway, resta nel registro. Con
una particolarità prevista dall'inizio: quando premo l'arresto di emergenza e tutto si ferma, la notifica è l'unica
cosa che può ancora partire. Per dirmi che si è fermato tutto.

**Mai due volte, mai un ciclo (5:00–6:20)**

Due trappole. La prima: avvisarmi dieci volte della stessa richiesta. Ogni avviso ha una chiave, e il controllo che
li genera gira ogni minuto senza mai ripetersi.

La seconda è più sottile. Se un invio a Telegram resta dall'esito incerto, diventa un'azione da chiarire. E le
azioni da chiarire generano un avviso. Che è un invio a Telegram. L'assistente l'ha vista prima di scrivere una riga:
una notifica incerta non si ripete e non genera a sua volta una notifica.

**La revisione (6:20–7:30)**

Alla consegna, due cose rimandate indietro. Il permesso dell'agente delle notifiche andava concesso senza indicare
una risorsa: meno stretto di tutti gli altri. Ora ha la sua, come la posta e il calendario.

E nel riepilogo del mattino mancavano i segnali del cruscotto, che avevo chiesto. Mancavano per una ragione onesta:
il calcolo stava in un punto che il worker non raggiunge. È stato spostato, senza cambiarne una virgola: le prove del
cruscotto sono passate identiche.

**La pagina (7:30–9:10)**

La pagina delle notifiche dice lo stato un passo alla volta. Bot configurato: fatto, manca, o non ancora noto.
Permesso: manca, ed ecco quale concedere. Indirizzo per i link: manca, i messaggi partono senza.

Premo «Invia una notifica di prova». In partenza, poi inviata. Metto il silenzio adesso: l'avviso successivo dice «in
silenzio fino alle», con l'ora. Faccio finta che io abbia bloccato il bot: la pagina diventa rossa, «il bot va
riconfigurato», e lo dice anche la Home.

**Chiusura (9:10–10:00)**

Tutto questo con un Telegram finto. Sul bot vero non è passato un messaggio. Per accenderlo servono quattro passi
miei: creare il bot, lanciare un comando nel mio terminale, riavviare il worker, concedere il permesso.

Un limite da dire: i link portano alla dashboard, che oggi gira sul mio computer. Dal telefono, fuori casa, non si
aprono. È il prossimo problema, e non è un problema di codice. Ci vediamo alla prossima.
