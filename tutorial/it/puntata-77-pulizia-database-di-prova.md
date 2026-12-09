# Puntata 77 — Pulire i database di prova, con la conferma

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un comando del proprietario, `pnpm db:test-cleanup`, elenca i database usa e getta rimasti
sul server locale dopo prove interrotte (prove su PostgreSQL, prova sotto carico, prova di ripristino, schema
rigenerato). Li cancella solo dopo una conferma scritta e solo se nessuno li sta usando. Il database vero non si tocca
mai.

## Prompt ottimizzati

### Prompt 1 — Elenco sicuro e cancellazione confermata dei database usa e getta

Origine: osservazione delle puntate 73–76 (quattro database `iconweave_test_*` vuoti rimasti sul server dopo prove
interrotte, circa 35 MB); CLAUDE.md, «Comandi» (prove su database usa e getta) e regola 8 (nessun segreto letto dal
`.env`); scelta del proprietario del 9/12/2026, «Pulizia dei database di prova».

> Le prove creano database usa e getta e li cancellano alla fine, ma se il processo viene interrotto (Ctrl-C, crash,
> macchina spenta) restano sul server: oggi `iconweave_test_<12 hex>` (`packages/database/src/testing.ts`),
> `iw_load_<16 hex>` (prova sotto carico), `iw_restore_<16 hex>` (prova di ripristino dei backup) e i `iw_tmp_<hex>`
> usati per rigenerare lo schema.
>
> 1. **Riconoscimento stretto.** Regola pura con le sole forme esatte, ancorate e tutte minuscole: `iconweave_test_`
>    con 12 cifre esadecimali, `iw_load_` e `iw_restore_` con 16, `iw_tmp_` con 8–32. Ogni altro nome, `iconweave`
>    compreso, non è mai candidato; si esclude anche il database dell'indirizzo usato. Prove con nomi quasi giusti
>    (maiuscole, lunghezze sbagliate, prefissi in mezzo, virgolette).
> 2. **Comando `pnpm db:test-cleanup`.** L'indirizzo viene da `TEST_DATABASE_URL` (il database di servizio `postgres`,
>    come per `pnpm test:db`), mai dal `.env`, e solo su un server locale (localhost, 127.0.0.1, ::1); altrimenti il
>    comando si rifiuta. Mostra nome, dimensione, connessioni aperte e, se il server lo dà, la data di creazione; la
>    password resta mascherata.
>    - `--elenca` stampa e basta, anche senza terminale interattivo.
>    - Senza `--elenca` la cancellazione chiede un terminale interattivo (altrimenti esce con 1), poi il riepilogo e
>      «sì» scritto per intero.
>    - Cancella uno per uno con `drop database` senza `force`: un database in uso fallisce e resta, e lo si dice. I
>      database con connessioni aperte sono saltati già nell'elenco.
>    - Esito per nome e totale liberato; codice d'uscita 1 se qualcosa non è stato cancellato.
> 3. **Nessun tocco al dominio.** Nessuna migrazione, nessuna tabella, nessuna API né pagina; nessuna scrittura nel
>    database vero; nessun audit. Il comando lo lancia solo il proprietario: chi sviluppa usa al più `--elenca`.
> 4. **Prove** pure per riconoscimento, maschera dell'indirizzo e controllo del server locale; su PostgreSQL reale con
>    database creati apposta: candidato cancellato dopo «sì», nulla cancellato con un'altra risposta, database con una
>    connessione aperta saltato, nome non candidato mai toccato, `--elenca` che non cancella niente.

## Scaletta

- **0:00 – 1:30** Quattro database che nessuno usa: da dove vengono.
- **1:30 – 3:30** Riconoscere solo ciò che è nostro: quattro forme esatte, tutto il resto mai.
- **3:30 – 5:30** Dove si collega il comando: indirizzo di prova, server locale, mai il `.env`.
- **5:30 – 7:30** Elencare e cancellare: «sì» scritto, un database per volta, senza forzare.
- **7:30 – 10:00** Le prove: database creati apposta, uno in uso, uno che non va mai toccato.

## Testo completo

Ogni prova su PostgreSQL di questo progetto lavora su un database usa e getta: lo crea all'inizio, applica tutte le
migrazioni, ci lavora e alla fine lo cancella. Lo stesso fanno la prova sotto carico e la prova di ripristino dei
backup. Funziona finché la prova arriva alla fine. Ma se la interrompi con Ctrl-C, se il processo cade, se spegni il
computer a metà, il database resta lì. Sul nostro server oggi ce ne sono quattro, circa otto megabyte ciascuno, vuoti e
dimenticati. Non fanno danni, ma si accumulano, e cancellarli a mano con un `drop database` scritto di fretta è
esattamente il tipo di gesto che un giorno colpisce il database sbagliato.

Quindi la prima regola è: riconoscere soltanto ciò che è nostro. Una funzione pura, senza database, accetta quattro
forme esatte: il prefisso delle prove con dodici cifre esadecimali, la prova sotto carico e il ripristino con sedici, i
database temporanei per rigenerare lo schema con un numero di cifre stretto. Le espressioni sono ancorate dall'inizio
alla fine e tutte minuscole. Il database vero, `iconweave`, non corrisponde a nessuna; nemmeno `postgres`, i template, un
nome con una maiuscola, uno spazio, un punto e virgola, un a capo in fondo. E anche se un nome corrispondesse, quello a
cui il comando è collegato è escluso. Le prove provano trentadue nomi quasi giusti: nessuno passa.

La seconda regola riguarda dove il comando si collega. Non legge mai il file `.env`, dove vivono i segreti e l'indirizzo
del database vero. Usa solo l'indirizzo delle prove, lo stesso che serve per lanciare le prove su PostgreSQL, che punta
al database di servizio `postgres`. E accetta solo un server locale: localhost, 127.0.0.1 o ::1. Se l'indirizzo punta
altrove, il comando si rifiuta prima di collegarsi. La password, quando viene mostrata, è sempre mascherata.

Poi il comando vero e proprio. Con `--elenca` stampa e basta: per ogni database il nome, da quale tipo di prova viene, la
dimensione e quante connessioni ha aperte. La data di creazione non c'è, e lo dice: PostgreSQL non la conserva in modo
leggibile senza un superutente, e non vogliamo che nessuna decisione dipenda da una data incerta. Senza `--elenca` il
comando vuole cancellare, e allora chiede un terminale interattivo: lanciato da uno script o da un agente, esce subito
con errore senza toccare niente. Nel terminale del proprietario mostra il riepilogo e aspetta «sì», scritto. Qualunque
altra risposta non cancella nulla.

Anche la cancellazione è prudente. Un database per volta, con il nome citato in modo sicuro, e subito prima di cancellarlo
il comando ricontrolla il nome e le connessioni. Il `drop database` è senza l'opzione che forza la chiusura delle
connessioni: se in quell'istante una prova sta usando il database, la cancellazione fallisce e il database resta. Meglio
un database in più che una prova rotta a metà. Alla fine il comando dice, per ogni nome, se è stato cancellato, se era in
uso, se non c'era più, e quanto spazio ha liberato; se qualcosa è rimasto, esce con errore.

Le prove lavorano su database creati apposta: candidati validi che spariscono dopo «sì» e restano con «no» o con una
risposta vuota, uno tenuto occupato da una connessione aperta che viene saltato, e uno con un nome simile ma non nostro
che non compare mai nell'elenco e che il comando si rifiuta di cancellare. Nessuna migrazione, nessuna pagina, nessuna
scrittura nel database vero. I quattro database dimenticati li cancellerà il proprietario, nel suo terminale.
