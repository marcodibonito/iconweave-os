# Puntata 3 — L'accesso del proprietario

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata solo il proprietario può entrare: l'accesso richiede due fattori, le sessioni vivono sul
server e l'API usa davvero il database.

## Prompt ottimizzati

### Prompt 1 — Collegare le applicazioni al database e costruire l'accesso

Origine: attività ricavata da `docs/progetto-baseline-v3.2.md` (sezioni 12 e 24) e da `docs/DECISIONI.md`
("Ripartenza e stack"), dopo il via libera del proprietario. Eseguito da un agente con il modello Opus 5.5; analisi e
decisioni di progetto prese prima, e riportate nel prompt.

```text
Costruisci l'accesso del proprietario con due fattori e collega API e worker al database.

Contesto: tre applicazioni minime (API NestJS 12, worker, interfaccia Next.js 16) e il pacchetto
`packages/database` con 18 tabelle. Nessuna applicazione usa ancora il database. Leggi `CLAUDE.md` prima di iniziare.

Decisioni già prese, da non rimettere in discussione:
- Due fattori, sempre: un token segreto del proprietario e un codice TOTP a sei cifre da app di autenticazione.
- Sessioni sul server: il cookie contiene un token casuale, nel database c'è solo la sua impronta. Il primo fattore
  apre una sessione in attesa (10 minuti) che non autorizza nulla; il codice la attiva per 12 ore e cambia il token.
- Ogni codice vale una volta sola. Cinque errori bloccano la sessione; dieci errori in quindici minuti fermano ogni
  accesso.
- Se i segreti non sono configurati l'accesso è chiuso, non aperto.
- L'interfaccia non contiene logica: chiede all'API.

Cosa fare:
1. Rendi `packages/database` utilizzabile da API e worker.
2. Aggiungi con una migrazione le tabelle che servono alle sessioni, con i test sui vincoli.
3. Nell'API: accesso, verifica del codice, uscita, stato della sessione, e una protezione riutilizzabile per gli
   indirizzi riservati. Valida le richieste con schemi Zod.
4. Nell'interfaccia: pagina di accesso in due passi, reindirizzamento di chi non è entrato, uscita.
5. Un comando che genera i segreti nel terminale del proprietario e li scrive in `.env`.

Vincoli:
- Nessun segreto nel repository, nei log o nell'output dei comandi. I test usano segreti generati al momento.
- Non eseguire il comando che genera i segreti reali: lo farà il proprietario.
- Test scritti prima del codice. Le prove sull'accesso girano su PostgreSQL reale.

Verifica: typecheck, build, test e test sul database; poi prova l'intero percorso con API e interfaccia avviate.
Riporta l'esito reale di ogni comando e ogni scelta che hai dovuto fare da solo.

Risultato atteso: senza i due fattori non si entra; con i due fattori si entra, si resta dentro e si esce.
```

### Prompt 2 — Correzione dopo la prima prova del proprietario

Origine: errore visto dal proprietario avviando l'interfaccia (pagina di accesso in errore 500). Eseguito da un
agente con il modello Opus 5.5.

```text
Correggi due difetti emersi alla prima prova reale dell'interfaccia.

Cosa è successo: `pnpm dev:web` è partito sulla porta 3002 perché la 3000 era occupata; la pagina `/login` ha
risposto 500 con "fetch failed". L'API non era avviata e la porta 3001, quella predefinita, è occupata da un altro
programma che chiude la connessione.

Difetti:
1. L'interfaccia non legge il file `.env` della radice, a differenza di API e worker: `API_URL` e `PORT` impostati lì
   non hanno effetto.
2. Se l'API non è raggiungibile, le pagine vanno in errore 500 invece di dirlo.

Cosa fare:
1. Fai leggere all'interfaccia il `.env` della radice, in sviluppo e all'avvio in produzione.
2. Quando l'API non risponde, `/login` e la pagina iniziale mostrano un messaggio chiaro in italiano ("servizio non
   raggiungibile") e nessuna pagina va in errore 500. Chi non è entrato non deve mai vedere contenuti riservati.
3. Aggiungi un test per ciascun difetto, visto fallire prima della correzione.

Vincoli: non leggere né stampare i valori segreti di `.env`; non chiudere i programmi che occupano le porte 3000 e
3001; non cambiare la logica di accesso.

Verifica: typecheck, build, test e test sul database; poi avvia la sola interfaccia senza API e mostra che `/login`
risponde senza errore 500.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–1:00 | Il database della puntata 2, aperto a chiunque | Oggi decidiamo chi può entrare |
| 1:00–2:30 | Due ruoli: chi decide e chi scrive il codice | Un modello per l'analisi, un agente per la programmazione |
| 2:30–4:30 | Il prompt: la parte "decisioni già prese" | Le scelte di sicurezza non si delegano |
| 4:30–6:00 | Le tabelle di sessione e la pagina di accesso | Due fattori, sessione in attesa, sessione attiva |
| 6:00–7:30 | Il percorso completo, da fuori a dentro e di nuovo fuori | Senza i due fattori non si entra |
| 7:30–8:30 | La scelta dell'agente sul blocco degli accessi | Un agente può correggere una decisione, se lo dice |
| 8:30–9:30 | La revisione: verifiche rifatte e difetti introdotti apposta | Non fidarsi sulla parola |
| 9:30–10:00 | Riepilogo e anticipo della puntata 4 | Fondamenta finite: arrivano clienti e CRM |

## Testo completo

**Apertura (0:00–1:00)**

Bentornato. Nella scorsa puntata abbiamo creato il database con le tabelle di contabilità e clienti. C'è un problema:
chiunque raggiunga l'applicazione potrebbe leggerle. Oggi costruiamo l'accesso del proprietario, e lo facciamo in un
modo nuovo.

**Due ruoli (1:00–2:30)**

Da questa puntata il lavoro è diviso in due. Un modello fa l'analisi: legge i documenti, prende le decisioni di
progetto e scrive il prompt. Un agente, con un altro modello, scrive il codice e i test. Poi il primo ricontrolla
quello che il secondo ha consegnato.

È la stessa divisione che c'è in un gruppo di lavoro: chi progetta, chi realizza, chi rivede. E vale la stessa
regola: nessuno approva da solo il proprio lavoro.

**Le decisioni già prese (2:30–4:30)**

Guarda il prompt. La parte più lunga non è "cosa fare": è "decisioni già prese, da non rimettere in discussione".

Due fattori, sempre: un token segreto e un codice dall'app di autenticazione. Sessioni sul server: nel cookie c'è un
valore casuale, nel database solo la sua impronta. Il primo fattore apre una sessione in attesa che non autorizza
nulla. Ogni codice vale una volta. Cinque errori bloccano la sessione, dieci fermano ogni accesso. E se i segreti non
sono configurati, l'accesso è chiuso, non aperto.

Perché scriverle io? Perché sulla sicurezza un agente lasciato libero sceglie la strada più comune, non
necessariamente quella giusta per te. Le decisioni le prendi prima, e l'agente le realizza.

C'è anche un vincolo importante: il comando che genera i segreti reali l'agente lo scrive ma non lo esegue. Lo lancio
io, nel mio terminale. I segreti non passano mai dalla conversazione.

**Cosa è stato costruito (4:30–6:00)**

Ecco il risultato. Una nuova migrazione aggiunge tre tabelle: le sessioni, l'ultimo codice usato e il registro degli
errori. L'API ha quattro indirizzi: accesso, verifica del codice, uscita e stato della sessione. E c'è una protezione
riutilizzabile: da oggi basta applicarla a un indirizzo per riservarlo al proprietario.

L'interfaccia ha una pagina di accesso in due passi. Non decide nulla: chiede all'API.

**Il percorso completo (6:00–7:30)**

Proviamolo. Senza sessione, la pagina riservata risponde "non autorizzato". Inserisco il token: la sessione è in
attesa, e la pagina riservata risponde ancora "non autorizzato". Questo è il punto: metà dell'accesso non vale nulla.

Inserisco il codice: ora la sessione è attiva e il valore nel cookie è cambiato. La pagina mostra il mio nome. Esco:
la sessione è revocata sul server, e anche conservando il vecchio cookie non si rientra.

**Una scelta dell'agente (7:30–8:30)**

Nel resoconto l'agente segnala una scelta che ha fatto da solo. Io avevo scritto: dieci errori fermano ogni accesso.
Lui ha contato solo i codici sbagliati, non i token sbagliati. Il motivo: altrimenti chiunque, con dieci richieste a
caso, potrebbe chiudere fuori il proprietario. Ha ragione, e l'ha detto invece di farlo in silenzio. È il
comportamento che voglio: discostarsi è ammesso, nasconderlo no.

**La revisione (8:30–9:30)**

L'agente dice che tutto funziona. Non basta. Ho rieseguito io le verifiche: controllo dei tipi, compilazione,
quarantuno test senza database e cinquantacinque sul database vero. Ho letto il servizio di accesso riga per riga.

C'è un dettaglio che mi piace: per controllare che i test servano davvero, l'agente ha introdotto apposta due
difetti. Ha tolto il controllo sul codice già usato: un test è fallito. Ha tolto il cambio del valore nel cookie:
ne sono falliti quattro. Poi ha rimesso tutto a posto. Un test che non fallisce mai non protegge niente.

**Dopo la prima prova vera (aggiunta)**

C'è un seguito che vale la pena raccontare. Il proprietario ha avviato l'interfaccia per conto suo, e la pagina di
accesso è andata in errore. Le verifiche erano passate tutte, ma erano state fatte con API e interfaccia avviate
insieme. Nessuno aveva provato l'interfaccia da sola.

Il secondo prompt descrive quello che è successo, non quello che si vorrebbe: quale comando, quale errore, quale
porta. I difetti erano due: l'interfaccia non leggeva il file di configurazione, e senza API andava in errore invece
di dirlo. Ora mostra "servizio non raggiungibile".

In revisione è emerso un terzo punto. Per leggere la configurazione, l'interfaccia caricava tutto il file, segreti
compresi. Non uscivano da lì, ma non le servivano. Ora legge solo due valori: la porta e l'indirizzo dell'API.
Dare a ogni parte solo ciò che le serve è una regola che torna in tutto il progetto.

**Chiusura (9:30–10:00)**

Le fondamenta sono finite: tre applicazioni, un database, un accesso a due fattori. Nella prossima puntata
cominciamo a usare tutto questo: clienti, fornitori e trattative. A presto.
