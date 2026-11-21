# Puntata 44 — Il consuntivo dell'offerta

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni trattativa ha il suo consuntivo: che strada ha fatto dal lead alla chiusura, quanto tempo
ci è voluto, quanto sono costati gli agenti, quante volte è dovuto intervenire il proprietario e quale margine era
previsto. Una pagina d'insieme mette in fila gli indicatori che la baseline chiede per il primo caso d'uso. Tutto lo
calcola il codice, nessun modello. Il margine effettivo non si misura ancora, e la pagina lo dice.

## Prompt ottimizzati

### Prompt 1 — Consuntivo della trattativa e indicatori

Origine: richiesta del proprietario del 21/11/2026 («Ok, continuiamo», scelto «Consuntivo dell'offerta»).
Riferimenti: la baseline, sezione 17 (UC 01: «CRM e consuntivo (prova e metriche)»; KPI: tempo di qualificazione,
costo per offerta accettata, conversione, margine previsto contro effettivo, interventi umani per pratica; «una
proposta pronta per approvazione … non si contabilizza come ricavo»), e la regola 1. Il progetto di dettaglio lo ha
scritto l'assistente. Eseguito da un agente con il modello Opus 5.5.

```text
Aggiungi il consuntivo della trattativa e gli indicatori del primo caso d'uso. Solo letture e calcoli del codice,
nessun modello, nessuna chiamata vera.

1. La data di chiusura: una trattativa vinta o persa registra quando si è chiusa, imposta dal database; quelle chiuse
   prima restano senza data e lo si dice.
2. Il consuntivo di una trattativa, calcolato alla lettura e mai salvato:
   - il percorso con le date: arrivo del lead, prima qualificazione, stima, parere, valutazione, versioni, primo invio,
     chiusura;
   - i tempi: qualificazione, dall'arrivo al primo invio, dal primo invio alla chiusura;
   - il costo degli agenti in euro esatti, per compito: addebitato e ancora prenotato;
   - gli interventi del proprietario: versioni create, consensi decisi, rapporti chiesti a mano;
   - il margine previsto della versione inviata, come lo calcola già il codice;
   - il margine effettivo: «non ancora misurabile», con il motivo (mancano le ore consuntivate).
3. Gli indicatori per anno: conversione, costo per offerta accettata, tempo medio di qualificazione, interventi per
   trattativa, margine previsto medio delle vinte. Mai una media su dati insufficienti: il motivo in parole.
4. Nella scheda della trattativa la sezione «Consuntivo»; nel CRM la pagina degli indicatori, con i rimandi alle
   trattative contate.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser. Riferisci l'esito reale.
```

## Scaletta

- **0:00–1:00** · Il primo caso d'uso finisce con il consuntivo: prova e metriche.
- **1:00–2:30** · Una data che mancava: quando si chiude una trattativa.
- **2:30–5:00** · Il consuntivo di una trattativa: percorso, tempi, costi degli agenti, interventi.
- **5:00–6:30** · Margine previsto ed effettivo: perché il secondo oggi non si può misurare.
- **6:30–8:30** · Gli indicatori dell'anno e le regole contro le medie su pochi dati.
- **8:30–10:00** · Nel browser: la sezione «Consuntivo» e la pagina degli indicatori.

## Testo completo

Il primo caso d'uso della baseline non finisce con l'invio dell'offerta. L'ultimo passo si chiama «CRM e consuntivo»:
prova e metriche. Oggi lo aggiungiamo.

Per cominciare mancava un dato semplice: quando una trattativa si chiude. Da oggi, quando la segniamo vinta o persa, il
database registra la data. Le trattative chiuse prima non l'hanno, e la pagina lo dice invece di inventarla.

Il consuntivo di una trattativa racconta la sua strada: quando è arrivato il lead, quando il CMO l'ha qualificato,
quando sono arrivati la stima del CTO, il parere del CFO e la valutazione del CEO, quando è partita la prima offerta e
quando si è chiusa. Da queste date escono i tempi. Poi i costi: quanto hanno speso gli agenti sui modelli per questa
trattativa, compito per compito, in euro esatti. E gli interventi del proprietario: quante versioni ha scritto, quanti
consensi ha deciso, quanti rapporti ha chiesto.

Il margine previsto c'è già: lo calcola il codice sulla versione inviata. Il margine effettivo no, perché per misurarlo
servono le ore davvero lavorate, e oggi il sistema non le registra. La pagina scrive «non ancora misurabile» e dice
perché.

Gli indicatori dell'anno sono quelli della baseline: conversione, costo per offerta accettata, tempo di qualificazione,
interventi per trattativa, margine previsto. Con pochi dati una media inganna, quindi il codice non la calcola e
spiega il motivo.

Nel browser vediamo la sezione «Consuntivo» nella scheda della trattativa e la pagina degli indicatori nel CRM.
