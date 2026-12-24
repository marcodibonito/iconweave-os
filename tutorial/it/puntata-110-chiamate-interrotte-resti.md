# Puntata 110 — Le chiamate interrotte, fino in fondo

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata una chiamata a un modello chiusa «interrotta» (puntata 106) si riconosce come tale ovunque compaia:
nella pagina di un confronto tra modelli, accanto al costo addebitato, e nei dati che il CTO riceve per il rapporto tecnico,
con un codice suo invece di «altro».

## Prompt ottimizzati

### Prompt 1 — I resti delle chiamate interrotte

Origine: punti aperti della puntata 106 («la pagina del confronto non dice ancora "(interrotta)"; nei dati del rapporto del
CTO il codice finisce in `OTHER`»), scelto dal proprietario il 23/12/2026 dopo la lettura del database vero (una chiamata
`INTERRUPTED` reale, del 18/12/2026). Baseline sezioni 23 e 26, regole 1 e 11.

```text
Dalla puntata 106 una chiamata a un modello che resta aperta si chiude `failed` con `error_code = 'INTERRUPTED'`, con
l'addebito pari alla prenotazione. Il registro delle chiamate, il costo degli agenti e il consuntivo lo dicono già in
parole. Restano due punti:
1. la pagina di un confronto tra modelli (`/impostazioni/modelli/confronto/{id}`) mostra costi e chiamate delle righe
   senza dire che una chiamata è stata interrotta e che il suo addebito è tutta la prenotazione;
2. nei dati del rapporto tecnico del CTO (`readSystemReportFacts`, insieme chiuso `SYSTEM_REPORT_CODES`) il codice
   `INTERRUPTED` non è nell'elenco degli errori dei modelli e diventa `OTHER`.

Correggi:
- `INTERRUPTED` entra nell'insieme chiuso dei codici d'errore dei modelli dei dati del CTO; i rapporti già salvati si
  rileggono come prima (aggiungere un valore non rompe lo schema; se lo schema dei dati va versionato, fallo come nelle
  puntate 68 e 73); controlla se altri dati inviati ai modelli (briefing, sera, pianificazione) riducono gli errori delle
  chiamate a `OTHER` e trattali allo stesso modo;
- le istruzioni fisse del CTO dicono che una chiamata interrotta è stata chiusa dal sistema, non ripetuta, con l'addebito
  della prenotazione; mai suggerire di ripeterla in automatico;
- nella pagina del confronto, prima e dopo la scoperta dei nomi, la riga con una chiamata interrotta dice «interrotta» e
  l'addebito come nel registro delle chiamate («(interrotta)», stessa funzione), senza svelare voce o istanti prima della
  scoperta (regole di `comparison-view.ts`); il riepilogo del confronto conta le chiamate interrotte come il costo degli
  agenti;
- nessuna migrazione se non serve; nessuna chiamata vera ai modelli.

Prove deterministiche: codice letto `INTERRUPTED` ⇒ `INTERRUPTED` nei dati del CTO, un codice sconosciuto resta `OTHER`;
rapporto salvato prima rileggibile; pagina del confronto con una riga interrotta prima e dopo la scoperta; nessun dato
nuovo esposto prima della scoperta. Demo in `/anteprima-stile`.
```

## Scaletta

- 0:00 — Dove eravamo: la puntata 106 chiude le chiamate rimaste aperte come «interrotte».
- 1:00 — I due resti: la pagina del confronto muta e il CTO che legge «altro».
- 2:30 — Il CTO: un codice in più nell'insieme chiuso, nessun cambio di forma, i rapporti vecchi si rileggono.
- 4:00 — Le istruzioni del CTO: chiusa dal sistema, non ripetuta, mai suggerire di rifarla da sola.
- 5:00 — Il confronto alla cieca: che cosa si può dire senza svelare quale modello è quale.
- 6:45 — Dopo la scoperta: l'importo con «(interrotta)» e il riepilogo «di cui N chiamate interrotte».
- 8:15 — Le prove: una chiamata vera prenotata, la riga chiusa, il trigger che la chiude interrotta.
- 9:15 — Punto aperto e scelte da confermare.

## Testo completo

Nella puntata 106 abbiamo chiuso un buco: una chiamata a un modello che restava aperta per sempre ora si chiude «interrotta»,
con l'addebito pari alla prenotazione. Il registro delle chiamate, i costi degli agenti e il consuntivo lo dicevano già. Erano
rimasti due posti dove l'interruzione non si vedeva.

Il primo è il rapporto tecnico del CTO. I dati che il CTO riceve usano un insieme chiuso di codici: tutto ciò che non è
nell'elenco diventa «altro». E «interrotta» non c'era. Così il CTO vedeva un errore generico invece di capire che il sistema
aveva chiuso una chiamata ferma. Ora il codice è nell'elenco. Abbiamo aggiunto un valore, senza cambiare la forma dei dati:
i rapporti già scritti si rileggono come prima, e c'è una prova che lo controlla.

Abbiamo anche aggiunto una riga alle istruzioni fisse del CTO: una chiamata interrotta è stata chiusa dal sistema, non è stata
ripetuta e ha consumato tutta la prenotazione. E il CTO non deve mai suggerire di ripeterla in automatico. Un rapporto osserva,
non decide.

Il secondo posto è la pagina del confronto tra modelli. Qui c'è una regola delicata: finché il proprietario non scopre i nomi,
la pagina non deve far capire quale risposta viene da quale modello. Niente costi, niente tempi, niente chiamate. Ma l'importo
di una chiamata interrotta è la prenotazione, e la prenotazione dipende dai prezzi del modello: mostrarla svelerebbe il nome.
Quindi alla cieca la pagina dice soltanto «interrotta, addebitata tutta la prenotazione», e che l'importo arriva dopo la
scoperta. Dopo la scoperta la riga mostra l'importo con «(interrotta)», con la stessa funzione del registro delle chiamate, e
il riepilogo dice quante chiamate interrotte ci sono e quanto pesano, già comprese nell'addebitato.

Le prove partono da una chiamata vera prenotata nel database: chiudiamo la riga del confronto come fermata dal worker, e il
trigger della 106 chiude la chiamata interrotta. Poi controlliamo la risposta dell'API campo per campo, prima e dopo la
scoperta: alla cieca nessun importo, nessun identificativo, nessun codice della chiamata.

Resta un punto aperto: non c'è ancora una prova sul database della lettura dei dati del CTO con una chiamata interrotta vera;
la regola è provata sulla funzione che quella lettura applica. E una scelta da confermare: l'importo nascosto prima della
scoperta.
