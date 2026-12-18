# Puntata 98 — Le stesse cinque domande

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata un agente che ha fatto domande al proprietario aspetta la risposta invece di ripetersi. Il
proprietario risponde domanda per domanda in un solo modulo e il battito riparte al giro successivo.

## Prompt ottimizzati

### Prompt 1 — Il compito che aspetta te

Origine: comportamento osservato sul vero (compito «Analisi di mercato Banqueting»: le stesse cinque domande negli
aggiornamenti del 12, 14, 15 e 18/12/2026, nessuna risposta, scadenza passata dal 1° dicembre); baseline, sezioni 6, 16 e 26;
regole 1, 3, 9 e 11; scelta del proprietario del 18/12/2026, «Il compito che aspetta te».

> Un agente fa cinque domande. Nessuno risponde. Il battito gli chiede un altro aggiornamento e lui rifà le stesse cinque
> domande: il modello lavora, il registro cresce e il compito non avanza.
>
> 1. **Il battito aspetta**: con domande aperte (la regola che già decide il segno e l'avviso) il giro salta il compito con un
>    motivo suo, anche oltre le 24 ore. Lo fanno ripartire solo un messaggio del proprietario o una modifica del compito.
>    L'aggiornamento chiesto a mano resta sempre ammesso. Nessun avviso in più: quello delle domande c'è già.
> 2. **Rispondere domanda per domanda**: in cima al compito un riquadro con le domande dell'ultimo aggiornamento e un campo per
>    ciascuna; ne basta una compilata. Le domande le rilegge il server dal rapporto salvato, mai dal modulo. Ne nasce un solo
>    messaggio, composto dal codice, che dice anche a quali domande non si è risposto.
> 3. **La risposta arriva intera**: nei dati inviati all'agente le risposte non si perdono per un taglio di lunghezza, e il
>    compito è dovuto al giro successivo, dentro tutti gli altri freni.
> 4. **Dirlo dove si guarda**: riga in Home e segnale in Squadra per i compiti con domande aperte; segno, filtro e riga per i
>    compiti attivi con la scadenza passata, con il rimando per cambiare la data.
> 5. Il testo delle domande resta un dato: testo semplice, mai in Telegram, nessuna decisione presa leggendolo.

## Scaletta

- **0:00 – 1:30** Quattro aggiornamenti, le stesse cinque domande.
- **1:30 – 3:00** Perché l'agente si ripeteva: ventiquattro ore e via.
- **3:00 – 4:30** Aspettare è una decisione del codice.
- **4:30 – 6:30** Rispondere domanda per domanda.
- **6:30 – 8:00** La risposta tagliata a ottocento caratteri.
- **8:00 – 9:00** La scadenza passata, e dove si vede.
- **9:00 – 10:00** I limiti.

## Testo completo

Ho affidato all'agente di ricerca un'analisi di mercato. Lui ha lavorato, e poi mi ha fatto cinque domande. Quali fonti usare,
quali clienti guardare, se contare anche i concorrenti. Domande sensate.

Io non ho risposto. E lui, due giorni dopo, me le ha rifatte. Identiche. Poi il giorno dopo. Poi ancora. Quattro aggiornamenti,
le stesse cinque domande.

Non è colpa del modello. È il nostro battito, quello che fa tornare gli agenti sul lavoro. Aveva una regola: se non è cambiato
nulla, aspetta ventiquattro ore. Dopo, chiedi comunque. Ma se l'agente sta aspettando me, chiedere di nuovo non serve. Il
modello riceve le stesse informazioni e dà la stessa risposta.

Allora adesso il battito si ferma. Se l'ultimo aggiornamento fa domande e io non ho risposto, salta il compito. Non per un
giorno: finché non faccio qualcosa. Riparte se scrivo un messaggio o se cambio il compito. E se voglio un aggiornamento subito,
posso sempre chiederlo a mano.

Questa decisione la prende il codice, contando. Non legge le domande e non prova a capirle. Guarda solo che ce ne siano, e che
nessuno abbia risposto.

Fermarsi però non basta. Bisogna rendere facile rispondere. In cima al compito ora c'è un riquadro con le domande, e sotto
ognuna un campo. Posso rispondere a tutte, o a una sola. Il programma mette insieme un unico messaggio, con le domande, le mie
risposte, e scritto chiaro dove non ho risposto.

Un dettaglio di sicurezza. Il modulo non manda al server il testo delle domande, solo il loro numero. Il testo il server lo
rilegge dal rapporto salvato. Così nessuno può farmi rispondere a una domanda che l'agente non ha fatto.

Lavorandoci abbiamo trovato un problema che non cercavamo. I miei messaggi arrivavano all'agente tagliati a ottocento caratteri.
Con cinque domande e cinque risposte, le ultime sarebbero sparite. L'agente le avrebbe rifatte, e avrebbe avuto ragione lui.
Adesso le risposte arrivano intere. Se i dati sono troppi, si tolgono gli aggiornamenti più vecchi, mai l'ultima risposta.

E quando rispondo, il compito riparte al giro successivo, senza aspettare l'ora intera.

C'era un'altra cosa scritta in ogni aggiornamento, e nessuno la guardava. La scadenza era passata dal primo dicembre. Adesso la
Home lo dice, con una riga per i compiti che aspettano una risposta e una per quelli scaduti. La scadenza passata non ferma
niente: decido io se spostarla o chiudere.

I limiti. Qualunque messaggio scriva nel compito vale come risposta, anche se parlo d'altro, perché il codice non legge il
testo per giudicarlo. E non sappiamo ancora se il modello, con le risposte in mano, smetterà davvero di ripetersi. Le istruzioni
glielo dicono. Lo vedremo sui dati veri.
