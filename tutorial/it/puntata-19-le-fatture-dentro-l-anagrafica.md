# Puntata 19 — Le fatture dentro l'anagrafica

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata la scheda di un cliente e quella di un fornitore mostrano le loro fatture, con i totali, e
dall'elenco delle fatture si può filtrare per controparte.

## Prompt ottimizzati

### Prompt 1 — Le fatture nella scheda di clienti e fornitori

Origine: richiesta del proprietario ("nell'area anagrafica, nella scheda dei clienti e fornitori, inserire anche le
fatture relative"). Eseguito da un agente con il modello Opus 5.5.

```text
Mostra nella scheda di un cliente e in quella di un fornitore le fatture che li riguardano.

Contesto: le fatture arrivano da Fatture in Cloud già collegate al cliente o al fornitore. L'API dell'elenco sa
filtrare per controparte e restituisce i totali dell'insieme filtrato; la pagina delle fatture invece quel filtro non
lo offre, e per questo alcuni rimandi del cruscotto oggi portano a un elenco approssimato, cercato per nome.

Decisioni già prese:
- Nella scheda del cliente le fatture emesse a lui; in quella del fornitore le fatture ricevute da lui. Per un agente
  di vendita, che è un fornitore, le sue fatture ricevute come per gli altri.
- Si vedono le più recenti, con le stesse colonne e le stesse regole dell'elenco delle fatture: imponibile e IVA,
  totale, dovuto, residuo, stato, note di credito in rosso con il meno. E la riga di totale su tutte le fatture della
  controparte, non solo su quelle mostrate.
- Un rimando porta all'elenco completo delle fatture già filtrato su quella controparte, per identificativo e non per
  nome. Lì restano disponibili la fascia dei mesi e gli altri filtri.
- La scheda non calcola: totali e stati vengono dall'API.
- Chi non ha fatture lo dice in parole, senza una tabella vuota.

Cosa fare:
1. La pagina delle fatture accetta il filtro per cliente o fornitore, lo mostra in chiaro con il nome e lo si può
   togliere; fascia dei mesi, totali ed elenco lo rispettano.
2. La sezione delle fatture nelle due schede, con il rimando all'elenco filtrato.
3. I rimandi del cruscotto verso le fatture di un cliente o di un fornitore usano il filtro esatto.

Vincoli: riusa i componenti dell'elenco, non una seconda tabella scritta da capo; nessuna modifica all'API se quello
che serve c'è già; isolamento tra aziende; leggibile da telefono.

Verifica: typecheck, build, prove e prove su database se tocchi l'API; nel browser, il totale nella scheda di un
cliente uguale a quello dell'elenco filtrato su di lui.
```
