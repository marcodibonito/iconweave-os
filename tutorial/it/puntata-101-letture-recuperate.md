# Puntata 101 — Le sei del mattino non sono mai arrivate

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata le letture automatiche di Fatture in Cloud, posta e calendario partono anche se all'ora prevista il
computer dormiva, e le pagine dicono quando i dati che mostrano sono vecchi.

## Prompt ottimizzati

### Prompt 1 — Letture del mattino recuperate

Origine: stato osservato nel database il 19/12/2026 (in trenta giorni nessuna lettura pianificata di Fatture in Cloud né della
posta, fatture ferme al 9 dicembre); punto aperto della puntata 100; baseline, sezioni 13 e 22; scelta del proprietario del
19/12/2026, «Letture del mattino recuperate».

> Le letture delle sei, delle sei e mezza e delle sette e un quarto partono solo se in quel minuto il computer è sveglio. Non è
> mai successo. Nessuno lo ha segnalato, e intanto bilancio, cruscotto e solleciti usavano fatture di dieci giorni prima.
>
> 1. **Il turno resta dovuto**: per ogni servizio conta l'ultima ora prevista. Se da allora non c'è una lettura riuscita, anche a
>    mano, parte al primo giro del worker. Un turno solo, mai uno per ogni giorno perso. Gli orari restano quelli configurati.
> 2. **La rete al risveglio**: appena sveglio il computer spesso non è ancora collegato. Dopo un errore passeggero si riprova, al
>    più tre tentativi per turno e a un quarto d'ora di distanza. Un permesso rifiutato non si riprova: aspetta il proprietario.
> 3. **L'ordine**: il calendario aspetta l'importazione delle fatture, che può creare scadenze nuove.
> 4. **I dati dicono la loro età**: quando l'ultima lettura riuscita ha più di due giorni (valore proposto), le pagine che usano
>    quei dati lo dicono in cima, con la data e il rimando per aggiornarli. Vale soprattutto per i solleciti: non si scrive a un
>    cliente che forse ha già pagato. L'avviso non blocca nulla.
> 5. Nessun avviso Telegram in più, nessuna scrittura nuova, nessun modello.

## Scaletta

- **0:00 – 1:30** Trenta giorni, zero letture automatiche.
- **1:30 – 3:00** Non basta un orario: serve un computer sveglio in quel minuto.
- **3:00 – 4:30** Il turno resta dovuto, e prima le fatture.
- **4:30 – 6:30** Sveglio sì, collegato non ancora.
- **6:30 – 8:30** I dati dicono la loro età.
- **8:30 – 10:00** L'ora che si ripete, e i limiti.

## Testo completo

Nella puntata scorsa ho scoperto che il backup automatico non sarebbe mai partito, perché alle tre di notte il mio portatile dorme.
E mi è venuto un dubbio. Che cos'altro doveva partire da solo la mattina?

Ho guardato nel database. Ogni giorno alle sei il programma dovrebbe leggere le fatture da Fatture in Cloud. Alle sei e mezza la
posta. Alle sette e un quarto il calendario. Negli ultimi trenta giorni, le letture automatiche delle fatture sono state zero.
Quelle della posta, zero. Il calendario è partito una volta, e il permesso era scaduto.

Le fatture c'erano, perché ogni tanto premevo io il pulsante. L'ultima volta, dieci giorni prima. E intanto guardavo il bilancio, il
cruscotto, l'elenco dei clienti da sollecitare. Tutto giusto, tutto preciso al centesimo, e tutto fermo a dieci giorni prima. Senza
che nessuna pagina lo dicesse.

Questo è il tipo di errore che mi preoccupa di più. Non un messaggio rosso: un numero che sembra buono.

Il rimedio per gli orari è lo stesso del backup. Il programma non aspetta più il minuto esatto. Ogni minuto si chiede: qual è
l'ultima ora prevista? Da allora c'è stata una lettura riuscita? Se no, la fa adesso. Una, anche se i giorni persi sono dieci. E se
l'ho già fatta io a mano, va bene la mia.

C'è un ordine. Le fatture nuove portano scadenze nuove, e le scadenze vanno sul calendario. Quindi prima le fatture, poi il
calendario. Se però le fatture falliscono, il calendario non resta ad aspettarle per sempre.

Poi c'è un problema che con il backup non avevo. Il backup non usa la rete. Queste letture sì. E quando apro il portatile, per
qualche secondo la rete non c'è ancora. Il programma è velocissimo: si sveglia, prova, fallisce, e il turno sarebbe perso un'altra
volta.

Allora riprova. Dopo un quarto d'ora, e al massimo tre volte. Ma solo se l'errore è di quelli che passano da soli. Se Google mi dice
che il permesso non vale più, riprovare non serve: serve che io lo rinnovi. E gli avvisi: tre tentativi non devono diventare tre
messaggi sul telefono. Ne arriva uno solo, se vanno male tutti.

Adesso la parte a cui tengo di più. Se l'ultima lettura riuscita ha più di due giorni, la pagina lo dice. In cima, con la data.
«Fatture lette l'ultima volta il nove dicembre, dieci giorni fa.» E dice anche che cosa comporta. Nel bilancio: crediti e debiti non
contano quello che è successo dopo. Nei solleciti: alcuni clienti potrebbero aver già pagato. Lo ripete nella conferma, prima che io
prepari l'email. Perché scrivere «non ci risulta il pagamento» a uno che ha pagato lunedì non è un errore di informatica. È una
brutta figura.

Non mi blocca. Me lo dice, e decido io.

Una curiosità. La libreria che legge gli orari, guardando avanti e guardando indietro, non la pensa allo stesso modo sul cambio
dell'ora. L'ultima domenica di ottobre le due e mezza arrivano due volte. Andando avanti ne conta una, andando indietro poteva
contare l'altra: e avrei avuto due letture nella stessa notte. Le prove l'hanno trovato prima di me.

I limiti sono gli stessi dell'altra volta. A computer spento non parte niente. I due giorni sono una misura scelta da me, e può darsi
che la cambi. E finché il programma vive su un portatile, questi sono rimedi a una cosa semplice: un server che non dorme. Ci
arriveremo.
