# Puntata 112 — La richiesta mai partita

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il Tool Gateway distingue, dalla causa dell'errore di rete, una richiesta che non ha mai lasciato
il computer (nome del server non trovato, connessione rifiutata, rete o host irraggiungibile, connessione non stabilita
in tempo) da una partita senza risposta. La prima è un esito certo, «non avvenuta», e si può ritentare con un'azione
logica nuova; la seconda resta incerta, mai reinviata, e si chiude solo con la riconciliazione con prova.

## Prompt ottimizzati

### Prompt 1 — Richiesta mai partita

Origine: database vero letto il 30/12/2026. Il 29/12/2026, quattro minuti dopo l'avvio del worker, l'avviso Telegram di
due collegamenti rifiutati è finito `UNKNOWN` con `TIMEOUT` e va chiuso a mano (Telegram non ha la verifica). Oggi ogni
errore di rete degli invii vale incerto, anche quando la richiesta di sicuro non è partita. Scelto dal proprietario lo
stesso giorno. Baseline sezioni 13, 15 e 24, regole 3, 4, 5 e 10.

```text
I fornitori che scrivono (Telegram `telegram/provider.ts`, invio di Gmail `gmail/send-provider.ts`, scrittura su Fatture
in Cloud `fatture-in-cloud/write-provider.ts`, scritture del calendario `google-calendar/provider.ts`) trasformano ogni
eccezione di `fetch` in `ProviderError('NETWORK' | 'TIMEOUT', …, certain: false)`: il Gateway mette la riga in `UNKNOWN`,
blocca i tentativi e chiede la riconciliazione, anche quando la richiesta non ha mai lasciato il computer.

Con codice deterministico:
- una regola pura unica che, dalla catena delle `cause` e da `AggregateError.errors` (come `databaseUnavailableCode`),
  dice se la richiesta di sicuro NON è partita: risoluzione del nome fallita (`ENOTFOUND`, `EAI_AGAIN`), connessione
  rifiutata o irraggiungibile (`ECONNREFUSED`, `EHOSTUNREACH`, `ENETUNREACH`, `EADDRNOTAVAIL`), connessione non stabilita
  in tempo (`UND_ERR_CONNECT_TIMEOUT`); solo se TUTTI gli errori di un `AggregateError` sono di questo tipo; tutto il
  resto (`ECONNRESET`, `EPIPE`, `UND_ERR_SOCKET`, il nostro timeout, risposta interrotta, codice sconosciuto) resta
  incerto; elenco chiuso con una prova che fallisce se un codice nuovo non è classificato;
- un codice nuovo, `NOT_SENT`, con `certain: true` nei quattro fornitori che scrivono e anche nelle letture; il messaggio
  dice in parole che la richiesta non è partita, senza indirizzo né token; il Gateway la chiude `FAILED` come ogni errore
  certo, consenso L2 non consumato come per gli altri errori certi prima dell'effetto (verifica che cosa fa oggi e dillo);
- il nostro timeout: se scatta prima che la connessione sia stabilita lo si può sapere solo se `fetch` lo dice; non
  dedurlo dai tempi; resta incerto salvo una causa certa;
- reazioni: Telegram ritenta `NOT_SENT` con un messaggio nuovo come `RATE_LIMITED` (attesa breve proposta, al più 3
  tentativi, mai «da riconfigurare»); l'invio di Gmail e la scrittura su Fatture in Cloud mostrano «non avvenuta, si può
  riprovare» e lasciano al proprietario di preparare una nuova azione come oggi per gli altri errori certi; il calendario
  riprova al giro dopo; `NOT_SENT` è neutro per lo stato dei collegamenti e non apre gli avvisi d'errore se non si ripete;
- la riconciliazione e le righe già `UNKNOWN` non cambiano: mai rileggere un esito vecchio con la regola nuova.

Prove deterministiche con `fetch` finti che lanciano gli errori veri di Node (`TypeError('fetch failed')` con `cause`
codificata, `AggregateError` misti): `NOT_SENT` certo solo nei casi elencati, incerto in tutti gli altri; Gateway `FAILED`
e nessun `UNKNOWN`; Telegram ritenta con un'azione nuova e si ferma al terzo; nessun dato sensibile nei messaggi.
Interfaccia: etichette in parole del codice nuovo nel registro, nelle azioni e nelle notifiche.
```

## Scaletta

- 0:00 — Il caso vero del 29/12: un avviso Telegram «esito incerto» quattro minuti dopo l'avvio del worker.
- 1:15 — Perché un esito incerto costa: niente nuovi tentativi, riconciliazione con prova, e Telegram non ha la verifica.
- 2:30 — La domanda giusta: la richiesta è partita oppure no?
- 3:30 — La regola pura: la causa dell'errore, le due liste e il codice sconosciuto che vale incerto.
- 5:00 — Il caso difficile: IPv6 e IPv4 tentati insieme, e il nostro timeout che resta incerto.
- 6:15 — Il codice nuovo `NOT_SENT` nei fornitori, con messaggi senza indirizzo né token.
- 7:15 — Le reazioni: Telegram ritenta con un messaggio nuovo, il calendario riprova al giro dopo, il consenso dell'email.
- 8:30 — La migrazione 0086 e le prove con gli errori veri di Node.
- 9:15 — Che cosa resta incerto, e perché va bene così.

## Testo completo

Il 29 dicembre il worker è ripartito dopo qualche giorno di pausa. Quattro minuti dopo ha provato a mandarmi su Telegram un
avviso: due collegamenti Google rifiutavano le credenziali. Telegram non ha risposto entro dieci secondi, e il sistema ha
fatto quello che gli abbiamo insegnato: ha segnato l'invio come esito incerto.

Un esito incerto non è un dettaglio. Per la regola quattro, una riga incerta del registro blocca i tentativi automatici, e
se ne esce solo con una riconciliazione con prova. Per Telegram non c'è nemmeno una verifica presso il fornitore: il bot
non può rileggere i messaggi che ha mandato. Quindi tocca a me aprire il registro, controllare il telefono e chiudere la
riga a mano.

In quel caso andava bene così: un timeout dopo che la richiesta è partita non dice se il messaggio è arrivato. Ma
guardando il codice ho visto che succedeva lo stesso anche quando la richiesta non era mai partita: il nome del server non
trovato, la connessione rifiutata, la rete assente. In quei casi non c'è nessun dubbio: nessun byte ha lasciato il
computer, quindi nessun effetto è avvenuto.

La puntata di oggi insegna al sistema questa differenza, con una regola pura. Quando `fetch` fallisce, Node non dà un
codice in cima all'errore: dà un `TypeError` con una causa, e la causa può avere a sua volta una causa, oppure essere un
`AggregateError` con dentro più errori. La regola scorre tutta la catena, come facevamo già per il database non
raggiungibile.

Ci sono due elenchi chiusi. Nel primo i codici che dicono che la connessione non si è mai aperta: risoluzione del nome
fallita, connessione rifiutata, rete o host irraggiungibile, indirizzo non disponibile, connessione non stabilita in tempo.
Nel secondo i codici noti che lasciano il dubbio: connessione chiusa a metà, scrittura interrotta, attesa della risposta
scaduta. Ogni codice che non conosciamo vale incerto, e una prova controlla che ogni codice stia in una sola delle due
liste. La regola è certa solo se trova almeno un codice del primo elenco e nessun altro.

Il caso più interessante è quello di IPv6 e IPv4. Node prova tutti e due gli indirizzi, e se falliscono entrambi restituisce
un `AggregateError`. Diciamo «non partita» solo se tutti i tentativi dicono lo stesso: basta un tentativo con la
connessione chiusa a metà per lasciare il dubbio. E il nostro timeout? Resta incerto. Non sappiamo se è scattato prima o
dopo l'apertura della connessione, e non lo deduciamo dai tempi: decide solo la causa vera, se `fetch` la porta.

Quando la regola dice «non partita», i fornitori che scrivono, cioè Telegram, l'invio di Gmail, la scrittura su Fatture in
Cloud e il calendario, rispondono con un codice nuovo, `NOT_SENT`, segnato come certo. Il messaggio dice in parole che la
richiesta non è partita, e non contiene mai indirizzo, host o token: lo provano le prove con un token finto dentro la
causa. Il Tool Gateway non cambia: un errore certo lo chiudeva già come fallito, senza esito incerto.

Poi le reazioni. Telegram tratta `NOT_SENT` come un limite di frequenza: ritenta con un messaggio nuovo, cioè con
un'azione logica nuova, dopo sessanta secondi, al più tre volte, e non dice mai che il bot va riconfigurato. Il calendario
al primo `NOT_SENT` si ferma: senza rete tutte le altre scritture fallirebbero uguali e riempirebbero il registro. La
scadenza torna «da scrivere» e il giro dopo riprova. Per i collegamenti `NOT_SENT` è neutro, perché non dice nulla sulle
credenziali, e le letture pianificate lo riprovano come un errore passeggero.

Un punto da sapere sull'invio di email con il consenso: il consenso si consuma quando l'azione viene prenotata nel
registro, cioè prima della chiamata. Se l'invio risulta non partito, il consenso resta usato, come succede già con gli altri
errori certi. Per riprovare si prepara una nuova email, con un nuovo consenso. Non l'abbiamo cambiato: un consenso vale per
un'azione sola.

Nel database serve una piccola migrazione, la 0086: i codici d'esito delle importazioni, delle letture della posta e delle
sincronizzazioni del calendario hanno un elenco chiuso, e ora comprendono `NOT_SENT`. Nessuna tabella nuova, nessun dato
riscritto. Le righe già incerte restano come sono: non rileggiamo mai un esito vecchio con una regola nuova.

Le prove usano errori costruiti come quelli veri di Node: il `TypeError` con la causa codificata, l'`AggregateError` dei
due indirizzi, i casi misti, l'abort con e senza una causa certa. Su PostgreSQL controlliamo che la riga del registro sia
fallita e mai incerta, che Telegram ritenti e si fermi al terzo tentativo, e che il calendario riprovi con un'azione
nuova.

Resta incerto ciò che deve restare incerto: un timeout, una connessione interrotta, un codice che non conosciamo. Il caso
del 29 dicembre, un timeout dopo dieci secondi, sarebbe ancora incerto anche oggi, e va bene così. Ma la prossima volta che
il Mac si sveglia senza rete, il sistema saprà dire con certezza che nulla è partito, e riproverà da solo.
