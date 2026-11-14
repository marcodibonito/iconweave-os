# Puntata 17 — Il cruscotto del CFO

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata la sezione Amministrazione si apre con un cruscotto che dice come sta l'azienda, come sta
andando e dove conviene guardare, con numeri calcolati dal sistema e mai da un modello.

## Prompt ottimizzati

### Prompt 1 — I numeri del cruscotto

Origine: richiesta del proprietario ("nella sezione amministrativa inserisci una dashboard, ed ora comportandoti come
CFO, decidi cosa è più utile mostrare per valutare la situazione e l'andamento della società e dove magari si
potrebbe migliorare"), ottimizzata con i dati che il sistema ha davvero e con la regola che provvigioni, residui e
riconciliazioni li calcola codice deterministico. Eseguito da un agente con il modello Opus 5.5.

```text
Costruisci i numeri del cruscotto dell'amministrazione: regole pure e un indirizzo dell'API.

Contesto: il sistema ha fatture emesse e ricevute con imponibile, IVA, rate, scadenze e pagamenti; F24; abbonamenti
venduti e acquistati; contratti; provvigioni; trattative. Non ha il saldo di banca, né i costi che non passano da
fatture. Un cruscotto che promette più di quello che i dati sanno è peggio di nessun cruscotto.

Decisioni già prese:
- Nove blocchi: andamento di ricavi e costi; crediti; debiti; cassa attesa; stima dell'IVA; concentrazione di clienti
  e fornitori; ricorrente; vendite in arrivo; segnali.
- Ricavi e costi sono imponibili, per data del documento, con le note di credito sottratte. Il margine è la loro
  differenza e si chiama «da fatture».
- Crediti e debiti si leggono dalle rate valide: scaduto, fasce di anzianità, tempi medi di incasso e di pagamento.
  Un tempo medio con pochi dati non si mostra: si dice che i dati non bastano.
- La cassa attesa somma ciò che scade nei prossimi 30, 60 e 90 giorni. Non è un saldo.
- La stima dell'IVA è indicativa e lo dice.
- I segnali sono regole con soglie dichiarate, non opinioni: ogni segnale porta il numero e la soglia.
- Solo euro negli aggregati; il resto si conta a parte, senza conversioni. «Oggi» è nel fuso di Roma.
- Nessun modello AI, in nessun punto.

Cosa fare:
1. Le regole pure: fasce, tempi medi, variazioni, quote, segnali, con le soglie come costanti nominate.
2. La lettura dal database, con poche letture aggregate.
3. L'indirizzo dell'API per un anno scelto, con ogni numero accompagnato da ciò che serve per capirlo: periodo,
   quanti documenti, cosa è escluso.

Vincoli: prove prima del codice; importi esatti; isolamento tra aziende; ogni numero del cruscotto deve potersi
ritrovare negli elenchi che già esistono.

Verifica: typecheck, build, prove e prove su database, con l'esito reale e ciò che i dati non permettono di dire.
```
