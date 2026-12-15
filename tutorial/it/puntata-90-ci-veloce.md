# Puntata 90 — Prove più veloci

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la CI di ogni pull request dura molto meno dei circa 15 minuti di oggi, senza togliere una sola
prova. Due interventi: i database usa e getta delle prove nascono copiando un database modello già migrato, invece di
rifare ogni volta tutte le migrazioni; e la CI fa partire in parallelo i lavori indipendenti.

## Prompt ottimizzati

### Prompt 1 — Database modello e lavori in parallelo

Origine: domanda del proprietario del 14/12/2026 («perché la PR ci mette così tanto? 25 minuti?») e sua scelta («Sì,
accorciamo la CI»); misura dell'esecuzione della PR 112: 9 min 57 s su 15 per le prove su PostgreSQL; decisione D02 (CI
su GitHub Actions), puntata 77 (pulizia dei database di prova).

> Oggi `createTestDatabase` (`packages/database/src/testing.ts`) crea un database vuoto e applica da zero tutte le
> migrazioni, centinaia di volte per esecuzione; e la CI fa tutto in fila in un solo lavoro. Accorcia senza togliere
> prove e senza indebolirle.
>
> 1. **Database modello**: le migrazioni si applicano una volta su un database modello il cui nome deriva
>    dall'impronta dei file delle migrazioni (cambia una migrazione ⇒ modello nuovo); ogni database usa e getta nasce
>    con `create database … template …`. Creazione del modello sotto un lock consultivo, sicura con più processi di
>    Vitest in parallelo; un modello rimasto a metà non si usa mai. Le prove che hanno bisogno di applicare le
>    migrazioni da sé (registro delle migrazioni, avvio con migrazioni mancanti, prova sotto carico e con testi
>    ostili se lo richiedono) restano come sono, con un'opzione esplicita. Il database di sviluppo non si tocca mai.
> 2. **Pulizia**: `pnpm db:test-cleanup` riconosce anche i modelli, con lo stesso schema di nomi ancorato.
> 3. **CI in parallelo**: lavori separati che partono insieme (tipi e compilazione, prove senza database, prove su
>    PostgreSQL, divise per pacchetto se conviene), ognuno con il suo PostgreSQL usa e getta dove serve, stesso
>    minimo privilegio, stesse azioni fissate al commit, `concurrency` invariata; un lavoro finale che fallisce se uno
>    qualunque fallisce, così il controllo da guardare resta uno solo.
> 4. **Misure**: tempi prima e dopo di `pnpm test:db` in locale, e numero di prove invariato per pacchetto.
> 5. **Prove**: il modello si ricrea quando cambia una migrazione, due processi in corsa creano un solo modello, un
>    database copiato ha le stesse migrazioni e le stesse tabelle di uno migrato da zero.

## Scaletta

- **0:00 – 1:30** La domanda: perché una pull request aspetta 15 minuti? I tempi di ogni passo.
- **1:30 – 3:00** La causa: ogni database di prova rifaceva 74 migrazioni da zero.
- **3:00 – 5:30** Il database modello: l'impronta, il lock, il segno di «pronto», la copia.
- **5:30 – 7:00** Chi migra ancora da zero, e perché; la pulizia dei modelli.
- **7:00 – 8:30** La CI in parallelo e il controllo unico «Esito».
- **8:30 – 10:00** I tempi prima e dopo, e le scelte da confermare.

## Testo completo

Questa puntata nasce da una domanda semplice: perché ogni pull request ci mette un quarto d'ora? Prima di cambiare
qualcosa abbiamo misurato. Il controllo dei tipi e la compilazione durano poco più di un minuto, le prove senza database
tre minuti, e le prove su PostgreSQL dieci. Il tempo, insomma, è quasi tutto lì.

Perché sono lente? Non perché sono tante. Ogni file di prova si crea il suo database usa e getta, così le prove non si
disturbano. Ma ogni database nasceva vuoto e applicava da zero tutte le migrazioni: oggi sono settantaquattro, e ogni
puntata ne può aggiungere una. Lo stesso lavoro, ripetuto per ogni file.

La soluzione la offre PostgreSQL: un database può nascere come copia di un altro. Quindi le migrazioni si applicano una
volta sola, su un database modello, e ogni prova parte da una copia. Il nome del modello contiene un'impronta del
contenuto delle migrazioni: se una migrazione cambia, cambia il nome, e nasce un modello nuovo. Così non si può provare il
codice su uno schema vecchio.

C'è un dettaglio delicato. Le prove girano in più processi insieme, e tutti potrebbero voler creare il modello nello
stesso momento. Per questo la creazione sta sotto un lock: il primo crea, gli altri aspettano. E il segno che il modello è
pronto si mette per ultimo, dopo tutte le migrazioni. Se un processo si ferma a metà, il modello senza segno non si usa
mai: si butta e si rifà. Infine, sul modello non ci si può collegare, così nessuno lo cambia per sbaglio.

Non tutto usa la copia. La prova del registro delle migrazioni deve applicarle davvero, altrimenti non proverebbe nulla.
E la prova sotto carico e quella con i testi ostili creano un solo database ciascuna e promettono di non lasciare niente
sul server: continuano da zero. Il modello invece resta, e il comando di pulizia adesso lo riconosce.

Poi la CI. Prima faceva tutto in fila, su una macchina sola. Adesso i lavori partono insieme: tipi e compilazione, prove
senza database, e le prove su PostgreSQL divise per pacchetto, ognuna col suo server. Alla fine un lavoro che si chiama
«Esito» controlla che tutti siano riusciti. Se ne manca anche uno solo, fallisce. È l'unico controllo da guardare prima di
unire.

I tempi. Sul computer di sviluppo le prove su PostgreSQL sono passate da trecentosessantacinque secondi a duecentonove,
senza togliere nessuna prova. Quelli della CI li vedremo proprio sulla pull request di questa puntata.

Restano da confermare alcune scelte tecniche: i tempi massimi di attesa, le due batterie che restano da zero e il fatto
che ogni lavoro della CI ricompila per conto suo ciò che gli serve.
