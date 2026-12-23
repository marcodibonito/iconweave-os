# Puntata 109 — Il sonno lungo e il tempo concesso

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata una lettura o un backup che il worker chiude come abbandonati perché il computer ha dormito a lungo
non contano più come un tentativo fallito e non mandano l'avviso: si chiudono come «interrotta dal sonno» e si riprovano da
svegli. Gli abbandoni veri (worker fermato o perso) restano quelli di sempre.

## Prompt ottimizzati

### Prompt 1 — Sonno lungo e lease

Origine: punto aperto della puntata 107 («un sonno che fa scadere il lease, `INTERNAL`, `LEASE_EXPIRED`, `WORKER_LOST`, conta
ancora come un tentativo»), scelto dal proprietario il 23/12/2026 dopo la lettura del database vero. Baseline sezioni 7, 13,
22, 23 e 24, regole 1, 3, 4 e 9.

```text
Il worker gira su un portatile che dorme. La puntata 107 ha introdotto `SYSTEM_SLEPT` per un'esecuzione che finisce con un
errore passeggero dopo un sonno. Resta scoperto il caso in cui il sonno è così lungo che l'esecuzione viene chiusa da
un'altra strada prima di finire da sola:
- importazioni, posta e calendario rimasti `running` chiusi da `closeAbandoned` come `INTERNAL`;
- backup e prove di ripristino chiusi `LEASE_EXPIRED` dal giro di scadenza;
- esecuzioni chiuse `WORKER_LOST` perché il battito dell'istanza si è fermato durante il sonno.
Questi codici contano tra i tentativi del turno e aprono l'avviso di errore.

Correggi con codice deterministico e con la presenza comune (`SystemPresence`):
- la presenza ricorda gli istanti dei sonni visti dall'avvio dell'istanza (in memoria, con un tetto);
- quando lo STESSO processo che possiede l'esecuzione (stessa istanza del worker) la chiude come abbandonata o a lease
  scaduto, e un sonno cade tra la presa in carico e adesso, la chiude `SYSTEM_SLEPT` invece del codice di prima; il giro di
  scadenza non chiude un'esecuzione della propria istanza mentre il computer si è appena risvegliato (si aspetta di essere
  svegli da abbastanza);
- un'istanza che non è la propria (riavvio, altro processo) resta trattata come oggi: senza prova del sonno, mai indovinare;
- l'istanza che si accorge al risveglio che il proprio battito è fermo da oltre 60 s non dichiara perse le proprie
  esecuzioni: le dichiarerebbe un'altra istanza, non lei;
- nessun nuovo tentativo dentro l'esecuzione, nessuna chiave nuova, registro delle azioni invariato.

Se serve, una migrazione ammette nel database le transizioni nuove (es. `SYSTEM_SLEPT` dove oggi il guardiano accetta solo
`LEASE_EXPIRED`). Prove con orologi e presenza iniettati: sonno lungo durante una lettura chiusa come abbandonata ⇒
`SYSTEM_SLEPT`, non conta, nessun avviso, turno ripreso da sveglio; backup a lease scaduto dopo un sonno ⇒ `SYSTEM_SLEPT` e
copia riprovata lo stesso giorno; worker riavviato davvero ⇒ codici di prima; esecuzione di un'altra istanza ⇒ codici di
prima.
```

## Scaletta

- 0:00 — Il caso rimasto dalla 107: il sonno così lungo che il lavoro viene chiuso prima di finire.
- 1:30 — Che cosa succede oggi, passo per passo, a una lettura e a un backup con venti minuti di sonno.
- 3:30 — Il worker non si dichiara mai perso da solo: già vero, ora provato.
- 4:30 — La presenza ricorda quando ha dormito.
- 5:30 — Letture: una riga ferma della propria istanza dopo un sonno si chiude «interrotta dal sonno».
- 7:00 — Backup: aspettare tre minuti di veglia perché il lease si rinnovi da solo.
- 8:15 — Che cosa resta come prima: altri processi e riavvii veri.
- 9:15 — Punti aperti.

## Testo completo

Nella puntata 107 il worker ha imparato a riconoscere il sonno del Mac: un tentativo che finisce con un errore passeggero dopo
un sonno non conta e non avvisa. Restava scoperto un caso: il sonno così lungo che il lavoro non finisce da solo, ma viene
chiuso da un'altra parte del sistema.

Prima di scrivere codice abbiamo ricostruito che cosa succede oggi. Una lettura delle fatture che si addormenta a metà resta
«in corso» con il segno di vita fermo. Quando arriva la lettura successiva, il worker la trova e la chiude come abbandonata:
errore interno, tentativo che conta. E se era il terzo, il turno si chiudeva. Per il backup è peggio: il backup ha un tempo
concesso di dieci minuti, rinnovato ogni minuto. Dopo venti minuti di sonno è sempre scaduto, e al risveglio il giro di
scadenza e il rinnovo partono insieme: se vince il giro, la copia viene buttata e arriva l'avviso.

Una buona notizia: il worker non dichiara mai perse le proprie esecuzioni. Lo faceva già bene; ora c'è una prova.

La correzione: la presenza ricorda gli istanti in cui il computer ha dormito, gli ultimi cento. Quando il worker chiude una
propria lettura ferma e trova un sonno dopo il suo ultimo segno di vita, la chiude come interrotta dal sonno: non conta e non
avvisa, e il turno si riprova da sveglio.

Per il backup il worker aspetta tre minuti di veglia prima di chiudere una propria copia scaduta: intanto il rinnovo riparte e
la copia può finire. Se invece è davvero ferma e c'è stato un sonno, si chiude interrotta dal sonno e si riprova lo stesso
giorno.

Che cosa resta come prima: il lavoro di un altro processo, o di un worker davvero riavviato, si chiude con i codici di sempre.
Il sonno di un altro processo non si conosce, e non lo indoviniamo dagli orari nel database.

Resta un punto aperto: se il sonno supera l'ora concessa dalla coda, la stessa lettura può ripartire due volte nello stesso
processo. C'era già, e le letture sono ripetibili.
