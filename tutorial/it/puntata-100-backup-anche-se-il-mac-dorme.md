# Puntata 100 — Il backup che dormiva con il computer

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata la copia giornaliera persa, perché il computer dormiva o il worker era spento, parte appena il worker
torna. Una copia troppo vecchia si vede e si segnala anche quando la pianificazione è spenta.

## Prompt ottimizzati

### Prompt 1 — Recupero della copia persa e avviso sulla copia vecchia

Origine: stato osservato nel database il 19/12/2026 (ultima copia del 10/12, pianificazione mai accesa, worker spento dalle
05:06 fino al pomeriggio); baseline, sezione 23 «Disponibilità e ripristino»; scelta del proprietario del 19/12/2026, «Backup
anche se il Mac dorme».

> La copia automatica vale solo per due ore dall'ora scelta. Su un computer che di notte dorme, quel turno si perde sempre e
> nessuno lo recupera. Con la pianificazione spenta, poi, il sistema non dice che l'ultima copia è vecchia.
>
> 1. **Il turno resta dovuto** finché non c'è una copia riuscita dopo la sua ora, o un tentativo per quel turno. Se il worker
>    torna alle nove, la copia delle tre parte alle nove. Si recupera solo l'ultimo turno: dieci notti perse fanno una copia,
>    non dieci. Una copia fatta a mano dopo l'ora del turno basta.
> 2. **La prova di ripristino segue la copia**, anche quando il turno è recuperato. Al più una al giorno, come oggi.
> 3. **Nessun tentativo in più**: un turno non riuscito resta un turno non riuscito, con il suo avviso.
> 4. **Niente falsi allarmi al risveglio**: se la copia dovuta sta per partire o è in corso, l'avviso «copia vecchia» aspetta.
>    Un avviso già pronto e superato da una copia nuova non parte.
> 5. **Copia vecchia con la pianificazione spenta**: dopo sette giorni (valore proposto) lo dicono la Home, le Impostazioni e
>    Telegram, una volta sola per copia. Accendere la pianificazione resta una scelta del proprietario.
> 6. L'interfaccia dice quando una copia è stata recuperata, e che la pianificazione funziona anche su un computer che dorme.

## Scaletta

- **0:00 – 1:30** Nove giorni senza copia.
- **1:30 – 3:00** Una finestra di due ore, di notte, su un portatile.
- **3:00 – 5:00** Il turno resta dovuto, ma uno solo.
- **5:00 – 7:00** L'allarme che non deve suonare al risveglio.
- **7:00 – 8:30** La copia vecchia quando non hai acceso nulla.
- **8:30 – 10:00** Ventottomila millisecondi, e i limiti.

## Testo completo

Siamo alla puntata cento. E la dedico alla cosa più noiosa che c'è: il backup.

Come sempre, prima ho guardato nel database. L'ultima copia era di nove giorni prima. La copia automatica esiste da più di trenta
puntate, e io non l'ho mai accesa. Nessuno mi ha detto niente.

Poi ho guardato meglio, e ho scoperto che accenderla non sarebbe bastato. La copia partiva alle tre di notte, con due ore di
tolleranza. Alle cinque il turno era perso, e non si recuperava. Il mio server, per adesso, è un portatile. Alle tre di notte
dorme. Quindi avrei acceso la pianificazione, mi sarei sentito tranquillo, e non avrei avuto nemmeno una copia.

Per un rapporto del mattino la finestra ha senso: un briefing delle sette e mezza letto alle quattro del pomeriggio non serve. Una
copia in ritardo invece serve eccome.

Allora la regola cambia. Il turno resta dovuto finché non c'è una copia riuscita fatta dopo la sua ora. Apro il portatile alle
nove, il programma si sveglia, vede che manca la copia delle tre e la fa. Di solito entro un minuto.

Solo l'ultimo turno, però. Se sto via dieci giorni non mi servono dieci copie uguali: ne faccio una. E se una copia l'ho già fatta
a mano dopo quell'ora, va bene quella. Subito dopo, se è il momento, parte anche la prova di ripristino. Perché una copia che non
hai mai provato a riaprire è solo un file.

Adesso la parte difficile: l'allarme. La regola diceva «se l'ultima copia ha più di ventiquattro ore, avvisa». Al risveglio
l'ultima copia ha sempre più di ventiquattro ore. Quindi ogni mattina avrei ricevuto un allarme, e un minuto dopo la copia sarebbe
partita. Un allarme che suona tutte le mattine dopo una settimana non lo guardi più.

Quindi al risveglio l'avviso aspetta. Ma non per sempre. Se il programma è sveglio da un'ora e la copia non è partita, allora c'è
davvero qualcosa che non va, e me lo dice. Sveglio da un'ora, attenzione, non acceso da un'ora: un portatile che dorme ha il
programma acceso ma fermo. Il codice se ne accorge perché controlla ogni minuto, e se tra due controlli passa più di cinque minuti
vuol dire che dormiva.

E se la pianificazione è spenta, come la mia? Prima silenzio. Adesso, dopo sette giorni, me lo dicono la Home, le Impostazioni e
Telegram. Una volta sola per copia. Non la accende da solo: quella resta una mia scelta.

Rileggendo è saltato fuori un errore che c'era dall'inizio. La scheda della prova di ripristino diceva: «un minuto su un massimo di
un minuto». Il massimo doveva essere otto ore. Il tempo era salvato in secondi, e la pagina lo leggeva come millisecondi. La prova
era giusta, il numero mostrato no. Corretto.

I limiti. Se il portatile è spento, non parte niente: nessuna regola può svegliare un computer spento. Se si addormenta proprio
mentre copia, quel turno è perso e si aspetta il prossimo. E soprattutto la copia sta ancora sullo stesso computer. Se lo perdo,
perdo tutti e due. Per quello serve una copia altrove, ed è una decisione che devo ancora prendere.

Non l'ho ancora visto succedere con un vero sonno del portatile: nelle prove il tempo lo muoviamo noi. Stasera lo chiudo, e domani
mattina guardo.
