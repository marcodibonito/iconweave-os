# Puntata 64 — Backup cifrati e prova di ripristino

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il database si copia da solo, cifrato, in una cartella scelta dal proprietario, e il sistema
prova davvero a ripristinare la copia su un database usa e getta, controlla che sia coerente e registra l'esito. In
Impostazioni e nella Home il proprietario vede quando è stata fatta l'ultima copia riuscita, l'ultima prova di ripristino
e se l'obiettivo di 24 ore è rispettato.

## Prompt ottimizzati

### Prompt 1 — Copie cifrate, prova di ripristino e stato dei backup

Origine: baseline sezione 23, «Disponibilità e ripristino» (RPO 24 ore e RTO 8 ore proposti, backup cifrati esterni e
test di ripristino obbligatori, uno snapshot non sostituisce una prova di recupero coerente), sezione 25 (stato backup e
ultimo test di ripristino tra le metriche), sezione 27 (prova T12), sezione 28 (gate G5), proposta di proseguimento del
30/11/2026.

Scelte del proprietario del 30/11/2026:

- la copia va per ora in una cartella fuori dal repository scelta nel `.env`; la copia esterna vera arriverà con la scelta
  di VPS e secret manager (D04), e lo stato lo dice;
- cifratura AES-256-GCM con una chiave nostra, generata da un comando che il proprietario esegue nel suo terminale;
- la copia si fa con il `pg_dump` del container PostgreSQL, perché sul Mac non c'è.

> Il proprietario vuole sapere che i dati si possono recuperare, non solo che una copia esiste: ogni copia è cifrata e
> ogni prova di ripristino è vera, su un database a parte, mai su quello in uso.
>
> 1. **Registro delle copie** (migrazione 0062).
>    - Tabella `backup_runs`: tipo `backup|restore_test`, origine `manual|scheduled`, stato
>      `queued|running|completed|failed` con le transizioni imposte dal database, ore di inizio e fine, nome del file,
>      dimensione, impronta SHA-256 del file cifrato, impronta della chiave (mai la chiave), migrazioni e tabelle contate,
>      codice d'errore chiuso; per la prova di ripristino la copia provata, i controlli superati o no e la durata. Righe
>      finite immutabili, nessuna cancellazione. Una sola esecuzione in corso per volta.
>    - Impostazioni a versioni in sola aggiunta: accesa o spenta (spenta all'inizio), ora della copia giornaliera, quante
>      copie tenere, prova di ripristino automatica ogni quanti giorni; valori proposti mai applicati da soli.
> 2. **Copia nel worker.**
>    - Lavoro pg-boss senza nuovi tentativi automatici: `pg_dump` in formato custom lanciato con un comando fisso letto dal
>      `.env` come elenco di argomenti, mai attraverso una shell; il flusso passa per AES-256-GCM e finisce in un file
>      `.part` rinominato solo alla fine, cartella 700 e file 600.
>    - Testata del file con versione, impronta della chiave e vettore d'inizializzazione; impronta del file salvata.
>    - Le copie oltre il numero da tenere si tolgono dalla cartella, mai le righe del registro.
>    - Senza chiave o senza cartella ⇒ nessuna copia, con il motivo.
> 3. **Prova di ripristino.**
>    - Decifra la copia (impronta e autenticazione controllate), crea un database con un nome casuale, `pg_restore`, poi
>      controlla: migrazioni uguali a quelle del registro, numero di tabelle, letture delle tabelle chiave (registro delle
>      azioni, consensi, audit, eventi). Il database di prova si cancella sempre alla fine.
>    - Mai sul database in uso, mai una sovrascrittura.
>    - Durata misurata e confrontata con l'obiettivo di 8 ore.
> 4. **Chiave**: `pnpm backup:setup` genera la chiave, la scrive nel `.env` (600) e la mostra una sola volta da conservare
>    nel password manager; solo nel terminale del proprietario.
> 5. **API** sotto `OwnerSessionGuard`: elenco, riepilogo (ultima copia riuscita, ultima prova, ritardo rispetto alle 24
>    ore, collegamento configurato o no, copia non ancora esterna), scheda, «Copia adesso», «Prova il ripristino», lettura e
>    cambio delle impostazioni con `expectedVersion`.
> 6. **Interfaccia**: scheda «Backup» in Impostazioni con stato onesto, comandi con conferma, impostazioni, elenco; riga in
>    «Da guardare» della Home se l'ultima copia riuscita ha più di 24 ore o manca una prova di ripristino recente; avviso
>    Telegram a testo fisso per una copia o una prova non riuscita; evidenza del sistema nel gate G5 al posto
>    dell'attestazione sul ripristino; demo in `/anteprima-stile`, anche a 375 px.
> 7. **Prove** (T12): copia e ripristino veri su PostgreSQL di prova, file manomesso o chiave sbagliata rifiutati, database
>    di prova sempre cancellato, una sola esecuzione per volta, nessun segreto nei log.

## Scaletta

- **0:00 – 1:00** Una copia che nessuno ha mai provato a ripristinare non è un backup: RPO e RTO della baseline.
- **1:00 – 3:00** La chiave e il file: `pnpm backup:setup`, AES-256-GCM in streaming, testata autenticata, `.part`
  rinominato solo alla fine.
- **3:00 – 4:30** `pg_dump` del container senza shell, la password solo nell'ambiente del comando, la rotazione delle copie.
- **4:30 – 6:30** La prova di ripristino: un database usa e getta, mai quello in uso, i controlli, la pulizia sempre.
- **6:30 – 8:00** Pianificazione spenta finché non la accendi, avvisi Telegram, la riga in Home e la scheda «Backup».
- **8:00 – 10:00** Il gate G5 passa da un'attestazione a un'evidenza del sistema; le prove T12 e ciò che manca: la copia
  esterna.

## Testo completo

La baseline è netta: uno snapshot non sostituisce una prova di recupero coerente del database. Una copia che nessuno
ha mai provato a ripristinare è solo una speranza. Oggi Iconweave OS impara a farsi la copia da solo e, soprattutto, a
dimostrare che si può recuperare.

Si parte dalla chiave. Il comando `pnpm backup:setup`, da lanciare nel proprio terminale, genera una chiave AES a 256 bit, la
scrive nel file delle variabili e la mostra una sola volta: va conservata nel password manager, perché senza di lei le copie
non si leggono. Il sistema conosce di quella chiave solo un'impronta, che finisce nel registro e nella testata di ogni file.

La copia la fa il worker. Lancia `pg_dump` dentro il container di PostgreSQL, con gli argomenti scritti come elenco e mai
attraverso una shell; la password passa solo nell'ambiente del comando. Il flusso viene cifrato mentre scorre, con AES-256-GCM:
la testata del file entra nell'autenticazione, così anche una modifica alla testata si scopre. Il file nasce come `.part` e
prende il suo nome solo quando è completo e scritto su disco. Le copie in più si tolgono dalla cartella, le righe del
registro mai.

Poi la parte che conta: la prova di ripristino. Il worker decifra la copia, e se la chiave è un'altra o il file è stato
toccato si ferma subito. Crea un database con un nome casuale, ci ripristina dentro la copia e controlla che le migrazioni
siano quelle giuste, che le tabelle ci siano tutte, che registro, consensi, audit ed eventi si leggano. Misura quanto ci
mette, rispetto all'obiettivo di otto ore. E alla fine cancella sempre il database di prova, anche dopo un errore. Sul
database in uso non scrive mai: un controllo esplicito sul nome lo impedisce, e una prova lo dimostra.

La pianificazione parte spenta. Nelle Impostazioni c'è la scheda «Backup», con i passi che mancano, l'ultima copia e l'ultima
prova confrontate con gli obiettivi, i comandi «Copia adesso» e «Prova il ripristino», e le impostazioni con i valori
proposti: le tre di notte, quattordici copie, una prova alla settimana, che valgono solo se il proprietario le salva. Se una
copia o una prova non riesce arriva un avviso su Telegram, a testo fisso, e la Home lo mette tra le cose da guardare.

Infine il gate G5: il ripristino non è più una casella che il proprietario attesta, ma un'evidenza che il sistema misura,
cioè una prova riuscita negli ultimi trenta giorni. Resta un punto onesto: la copia per ora sta in una cartella di questo
Mac. Quella davvero esterna arriverà con la scelta del server e del gestore dei segreti, e la pagina lo dice.
