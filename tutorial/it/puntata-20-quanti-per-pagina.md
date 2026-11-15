# Puntata 20 — Quanti per pagina

Durata prevista: circa 10 minuti.

Stato: in scrittura. Scaletta e testo completo si scrivono a lavoro concluso.

## Obiettivo

Alla fine della puntata ogni elenco dell'interfaccia lascia scegliere quanti elementi mostrare: 25, 50, 100 o tutti,
con 50 come scelta predefinita.

## Prompt ottimizzati

### Prompt 1 — La scelta in tutti gli elenchi

Origine: richiesta del proprietario ("su tutti gli elenchi inserisci il numero di elementi 25/50/100/tutti, standard
50"). Eseguito da un agente con il modello Opus 5.5.

```text
Dai a tutti gli elenchi a pagine la scelta di quanti elementi mostrare: 25, 50, 100 o tutti. Predefinito 50.

Contesto: l'interfaccia ha una ventina di elenchi a pagine, ognuno con la sua dimensione di pagina scritta nel codice.
L'API accetta un numero di elementi con un massimo, e non accetta richieste senza limite.

Decisioni già prese:
- Una sola regola e un solo componente per tutti gli elenchi: niente copie pagina per pagina.
- La scelta sta nell'indirizzo della pagina e si conserva cambiando pagina, filtro, ricerca o ordine; cambiandola si
  torna alla prima pagina. Un valore non ammesso nell'indirizzo vale come quello predefinito.
- «Tutti» non è «senza limite»: l'API ha un tetto dichiarato, uguale per tutti gli elenchi. Se un elenco lo supera,
  la pagina lo dice e offre le pagine, invece di tagliare in silenzio.
- I totali e i conteggi che riguardano l'intero insieme filtrato non cambiano con la scelta.
- Le sezioni brevi dentro le schede, che non hanno pagine, restano come sono.
- Il comando si usa da tastiera e dice a un lettore di schermo cosa fa; da telefono non allarga la pagina.

Cosa fare:
1. Elenca tutti gli elenchi a pagine dell'interfaccia e, per ciascuno, il limite che l'API accetta oggi.
2. API: il massimo comune e il tetto di «tutti», con le prove.
3. Interfaccia: il componente, la lettura del parametro, e ogni elenco che li usa.

Vincoli: prove prima del codice; nessun elenco dimenticato; nessun cambio a ciò che gli elenchi mostrano.

Verifica: typecheck, build, prove e prove su database; nel browser tre elenchi diversi con le quattro scelte, e un
elenco che supera il tetto.
```
