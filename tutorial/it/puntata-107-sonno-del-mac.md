# Puntata 107 — Il Mac che dorme a metà

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il worker riconosce quando il computer si è addormentato durante un lavoro. Un tentativo
interrotto dal sonno non conta tra i tre ammessi, non manda l'avviso di errore e si riprova quando il computer è
sveglio davvero. I lavori pianificati non partono nei risvegli di pochi secondi.

## Prompt ottimizzati

### Prompt 1 — Letture e sonno del Mac

Origine: richiesta del proprietario («Letture e sonno del Mac», 23/12/2026), dopo aver letto il database vero e il
registro di sonno del Mac (`pmset -g log`). Stamattina la lettura pianificata di Fatture in Cloud è fallita tre volte di
fila con `TIMEOUT`, alle 07:23, alle 08:26 e alle 08:48, ognuna durata dai 5 ai 18 minuti invece dei soliti 4–8 secondi.
Il Mac era a batteria e dormiva: si svegliava per 2–3 secondi ogni 17 minuti circa («DarkWake»), quanto basta al worker
per cominciare una lettura e non per finirla. Al terzo tentativo il turno del mattino si è chiuso e il proprietario ha
ricevuto l'avviso `import_failed`, che era falso: il servizio funzionava. Posta e calendario, più brevi, sono andati bene.
Baseline sezioni 13, 22, 23 e 24, regole 1, 3, 4 e 9.

```text
Il worker gira su un portatile che di notte e a batteria dorme, con risvegli brevissimi del sistema. Oggi un tentativo
pianificato che il sonno interrompe finisce `TIMEOUT` o `NETWORK`, conta tra i tre tentativi del turno e manda l'avviso
di errore.

Fai due cose, con codice deterministico:

1. Presenza del computer. Il worker misura in memoria da quanto è sveglio senza interruzioni: un giro periodico che
   confronta il tempo dell'orologio con un orologio monotono (che sul Mac si ferma durante il sonno) o, in alternativa,
   un buco tra due giri molto più lungo dell'intervallo vuol dire che il computer ha dormito. Una sola regola pura in
   core e un solo oggetto nel worker, riusato dal Notifier al posto della sua misura attuale. Le letture pianificate
   (Fatture in Cloud, posta, calendario), la copia di backup e la prova di ripristino pianificate, la pulizia della
   conservazione, il battito dei compiti e i rapporti pianificati partono solo se il computer è sveglio da almeno una
   soglia proposta (molto più dei pochi secondi di un risveglio del sistema). Le richieste a mano partono sempre.
2. Tentativo interrotto dal sonno. Durante un'esecuzione il worker sa se il computer ha dormito (tempo vero molto più
   lungo del tempo di lavoro, soglia proposta). Se l'esito sarebbe un errore passeggero, l'esecuzione si chiude con un
   codice nuovo che lo dice. Quel codice non conta tra i tentativi del turno, non apre un avviso Telegram e non vale come
   rifiuto del collegamento; il turno si riprova quando il computer è di nuovo sveglio da abbastanza. Un errore certo
   (permesso mancante, credenziali rifiutate) resta quello che è. Vale per importazioni, posta, calendario e backup; mai
   un nuovo tentativo dentro la stessa esecuzione, mai una nuova chiave per un'azione del registro.

Una migrazione ammette il codice nuovo nei CHECK delle esecuzioni e delle notifiche. Le classificazioni esaustive dei
codici (tentativi, rifiuti dei collegamenti, avvisi) lo decidono a compilazione. Prove con l'orologio e la presenza
iniettati: risveglio breve che non fa partire nulla, sonno durante una lettura, errore certo durante un sonno, richiesta a
mano, Notifier. Le pagine delle letture, delle sincronizzazioni e dei backup dicono «Interrotta dal sonno del computer» e
che si riprova da sola; demo in `/anteprima-stile`.
```

## Scaletta

- 0:00 — Il problema: tre letture delle fatture fallite stamattina e un avviso falso.
- 1:15 — Il registro di sonno del Mac: risvegli di due secondi ogni diciassette minuti.
- 2:30 — Come si capisce che il computer ha dormito: il buco fra due campioni.
- 3:45 — I lavori pianificati aspettano tre minuti di veglia vera; quelli a mano no.
- 5:00 — Il codice nuovo «interrotta dal sonno»: non conta, non avvisa, si riprova.
- 6:30 — Che cosa non cambia: errori certi, registro delle azioni, riconciliazione.
- 7:30 — La migrazione 0085 e il backup che si può riprovare lo stesso giorno.
- 8:30 — Le pagine: la pillola neutra e la frase che spiega.
- 9:15 — Punti aperti e valori da confermare.

## Testo completo

Stamattina mi è arrivato un avviso su Telegram: la lettura delle fatture da Fatture in Cloud non è riuscita. L'ho
guardata nel database: tre tentativi, alle sette e ventitré, alle otto e ventisei e alle otto e quarantotto, tutti finiti
con «tempo scaduto». Di solito una lettura dura quattro, otto secondi. Questi sono durati da cinque a diciotto minuti.

Il servizio funzionava. Il problema era il mio Mac. Nel registro di sonno si vede bene: era a batteria, dormiva, e ogni
diciassette minuti circa si svegliava da solo per due o tre secondi, il cosiddetto risveglio scuro. Il worker se ne
accorgeva, vedeva che la lettura del mattino era dovuta e la faceva partire. Poi il computer si riaddormentava, e al
risveglio dopo scattava il tempo massimo. Tre volte così, e il turno si è chiuso: le fatture di oggi non si rileggono più
da sole fino a domani, e io ho ricevuto un allarme che non significava nulla.

In questa puntata il worker impara a riconoscere il sonno del computer.

Primo: come si capisce che ha dormito? Il worker prende un campione dell'ora ogni quindici secondi. Se fra due campioni
passano più di sessanta secondi, il timer non poteva scattare: il computer dormiva. Ho controllato anche l'orologio
monotono di Node: su questo Mac avanza anche durante il sonno, quindi da solo non basta. La regola che conta è il buco fra
i campioni; lo scarto fra i due orologi resta come seconda rete.

Secondo: i lavori pianificati partono solo quando il computer è sveglio da almeno tre minuti. Un risveglio scuro dura due
secondi, quindi non fa partire più nulla: niente letture, niente backup, niente pulizia, niente battito, niente rapporti
pianificati. Se invece clicco io «Importa ora» o «Copia adesso», il lavoro parte sempre.

Terzo: se un'esecuzione finisce con un errore passeggero, come il tempo scaduto o la rete, e nel frattempo il computer ha
dormito, l'esecuzione si chiude con un codice nuovo: interrotta dal sonno. Questo codice non conta tra i tre tentativi,
non manda l'avviso e non dice che il collegamento è da rinnovare. Il turno si riprova appena il computer è sveglio davvero.

Che cosa non cambia: un errore certo resta quello che è. Se Google rifiuta le credenziali durante un sonno, resta un
rifiuto, e l'avviso arriva. E il registro delle azioni non cambia strada: un esito incerto resta incerto e si riconcilia
con la prova, mai una chiave nuova.

La migrazione 0085 ammette il codice nuovo nelle quattro tabelle delle esecuzioni e rifà l'indice dei backup pianificati,
così una copia interrotta dal sonno si può riprovare lo stesso giorno.

Nelle pagine delle importazioni, delle letture della posta, delle sincronizzazioni e dei backup c'è una pillola neutra,
«Interrotta dal sonno», e una frase che spiega che si riprova da sola.

Restano punti aperti: un sonno così lungo da far scadere il lease conta ancora come un tentativo, e dopo ogni riavvio del
worker si aspettano tre minuti. I tre minuti e i sessanta secondi sono valori proposti, da confermare.
