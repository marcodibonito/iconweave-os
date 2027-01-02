# Puntata 113 — Il worker fermo

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata l'interfaccia dice quando il worker non lavora: fermo da quando, se si è fermato in modo ordinato
o ha smesso di dare segni di vita, e che cosa resta in attesa finché non riparte. Nessun servizio esterno: lo stato viene
dal database, lo legge l'API, lo mostrano le pagine.

## Prompt ottimizzati

### Prompt 1 — Worker fermo

Origine: database vero letto il 2/1/2027. Il worker si è fermato in modo ordinato l'1/1/2027 alle 01:46 e non è ripartito:
da allora nessuna lettura, copia, avviso né battito, mentre l'interfaccia non lo dice da nessuna parte e Telegram non può
avvisare, perché è il worker a mandarlo. Scelto dal proprietario lo stesso giorno. Baseline sezioni 7, 23, 24 e 25, regole
1, 3, 4 e 9.

```text
`worker_instances` (puntata 65) ha una riga per avvio con avvio, ultimo segno di vita (`last_seen_at`, ogni 15 s) e
arresto ordinato (`stopped_at`). L'API non lo guarda mai: con il worker spento la dashboard sembra a posto, le richieste a
mano restano in coda senza che nessuno lo dica, e l'avviso Telegram non può partire.

Con codice deterministico:
- una regola pura unica, in core, sullo stato del worker dalle righe di `worker_instances` e dall'ora: `running` (un'istanza
  non chiusa con l'ultimo segno di vita entro `WORKER_LOST_AFTER_MS`), `stopped` (l'ultima istanza si è chiusa in modo
  ordinato, da `stopped_at`), `silent` (istanza non chiusa che non dà segni di vita da oltre la soglia: computer
  addormentato o processo caduto, non si distingue e il testo non lo indovina), `never` (nessuna istanza); con da quando,
  versione del codice dell'ultima istanza, quante istanze si sono avviate nelle ultime 24 ore; nessun valore salvato;
- una lettura sola nel database, usata dall'API; la tabella è di sistema, senza `organization_id`: dillo nel codice come
  punto aperto per il SaaS e non esporre l'impronta dell'host né gli identificativi;
- `GET /api/v1/worker/status` sotto `OwnerSessionGuard` con lo stato, da quando, la soglia, e per l'azienda della sessione i
  lavori che aspettano il worker (solo conteggi dalle nostre tabelle: importazioni, letture della posta, sincronizzazioni,
  copie, rapporti in coda; non leggere le tabelle interne di pg-boss); database spento ⇒ 503 come sempre;
- interfaccia: fascia in testa a ogni pagina riservata quando lo stato non è `running` (come quella dell'arresto di
  emergenza, letta a ogni caricamento, una lettura per richiesta con `cache` di React), con da quando in parole, che cosa
  non succede finché è fermo (letture, copie, avvisi Telegram, battito, rapporti, consensi approvati che non partono) e il
  comando da lanciare nel proprio terminale; riga in «Da guardare» della Home; stato in `/impostazioni` nel riepilogo;
  accanto ai pulsanti che accodano un lavoro a mano («Importa ora», «Leggi ora», «Sincronizza ora», «Copia adesso»,
  «Chiedi un rapporto…») una nota che resterà in coda finché il worker non riparte, senza spegnerli; con gli
  aggiornamenti in tempo reale la fascia sparisce da sola quando il worker riparte (un evento di dominio nuovo, argomento
  `worker`, all'avvio e all'arresto, nella stessa transazione, se serve una migrazione);
- nessun avviso Telegram nuovo: il worker fermo non può mandarlo, e dillo nel testo.

Prove deterministiche: la regola su tutti i casi (mai avviato, in funzione, arresto ordinato, silenzioso oltre la soglia e
sul confine, più istanze, orologio indietro), la lettura e l'API su PostgreSQL (conteggi solo dell'azienda della sessione,
altra azienda esclusa), le pagine con i quattro stati, la demo in `/anteprima-stile` anche a 375 px.
```

## Scaletta

- 0:00 — Il caso vero: il worker fermo dall'1 gennaio, e nessuna pagina che lo dica.
- 1:15 — Perché Telegram non può aiutare: l'avviso lo manda proprio il worker.
- 2:15 — Che cosa sappiamo già: una riga per avvio, un segno di vita ogni 15 secondi, l'arresto ordinato.
- 3:15 — La regola pura: in funzione, fermato, silenzioso, mai avviato; e perché il silenzio non si interpreta.
- 4:45 — L'API: stato, da quando e i lavori che aspettano, solo dell'azienda della sessione.
- 6:00 — La fascia in ogni pagina, la riga in Home, la nota accanto ai pulsanti.
- 7:15 — La fascia che sparisce da sola: un evento all'avvio e all'arresto, la migrazione 0087.
- 8:15 — Una prova rotta dal calendario: la validità fissa al 31 dicembre.
- 9:00 — Che cosa resta aperto.

## Testo completo

Il primo gennaio, all'una e quarantasei di notte, il worker si è fermato. In modo ordinato: ha segnato il suo arresto e ha
chiuso le esecuzioni che aveva in mano, come gli abbiamo insegnato. Poi nessuno l'ha fatto ripartire. Per un giorno e mezzo
nessuna lettura della posta, nessuna importazione, nessuna copia notturna, nessun battito dei compiti. E la dashboard
sembrava a posto.

Avremmo potuto mandare un avviso su Telegram, ma c'è un problema: l'avviso lo manda il worker. Un worker fermo non avvisa di
essere fermo. Quindi l'unico posto dove dirlo è l'interfaccia, che legge il database attraverso l'API.

E i dati ci sono già. Dalla puntata sessantacinque ogni avvio del worker scrive una riga: quando è partito, l'ultimo segno
di vita, rinnovato ogni quindici secondi, e l'arresto ordinato, se c'è stato. Nessuno però li leggeva fuori dal worker.

La puntata di oggi aggiunge una regola pura, che guarda quelle righe e l'ora e dice uno di quattro stati. In funzione, se
c'è un'istanza aperta che ha dato segni di vita entro la soglia di un minuto. Fermato, se l'ultima istanza si è chiusa in
modo ordinato. Silenzioso, se l'ultima istanza non si è chiusa ma tace da oltre la soglia. E mai avviato, se non c'è
nessuna riga.

Lo stato silenzioso merita una parola. Può voler dire che il processo è caduto, o che il computer dorme. Dai dati non si
distinguono, e il testo non prova a indovinare: dice che il worker non dà segni di vita da quel momento, e che se il
computer stava dormendo riprenderà da solo al risveglio.

L'API espone lo stato con un indirizzo nuovo, sotto la sessione del proprietario. Oltre allo stato e a da quando, conta i
lavori che stanno aspettando il worker: importazioni, letture della posta, sincronizzazioni, rapporti, copie, pulizie, e i
consensi già approvati che non sono ancora partiti. Solo conteggi, e solo dell'azienda della sessione. Non legge mai le
tabelle interne della coda, e non mostra l'identificativo né l'impronta del computer.

Nell'interfaccia lo stato compare dove serve. Una fascia in cima a ogni pagina riservata, sotto quella dell'arresto di
emergenza, che dice da quando il worker è fermo, che cosa non succede, quali lavori aspettano e quale comando lanciare nel
proprio terminale. Una riga in cima a «Da guardare» in Home e in Impostazioni. E accanto ai pulsanti che accodano un lavoro,
come «Importa ora» o «Copia adesso», una nota: la richiesta resterà in coda finché il worker non riparte. I pulsanti non si
spengono, perché la richiesta è comunque valida.

Per far sparire la fascia da sola quando il worker riparte, serviva un evento. Gli eventi di dominio hanno sempre
un'azienda, e la tabella delle istanze no: il worker serve tutte le aziende. La migrazione zero ottantasette aggiunge
l'argomento worker e un trigger che, all'avvio e all'arresto ordinato, scrive un evento per ogni azienda, nella stessa
transazione. Il battito ogni quindici secondi non genera eventi: sarebbe solo rumore.

Nel rieseguire le prove è saltata fuori una sorpresa: tre prove dell'invio delle offerte fallivano. Non per il codice nuovo,
ma per il calendario. L'offerta di prova era valida fino al trentuno dicembre duemilaventisei, e dal due gennaio quella data
è passata. L'abbiamo spostata molto avanti nel futuro, lasciando com'è la prova che vuole proprio una data scaduta.

Restano aperti due punti. La nota sui lavori in coda non c'è ancora nelle richieste di rapporto delle schede di lead,
trattative e iniziative. E il ritorno dallo stato silenzioso a quello in funzione, dopo un sonno, non scrive nulla, quindi si
vede solo al caricamento successivo. Ma il caso del primo gennaio, un worker fermato e mai ripartito, adesso lo vedi appena
apri la dashboard.
