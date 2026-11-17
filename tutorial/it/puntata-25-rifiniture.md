# Puntata 25 — Rifiniture

Durata prevista: circa 10 minuti.

Stato: in scrittura. Per ora contiene il primo prompt; obiettivo definitivo, scaletta e testo completo arrivano con gli
altri prompt della puntata.

## Obiettivo

Alla fine della puntata i punti lasciati aperti dalle due puntate precedenti sono chiusi: il logo è vettoriale, nel
tema Blue le etichette di informazione si distinguono, e le cinque icone dubbie hanno un'icona scelta.

## Prompt ottimizzati

### Prompt 1 — Logo vettoriale, etichette del Blue, cinque icone

Origine: richiesta del proprietario del 17/11/2026, in risposta ai punti aperti ("1. nel tema Blue cambia il colore
delle etichette informazione 2. il logo in svg è nella cartella public sotto svg 3. Sostituisci le icone indicate").
Il colore nuovo delle etichette e le cinque icone li ha scelti l'assistente, perché la richiesta non li indicava.
Eseguito da un agente con il modello Opus 5.5.

```text
Chiudi tre punti rimasti aperti nell'interfaccia.

1. Logo. Il proprietario ha messo il logo vettoriale in `public/SVG/logo.svg`. Usalo nella fascia al posto del PNG:
   un'immagine vettoriale è nitida a ogni densità, quindi può tornare larga quanto le voci del menu. Le proporzioni
   si leggono dal file, e una prova fallisce se quelle dichiarate non coincidono. Il nome della cartella è in
   maiuscolo: l'indirizzo deve rispettarlo, perché sul server le maiuscole contano. Il file si deve vedere anche senza
   sessione, come il PNG. Prima di usarlo controlla che dentro non ci siano script né riferimenti esterni.

2. Tema Blue. Le etichette «informazione» sono blu su un tema blu e si confondono con quelle d'accento. Nel solo tema
   Blue cambia i tre colori di «informazione» con un viola, lontano sia dal blu del tema sia dai colori degli altri
   stati. Il tema Green non cambia. I contrasti passano con le soglie di sempre.

3. Icone. Cinque icone erano «la più vicina»: sostituiscile con queste, verificando che esistano nel pacchetto
   installato. Note: foglietto adesivo. Agente di vendita: tesserino orizzontale. Contratti: pergamena con testo.
   F24: edificio pubblico. Cruscotto: colonne senza assi. Se un nome non esiste, scegli il più vicino e dimmelo.

Vincoli: nessuna libreria; le icone si scelgono solo nel loro file; nessun file del proprietario modificato; aggiorna
la descrizione dello stile.

Verifica: typecheck, build e prove. Riferisci l'esito reale, i colori scelti con i contrasti e i nomi delle icone.
```
