# Puntata 23 — Permessi in una riga

Durata prevista: circa 10 minuti.

Stato: in scrittura. Per ora contiene il primo prompt; obiettivo definitivo, scaletta e testo completo arrivano con gli
altri prompt della puntata.

## Obiettivo

Alla fine della puntata la pagina «Agenti e permessi» si legge in una schermata: ogni permesso occupa una riga e si apre
solo quando serve.

## Prompt ottimizzati

### Prompt 1 — Ogni permesso si apre e si chiude

Origine: richiesta del proprietario del 16/11/2026 ("in impostazione in Agenti e permessi fai in modo che ogni permesso
sia collapsible per recuperare spazio verticale"). Eseguito da un agente con il modello Opus 5.5.

```text
Nella pagina «Agenti e permessi» ogni permesso deve potersi aprire e chiudere, per recuperare spazio in verticale.

Contesto: oggi ogni permesso è un riquadro sempre aperto con sette righe di dettaglio e i suoi pulsanti. Con più di
dieci permessi concessi la pagina è lunga molte schermate e per trovare un permesso bisogna scorrerla tutta.

Cosa fare:
1. Ogni permesso diventa una sezione comprimibile, chiusa all'apertura della pagina. Usa l'elemento nativo del browser,
   senza JavaScript: funziona con la tastiera e con i lettori di schermo senza altro lavoro.
2. La riga chiusa deve bastare a decidere se aprire: nome dell'operazione, livello massimo, risorse ammesse in breve e
   stato (in vigore, sospeso, scaduto). Uno stato che non è «in vigore» si deve vedere senza aprire.
3. Aperto, il permesso mostra esattamente ciò che mostra oggi: gli stessi dati e gli stessi pulsanti (sospendi,
   riattiva, revoca), con le stesse conferme.
4. Lo stesso componente serve anche i permessi di agenti non registrati.
5. Su uno schermo stretto la riga chiusa va a capo in modo ordinato, senza scorrimento orizzontale.

Vincoli: nessuna modifica all'API, al Governor o alla policy; nessun dato nuovo né ricalcolato; nessuna libreria; solo
i colori già definiti; nessun contorno sulle superfici, come nel resto dell'interfaccia; testi in italiano.

Verifica: typecheck, build e prove, con una prova del componente chiuso e aperto; poi nel browser su porte libere con un
database usa e getta, a larghezza piena e da telefono. Riferisci l'esito reale e ciò che non hai potuto provare.
```
