# Puntata 57 — La riconciliazione

Durata prevista: circa 10 minuti.

## Obiettivo

Alla fine della puntata ogni rata di una fattura si può collegare al movimento che l'ha pagata, in banca o in PayPal. Il
codice propone gli abbinamenti, il proprietario li conferma. La pagina mostra che cosa non torna: rate pagate in Fatture
in Cloud senza un movimento, movimenti senza fattura, rate già pagate in banca ma non ancora in Fatture in Cloud. Queste
ultime saranno le scritture verso Fatture in Cloud della prossima puntata.

## Prompt ottimizzati

### Prompt 1 — Abbinare rate e movimenti

Origine: richiesta del proprietario del 23/11/2026 («riconciliare fatture inviate con incassi e fatture ricevute con i
pagamenti») e segnalazione del 24/11/2026 («ho caricato gli estratti ma non ha effettuato la riconciliazione delle
fatture con i pagamenti»). Il proprietario ha scelto di farla prima delle spese («Prima la riconciliazione»). Decisioni
già prese: il codice propone, il proprietario conferma; valgono le regole 1 e 11. Il progetto di dettaglio lo ha scritto
l'assistente. Esegue un agente con il modello Opus 5.5.

```text
Collega le rate delle fatture emesse e ricevute ai movimenti di banca e PayPal. Nessun servizio esterno, nessun
modello, nessuna scrittura su Fatture in Cloud.

1. Abbinamento:
   - un abbinamento confermato lega uno o più movimenti a una o più rate, con l'importo assegnato a ciascuna coppia;
   - verso coerente: le fatture emesse con le entrate, le ricevute con le uscite, le note di credito al contrario;
   - mai oltre l'importo del movimento né oltre quello della rata;
   - fuori i movimenti in un giroconto confermato e le rate rimosse o stornate;
   - in altra valuta si confronta l'importo d'origine del movimento PayPal;
   - nessuna cancellazione: si annulla con un motivo; si scarta una proposta con un motivo.
2. Proposte calcolate dal codice, mai confermate da sole:
   - stesso importo; un movimento che paga più rate della stessa controparte;
   - punteggio solo per ordinare: data vicina al pagamento registrato in Fatture in Cloud o alla scadenza, nome della
     controparte, numero della fattura nella causale o nel riferimento (anche la «N. fattura pro-forma» di PayPal);
   - proposte in concorrenza segnate come ambigue.
3. Situazione, calcolata alla lettura:
   - per rata: abbinata, abbinata in parte, pagata in Fatture in Cloud senza movimento, pagata in banca ma non in Fatture
     in Cloud, aperta;
   - per movimento: abbinato, in parte, giroconto, senza fattura.
4. Interfaccia:
   - pagina «Riconciliazione» in Banca: riepilogo, proposte con «Conferma» e «Scarta», abbinamenti confermati con
     «Annulla», elenchi di ciò che non torna;
   - abbinamento a mano dalla scheda del movimento, anche parziale;
   - nella scheda della fattura e in quella del movimento i collegamenti.

Verifica: typecheck, build, prove e prove su PostgreSQL; prova nel browser anche sul telefono. Riferisci l'esito reale.
```

### Prompt 2 — Proposte sicure e conferme in blocco

Origine: richiesta del proprietario del 25/11/2026 («nella riconciliazione evidenzia le fatture associate
automaticamente; inserisci un check per le operazioni multiple»), con le scelte «proposte sicure in risalto» e
«conferma e scarta».

> Nella riconciliazione le proposte sono decine e quasi tutte ovvie. Rendi visibili quelle sicure e lascia al
> proprietario confermarle o scartarle in blocco, senza che il codice decida da solo.
>
> 1. **Grado della proposta**, regola pura in `packages/core/src/payment-match-rules.ts`: `confidence` è `sure`,
>    `likely` o `to_choose`. È `to_choose` ogni proposta ambigua. È `sure` solo se non è ambigua, se il suo movimento e
>    le sue rate non compaiono in nessun'altra proposta, se le date distano al più `PAYMENT_MATCH_NEAR_DAYS` giorni e se
>    c'è almeno un riscontro sul documento (numero della fattura nella causale o nel riferimento, oppure nome della
>    controparte uguale o nella causale). Le altre sono `likely`. Il grado esce nei contratti e nell'API, con i suoi
>    motivi in codici chiusi. Serve a ordinare e a evidenziare: non conferma niente.
> 2. **Evidenza**: nell'elenco delle proposte le sicure hanno il segno «Proposta sicura» e la riga in risalto. Il
>    segno non si affida al solo colore (icona più testo). Le «da scegliere» restano segnate come oggi. C'è un filtro
>    per grado (`?grado=sure|likely|to_choose`) con la regola comune degli elenchi.
> 3. **Operazioni multiple**: una casella per ogni proposta sicura o probabile, nessuna spuntata all'apertura; le «da
>    scegliere» non hanno la casella e si decidono una per una. «Seleziona le sicure» spunta le sole sicure della
>    pagina; «Togli la selezione»; conteggio e somma delle scelte, in centesimi esatti, solo come aiuto.
>    «Conferma le scelte» chiede una conferma che ripete quante sono, la somma e le fatture. «Scarta le scelte» chiede
>    un solo motivo obbligatorio per tutte, più la conferma.
> 4. **API**: `POST /payment-matches/batch` (al più 50 proposte, ciascuna con le sue assegnazioni) e
>    `POST /payment-matches/discard/batch` (al più 50, un solo motivo). Ogni proposta ha la sua transazione e le regole
>    di sempre (guardiani del database, lock consultivo, residui). L'esito è per proposta, riuscita o rifiutata con il
>    codice: una che fallisce non ferma le altre e non annulla quelle già confermate. Le conferme in corsa non danno
>    doppi abbinamenti. Le richieste passano sotto `OwnerSessionGuard`, con l'azienda dalla sessione.
> 5. **Esito**: la pagina ricaricata dice quante confermate, quante scartate e quante non riuscite, con il motivo in
>    parole per ognuna.
>
> Nessun modello, nessuna scrittura su Fatture in Cloud, nessuna conferma automatica. Prove: regola del grado,
> batch con riuscite e rifiuti misti su PostgreSQL reale, moduli e demo in `/anteprima-stile`, telefono compreso.

## Scaletta

- **0:00–1:30** · Il problema: Fatture in Cloud dice «pagata», ma dov'è il movimento?
- **1:30–3:30** · L'abbinamento: rate, movimenti, importi assegnati, verso, valuta.
- **3:30–5:30** · Le proposte del codice e il punteggio che serve solo a ordinare.
- **5:30–7:30** · Che cosa non torna: le quattro situazioni delle rate e dei movimenti.
- **7:30–9:30** · Nel browser: conferma, scarto, abbinamento parziale, annullamento.
- **9:30–10:00** · Prossima puntata: scrivere in Fatture in Cloud i pagamenti trovati, con il consenso.

## Testo completo

In Fatture in Cloud quasi tutte le rate risultano pagate. Ma «pagata» è una dichiarazione: la prova è il movimento in
banca o in PayPal. Oggi colleghiamo le due cose.

Un abbinamento lega uno o più movimenti a una o più rate e dice quanto di ogni movimento va a ogni rata. Così un bonifico
che paga tre fatture dello stesso cliente è un abbinamento solo, e un pagamento in due tranche anche. Il codice controlla
il verso, gli importi e che un giroconto non diventi un pagamento. Le spese in dollari pagate con PayPal si confrontano
con l'importo d'origine.

Le proposte le calcola il codice: stesso importo, poi un punteggio che serve solo a metterle in ordine, con la data, il
nome della controparte e il numero della fattura nella causale. Nessuna proposta diventa un abbinamento da sola: conferma
il proprietario.

Alla fine la pagina dice che cosa non torna: le rate pagate in Fatture in Cloud senza un movimento, i movimenti senza
fattura e le rate già pagate in banca ma ancora aperte in Fatture in Cloud. Queste ultime, nella prossima puntata,
diventeranno scritture verso Fatture in Cloud, con il consenso del proprietario.
