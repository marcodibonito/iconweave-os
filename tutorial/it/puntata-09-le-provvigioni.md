# Puntata 9 — Le provvigioni degli agenti

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata il sistema calcola da solo le provvigioni degli agenti di vendita a partire dagli accordi e
dalle fatture, distingue ciò che è maturato da ciò che è liquidabile e registra i pagamenti con la loro prova.

## Prompt ottimizzati

### Prompt 1 — Accordi, maturato, storni e pagamenti

Origine: richiesta del proprietario ("procedi con il passo 6, le provvigioni"), ottimizzata con la sezione 36 della
baseline, con `docs/proposta-dati-contabile-crm.md` e con le tre risposte del proprietario su base di calcolo,
liquidabilità e storni. Eseguito da un agente con il modello Opus 5.5.

```text
Realizza le provvigioni degli agenti umani di vendita: accordi, maturato, storni e pagamenti registrati.

Contesto: le tabelle esistono già (`commission_agreements`, `commissions`, `commission_payments`,
`commission_payment_items`) ma nessun codice le usa. Gli agenti di vendita sono fornitori di tipo "agente", non
agenti AI. Le fatture emesse e i loro incassi arrivano da Fatture in Cloud e si possono collegare a un contratto o a
un abbonamento. Leggi `CLAUDE.md`, il registro delle decisioni e il documento dei tracciati prima di iniziare.

Decisioni già prese:
- Senza accordo non matura nulla. L'accordo dice agente, ambito (un contratto, un abbonamento, tutte le fatture di
  un cliente), quando matura (valore del contratto, fatturato, incassato), percentuale oppure importo fisso, validità.
- La percentuale si applica all'imponibile, mai all'IVA. Sull'incassato vale la quota di imponibile della rata.
- Una provvigione maturata sul fatturato diventa liquidabile quando la fattura è saldata; una maturata
  sull'incassato lo è subito. Lo stato di pagamento della fattura è quello calcolato dalle rate.
- Solo le fatture generano provvigioni, non le note di credito. Davanti a una nota di credito di un cliente con
  provvigioni il sistema propone un esame: il proprietario conferma uno storno, totale o parziale, oppure chiude
  con "nessun effetto" e un motivo. Lo storno è una riga negativa collegata, mai una cancellazione.
- Pagare un agente è un'azione del solo proprietario, fuori dal sistema. Il sistema registra il pagamento dopo, con
  data, importo, prova e righe coperte, anche in parte. Il residuo si ricostruisce sempre dalle righe.
- Tutto il calcolo è codice deterministico, con importi decimali esatti e arrotondamento dichiarato.
- Il ricalcolo è ripetibile: rifarlo non crea doppioni e non tocca le righe pagate o stornate.

Cosa fare:
1. Le regole pure del calcolo, senza database: cosa matura, quanto, quando diventa liquidabile.
2. Il ricalcolo sul database, richiamato dopo ogni importazione, dopo ogni modifica agli accordi e a richiesta.
3. Gli indirizzi per accordi (inserimento, chiusura, mai cancellazione), maturato con riepilogo per agente, esame
   delle note di credito e storni, pagamenti registrati.
4. Una migrazione solo se un vincolo manca; ogni vincolo nuovo con la sua prova.

Vincoli: prove prima del codice; isolamento tra aziende; non toccare l'interfaccia; nessuna scadenza automatica per
i pagamenti delle provvigioni finché cadenza e soglie non sono decise; segnala ogni regola che hai dovuto scegliere.

Verifica: typecheck, build, test e test sul database; riporta l'esito reale.
```

### Prompt 2 — Ordine stabile degli elenchi

Origine: difetto trovato in revisione rieseguendo le prove (una falliva solo ogni tanto). Eseguito da un agente con
il modello Opus 5.5.

```text
Una prova dell'API fallisce a caso: due pagamenti dello stesso giorno tornano in ordine diverso da una volta
all'altra.

Cosa fare:
1. Correggi la causa, non la prova: ogni elenco delle provvigioni deve avere un ordine totale, con uno spareggio su
   una chiave unica.
2. Controlla allo stesso modo tutti gli altri elenchi, anche quelli che oggi passano.
3. Scrivi prove in cui l'ordine dipende dai dati e non dal caso.

Verifica: le prove sul database tre volte di fila, più typecheck, build e test. Riporta l'esito di ogni esecuzione.
```

### Prompt 3 — La pagina delle provvigioni

Origine: attività ricavata dal passo 6 dell'ordine di sviluppo in `CLAUDE.md` e da `docs/design/stile-dashboard.md`.
Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci la sezione Provvigioni dell'interfaccia sopra l'API appena scritta.

Contesto: l'API espone accordi, maturato con riepilogo per agente, anomalie, esami delle note di credito e
pagamenti registrati. L'interfaccia non calcola nulla: chiede e mostra. Le pagine di contratti, scadenze e fatture
sono il modello da seguire.

Cosa fare:
1. `/provvigioni`: riepilogo per agente (maturato, liquidabile, pagato, stornato, residuo) e l'elenco delle righe
   con filtri; ogni riga porta alla sua origine: fattura, rata o contratto.
2. Accordi: elenco, inserimento, modifica dei soli campi ammessi, chiusura con conferma. L'agente si sceglie tra i
   fornitori di tipo agente di vendita; se non ce ne sono, la pagina lo dice e porta ai fornitori.
3. Cose da esaminare, in evidenza: note di credito in attesa (storno totale o parziale, oppure "nessun effetto" con
   motivo) e righe con anomalia.
4. Pagamenti: elenco e registrazione di un pagamento già fatto, con data, importo, prova e righe coperte. La pagina
   dice chiaramente che il sistema registra, non paga.
5. Voce nel menu, scheda nella Home se ci sono dati, rimandi dalla scheda del fornitore agente.

Vincoli: nessun dato inventato; importi come arrivano dall'API, mai ricalcolati; un residuo negativo si mostra come
somma che l'agente deve restituire; conferma per ciò che non si annulla; testi in italiano; nessuna libreria nuova;
non toccare API, worker né database: se manca qualcosa, segnalalo.

Verifica: typecheck, build e test; prova nel browser su un database usa e getta, mai su quello di sviluppo.
```

## Scaletta

| Tempo | Cosa mostrare | Punto da dire |
| --- | --- | --- |
| 0:00–0:50 | Titolo, le tabelle delle provvigioni vuote | Agenti umani, non agenti AI |
| 0:50–2:10 | Le tre domande e le risposte | Le regole di dominio le decide il proprietario, prima del codice |
| 2:10–3:40 | Prompt 1, le "decisioni già prese" | Senza accordo non matura nulla |
| 3:40–5:10 | Le regole pure: centesimi interi, due rate, il resto | Il calcolo si prova senza database |
| 5:10–6:20 | Il ricalcolo dopo un'importazione | Maturata, poi liquidabile quando la fattura è saldata |
| 6:20–7:20 | Prompt 2: la prova che falliva ogni tanto | Rieseguire le prove, non fidarsi del resoconto |
| 7:20–9:10 | Prompt 3: `/provvigioni`, accordi, esame di una nota di credito, pagamento registrato | Il sistema registra, non paga |
| 9:10–10:00 | Cosa resta aperto, anticipo della puntata 10 | Scadenze dei pagamenti e audit |

## Testo completo

**Apertura (0:00–0:50)**

Ciao, bentornato. Oggi parliamo di provvigioni. Attenzione alle parole: in questo progetto ci sono agenti AI e agenti
di vendita. Questi ultimi sono persone. Nel sistema stanno tra i fornitori, non tra gli agenti AI, e non hanno
nessun permesso. In alcuni casi maturano una provvigione, su un contratto o sulle fatture di un cliente. Dobbiamo
sapere quanto è maturato, quanto si può pagare e quanto è stato pagato.

**Tre domande prima del codice (0:50–2:10)**

Le tabelle esistevano dalla seconda puntata, ma nessuna regola era scritta. Prima di far partire un agente,
l'assistente mi ha fatto tre domande. Su quale importo si calcola la percentuale? Sull'imponibile, mai sull'IVA.
Quando una provvigione diventa pagabile? Quando il cliente ha saldato la fattura. E se arriva una nota di credito?
Il sistema propone lo storno e io confermo.

Sono tre righe, ma cambiano tutto il calcolo. E non sono scelte tecniche: per questo non le ha prese l'assistente.

**Senza accordo non matura nulla (2:10–3:40)**

Il primo prompt parte da qui. Un accordo dice chi è l'agente, su cosa vale, cioè un contratto, un abbonamento o
tutte le fatture di un cliente, e quando matura: sul valore del contratto, sul fatturato o sull'incassato. Poi una
percentuale oppure un importo fisso, e un periodo di validità.

Guarda i vincoli che l'agente ha messo nel database. Due accordi uguali non possono sovrapporsi nel tempo. E dopo la
prima provvigione un accordo non si modifica più: si chiude e se ne apre uno nuovo. Così una riga già maturata non
cambia mai significato.

**Il calcolo, senza database (3:40–5:10)**

Le regole stanno in un file solo, senza database e senza framework. Gli importi sono centesimi interi: nessuna
virgola mobile, nessun arrotondamento a sorpresa.

Guarda questo caso. Una fattura da 1.000 euro più IVA, pagata in due rate. La provvigione è sull'incassato. Ogni
rata porta la sua quota di imponibile, e l'ultima prende il resto, così la somma non supera mai i 1.000 euro. È il
genere di caso che in una prova si scrive in dieci righe e in produzione si scopre dopo mesi.

**Il ricalcolo (5:10–6:20)**

Dopo ogni importazione da Fatture in Cloud parte un ricalcolo. Qui la fattura è emessa ma non pagata: la provvigione
è maturata. Segno l'incasso, rifaccio l'importazione: la stessa riga diventa liquidabile. Rifaccio il ricalcolo una
terza volta: non cambia nulla. Ripetibile, come l'importazione.

E se un incasso viene annullato dopo? Il sistema non storna da solo. Segna la riga come anomalia e me la mostra.

**La prova che falliva ogni tanto (6:20–7:20)**

Qui c'è un episodio che vale la puntata. L'agente ha consegnato dicendo: tutte le prove passano. L'assistente le ha
rieseguite, come fa sempre, e una è fallita. Due pagamenti dello stesso giorno tornavano in ordine casuale: a volte
la prova passava, a volte no.

Il secondo prompt non dice "sistema la prova". Dice: correggi la causa, controlla tutti gli altri elenchi, e fai
girare le prove tre volte di fila. Ne sono usciti altri due elenchi con lo stesso difetto.

**La pagina (7:20–9:10)**

Il terzo prompt costruisce la pagina. In alto il riepilogo per agente: maturato, liquidabile, pagato, stornato,
residuo. Sotto, le righe, ognuna con il rimando alla fattura o al contratto da cui nasce.

Creo un accordo: i campi cambiano secondo l'ambito e la misura. Poi apro "Da esaminare": c'è una nota di credito.
Scelgo la riga, storno 10 euro, confermo. Lo storno è una riga negativa collegata; l'originale resta com'era.

Infine registro un pagamento. Agente, data, importo, la prova, e le righe che copre. Leggi la frase sulla scheda: il
sistema non ha pagato nulla. Il bonifico l'ho fatto io, fuori. Il sistema lo registra dopo. E se storno una riga già
pagata, il residuo diventa negativo: una somma che l'agente deve restituire.

**Chiusura (9:10–10:00)**

Due cose restano aperte, e le dico. Il sistema non crea scadenze per pagare le provvigioni, perché non ho ancora
deciso ogni quanto pago e sopra quale soglia. E le azioni sulle provvigioni non finiscono ancora nel registro di
audit: chi ha confermato cosa è scritto sul singolo record.

Nella prossima puntata colleghiamo la posta, in sola lettura. A presto.
