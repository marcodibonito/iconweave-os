# Puntata 56 — Il conto PayPal

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata PayPal è un conto come la banca: il proprietario carica il CSV delle attività di PayPal, le
commissioni restano distinte e le ricariche dalla banca si riconoscono come giroconti. Il codice propone le coppie tra
il movimento «PAYPAL» dell'estratto bancario e la ricarica in PayPal, e il proprietario le conferma. Così, nelle
prossime puntate, le spese non vengono contate due volte e ogni pagamento PayPal si potrà abbinare alla sua fattura.

## Prompt ottimizzati

### Prompt 1 — PayPal come conto, commissioni e giroconti

Origine: domanda del proprietario del 23/11/2026.

> Nell'estratto conto della banca ho movimenti di pagamento associati a paypal per associare il pagameto paypal alla
> fattura ricevuta ho bisogno anche dell'estratto conto di paypal. Come possiamo risolvere?

Il proprietario ha scelto la proposta dell'assistente, «Sì, prima PayPal»: PayPal come conto, con l'estratto da file
come per la banca, prima delle spese. Valgono le regole 1 e 8. Il progetto di dettaglio lo ha scritto l'assistente.
Esegue un agente con il modello Opus 5.5.

```text
Aggiungi PayPal come conto, accanto ai conti bancari. Nessun servizio esterno: il CSV delle attività lo scarica e lo
carica il proprietario.

1. Tipo del conto «banca» o «PayPal»:
   - il conto PayPal non ha IBAN e si riconosce da un'etichetta scelta dal proprietario;
   - il CAMT.053 vale solo per la banca.
2. Lettura del CSV delle attività di PayPal:
   - un profilo PayPal proposto, che il proprietario conferma guardando l'anteprima del suo file;
   - lordo, commissione e netto, con la commissione come movimento distinto collegato;
   - identificativo della transazione e di quella di riferimento, usato anche per la deduplica;
   - solo le transazioni completate, le altre saltate e contate;
   - nelle altre valute vale la riga in euro della conversione, con l'importo originale come informazione;
   - saldo progressivo controllato quando c'è.
3. Giroconti:
   - una ricarica dalla banca in PayPal e un prelievo verso la banca sono giroconti;
   - il codice propone le coppie con il movimento opposto dell'estratto bancario: stesso importo, segno opposto, date
     vicine;
   - il proprietario le conferma o le scarta, mai in automatico;
   - un movimento sta in un solo giroconto;
   - le coppie confermate non saranno né spese né incassi.
4. Interfaccia:
   - conti divisi per tipo;
   - il profilo PayPal proposto;
   - i movimenti con commissione e valuta originale;
   - la pagina «Giroconti» con le proposte e le coppie confermate, con conferma.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

### Prompt 2 — Il profilo PayPal provato su un file vero

Origine: il proprietario ha caricato un rapporto vero delle attività di PayPal e ha chiesto una valutazione («vuoi fare
una valutazione di questo file per paypal»). L'assistente lo ha letto in locale con il lettore di Iconweave, senza
salvarlo, e ha trovato due problemi. Il proprietario ha risposto «Sì, correggi». Esegue un agente con il modello Opus 5.5.

```text
Correggi la lettura del rapporto delle attività di PayPal secondo il file vero. I dati del file non entrano nel
repository: le prove usano un esempio inventato con la stessa struttura.

1. Profilo proposto in italiano, ora verificato:
   - nel file non c'è la colonna «Stato» (il rapporto ha solo operazioni completate): il profilo la lascia vuota;
   - il tipo della transazione sta nella colonna «Descrizione», che fa anche da causale;
   - «N. fattura pro-forma» (numero d'ordine o di fattura del fornitore) diventa il riferimento del movimento;
   - le intestazioni «Lordo » e «Tariffa » hanno uno spazio in fondo: devono continuare a funzionare;
   - il profilo inglese segue la stessa struttura, ma resta dichiarato «non verificato».
2. Spese in altra valuta:
   - nel pagamento in dollari il «Codice transazione di riferimento» contiene il codice dell'accordo di addebito o è
     vuoto; per ogni pagamento ci sono due righe in euro con lo stesso riferimento, la conversione e la ricarica dalla
     banca, alla stessa data e ora; i rimborsi usano il riferimento del pagamento originale, anche mesi dopo;
   - la riga in euro della conversione deve ricevere importo e valuta d'origine e il nome del fornitore; la ricarica no;
   - le righe in dollari collegate si contano come convertite, mai come «non convertite»;
   - se il collegamento non è sicuro, nessun collegamento e nessun errore.
3. Prove con esempi inventati: pagamento con accordo di addebito, pagamento senza riferimento, rimborso di un pagamento
   presente e di uno assente, ricarica con carta, saldo progressivo che torna.

Verifica: typecheck, build, prove e prove su PostgreSQL; riletto il file vero in locale, senza salvarlo. Riferisci
l'esito reale.
```

## Scaletta

- **0:00–1:30** · Il problema: in banca c'è solo «PAYPAL», la spesa vera sta dentro PayPal.
- **1:30–3:30** · PayPal come conto: niente IBAN, un CSV delle attività, un profilo proposto da confermare.
- **3:30–5:30** · Lordo, commissione, netto; le altre valute; i doppioni.
- **5:30–7:30** · I giroconti: proposte del codice, conferma del proprietario.
- **7:30–9:30** · Nel browser: conto PayPal, caricamento, giroconti.
- **9:30–10:00** · Prossima puntata: le spese, senza contare due volte.

## Testo completo

Nell'estratto conto della banca c'è una riga «PAYPAL» da qualche decina di euro. Ma quale fattura ha pagato? La banca
non lo sa: ha solo ricaricato PayPal. Il pagamento vero è avvenuto dentro PayPal, verso un fornitore.

La soluzione è trattare PayPal come un conto. Il proprietario scarica il CSV delle attività e lo carica, come fa con la
banca. Per leggerlo c'è un profilo già proposto, che il proprietario conferma guardando l'anteprima del suo file.

PayPal ha tre particolarità. Separa lordo, commissione e netto, e la commissione diventa un movimento a parte. Paga in
altre valute, e allora vale la riga in euro della conversione. E ha le ricariche dalla banca, che non sono spese:
sono giroconti tra due conti dell'azienda.

Il codice propone le coppie: il movimento «PAYPAL» in banca e la ricarica in PayPal, stesso importo, segno opposto,
date vicine. Il proprietario le conferma. Da quel momento quei due movimenti non contano né come spesa né come incasso.

Nel browser creiamo il conto PayPal, carichiamo il file e confermiamo un giroconto. Nella prossima puntata nascono le
spese, senza doppioni.
