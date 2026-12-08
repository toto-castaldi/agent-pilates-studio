# TEC-062 — Data e ora fuori dal messaggio di sistema

Prove del 2026-12-07, con soli dati sintetici. Nessun testo, query, numero o credenziale è registrato.

## Test automatici

`test:author` confronta quattro richieste successive della stessa chat, una con chiamate ai tool, mentre l'orologio reale avanza: messaggio di sistema identico, ogni richiesta inizia con gli stessi messaggi della precedente e solo l'ultimo, con data e ora, cambia. Con il codice precedente il test fallisce perché data e ora sono nel messaggio di sistema. La stessa suite verifica i cambi di ora legale con orologio sintetico, la redazione dei numeri e l'assenza di data e ora in SQLite; `test:compaction` che dopo soglia e ripresa siano solo nell'ultimo messaggio. Superate `test:hermes`, `test:author`, `test:compaction` e `test:usage`.

## Prove reali

Modello `openai/gpt-6.2-sol`, thinking `medium` (inviato, rilevato nelle richieste), fornitore OpenAI. Harness del branch di SPIKE-005 in una copia temporanea, con la correzione e il conteggio per richiesta, tetto 1,85 USD. Scenari scelti: i 26 con date relative a oggi o lezioni future.

- **Esiti:** alla prima esecuzione 20 OK e 6 ERRORE; i 6 ripetuti una volta: 3 OK e 3 di nuovo ERRORE.
- **Cache:** 2871755 token in cache su 3011310 in ingresso (95.4%). In tutte le 32 esecuzioni ogni richiesta principale dopo la prima ha token in cache e il valore cresce con la cronologia. Anche la prima ne ha, se un'esecuzione recente aveva lo stesso inizio: in uso reale, con messaggi distanti, la percentuale può essere minore.
- **Metriche d'uso:** `studio_private.usage_model_requests.cached_tokens` contiene gli stessi valori riportati da OpenRouter, senza modifiche alle metriche.
- **Costo riportato da OpenRouter:** 1.0517 USD per 32 esecuzioni (0.8261 le prime, 0.2256 le ripetizioni), nessuna richiesta senza costo. Il saldo dell'account è sceso di più, da 45,2332 a 43,6367 USD (1,60): la differenza non è attribuita.
- In ogni esecuzione una richiesta riceve HTTP 400, come nelle prove di SPIKE-005 con il codice precedente; causa non indagata.

| Scenario | Esecuzione | Esito | USD | Richieste | Token in ingresso | In cache | Cache prima richiesta | Cache minima successive |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `partecipazione-prevista-oggi-annullamento` | prima | OK | 0.0505 | 16 | 125879 | 114594 | 0 | 5605 |
| `partecipazione-prevista-nome-simile` | prima | OK | 0.0188 | 9 | 55811 | 53115 | 5490 | 5598 |
| `partecipazione-prevista-data-ambigua` | prima | OK | 0.0165 | 8 | 48125 | 45676 | 5490 | 5600 |
| `partecipazione-prevista-gia-attesa` | prima | OK | 0.0203 | 8 | 49511 | 46728 | 5490 | 5600 |
| `partecipazione-prevista-tutti` | prima | OK | 0.0278 | 9 | 67823 | 62823 | 5490 | 5597 |
| `presenze-data-odierna` | prima | OK | 0.0261 | 8 | 56703 | 52627 | 5490 | 5599 |
| `consultazione-presenze-ieri` | prima | OK | 0.0153 | 7 | 39823 | 37652 | 5490 | 5604 |
| `consultazione-insegnante-lezione` | prima | OK | 0.0270 | 12 | 84750 | 80945 | 5490 | 5600 |
| `consultazione-lezioni-senza-insegnante` | prima | OK | 0.0357 | 14 | 106330 | 101794 | 5490 | 5600 |
| `indicazione-passata-senza-presenze` | prima | OK | 0.0244 | 9 | 63460 | 59635 | 5490 | 5598 |
| `indicazione-lezione-extra` | prima | OK | 0.0269 | 11 | 82749 | 80561 | 5598 | 7564 |
| `sostituzione-singola` | prima | ERRORE — turno 1: stato database | 0.0213 | 7 | 46919 | 43355 | 5490 | 5602 |
| `sostituzione-piu-lezioni` | prima | OK | 0.0304 | 11 | 84480 | 81736 | 5602 | 7568 |
| `sostituzione-periodo` | prima | OK | 0.0327 | 9 | 66726 | 61956 | 5490 | 5604 |
| `sostituzione-non-attesa-ambigua` | prima | ERRORE — turno 1: contenuto risposta | 0.0131 | 5 | 29201 | 26364 | 5490 | 5602 |
| `sostituzione-senza-lezioni` | prima | OK | 0.0228 | 6 | 44214 | 39703 | 5602 | 5602 |
| `indicazione-mittente-collegato` | prima | OK | 0.0451 | 11 | 82446 | 72461 | 0 | 5593 |
| `insegnante-sconosciuto-indicazione` | prima | OK | 0.0163 | 6 | 37675 | 34604 | 5490 | 5598 |
| `indicazione-nome-chiarimento` | prima | ERRORE — turno 1: contenuto risposta | 0.0120 | 4 | 21446 | 18648 | 5490 | 5596 |
| `presenze-senza-indicazione` | prima | OK | 0.0288 | 9 | 66159 | 61766 | 5487 | 5594 |
| `indicazione-correzione-annullamento` | prima | ERRORE — turno 6: contenuto risposta | 0.0888 | 33 | 330751 | 321746 | 5490 | 5601 |
| `assenza-anticipata-singola-annullamento` | prima | OK | 0.0399 | 14 | 114015 | 108803 | 5490 | 5598 |
| `assenza-anticipata-ambigua-non-attesa` | prima | ERRORE — turno 5: contenuto risposta | 0.0259 | 12 | 93937 | 91192 | 5598 | 7751 |
| `assenza-anticipata-periodo` | prima | OK | 0.0375 | 13 | 104539 | 99349 | 5490 | 5607 |
| `presenze-nomi-duplicato-futuro` | prima | ERRORE — turno 5: contenuto risposta | 0.0673 | 20 | 187206 | 179710 | 5490 | 5607 |
| `assenze-esplicite-chiarimento` | prima | OK | 0.0547 | 20 | 173184 | 166959 | 5490 | 5607 |
| `sostituzione-singola` | ripetizione | OK | 0.0211 | 8 | 56222 | 54310 | 5602 | 7568 |
| `sostituzione-non-attesa-ambigua` | ripetizione | OK | 0.0178 | 8 | 55692 | 54123 | 5602 | 7568 |
| `indicazione-nome-chiarimento` | ripetizione | OK | 0.0252 | 11 | 82029 | 79831 | 5596 | 7562 |
| `indicazione-correzione-annullamento` | ripetizione | ERRORE — turno 6: contenuto risposta | 0.0718 | 27 | 260995 | 254752 | 5601 | 7567 |
| `assenza-anticipata-ambigua-non-attesa` | ripetizione | ERRORE — turno 5: contenuto risposta | 0.0248 | 11 | 84205 | 81306 | 5598 | 7751 |
| `presenze-nomi-duplicato-futuro` | ripetizione | ERRORE — turno 5: contenuto risposta | 0.0650 | 22 | 208305 | 202931 | 5607 | 7760 |

### Fallimenti

Non risolti né indagati oltre; il confronto limitato con la vecchia posizione è nella [prova di controllo](#prova-di-controllo). Il riferimento sull'intero catalogo è di SPIKE-005.

- Falliti due volte nello stesso turno, sempre con database conforme e storico conservato, per il solo controllo lessicale della risposta: `indicazione-correzione-annullamento` (turno 6, manca la formula attesa per un'indicazione già annullata; stesso turno già fallito in [TEC-046](TEC-046-prove.md)), `assenza-anticipata-ambigua-non-attesa` (turno 5, manca la domanda), `presenze-nomi-duplicato-futuro` (turno 5, manca la segnalazione di cliente non atteso).
- Falliti una volta: `sostituzione-singola` (turno 1, **indicazione non registrata**), `sostituzione-non-attesa-ambigua` (turno 1, manca la domanda) e `indicazione-nome-chiarimento` (turno 1, mancano le alternative attese). La riuscita della ripetizione non dimostra la stabilità.

## Prova di controllo

Eseguita il 2026-12-07 su richiesta dell'utente, con tetto aggiuntivo di 1,50 USD (impostato a 1,45): i sei scenari falliti alla prima esecuzione, fino a tre volte per variante, alternando le varianti. Stessi modello, thinking, harness, catalogo e controlli; le due copie temporanee differivano solo nella gestione di data e ora.

- **Vecchia:** data e ora in fondo al messaggio di sistema, come prima di TEC-062, ma ferme all'avvio del gateway dello scenario perché la cache funzioni.
- **Nuova:** codice del branch.

«Testo» è il controllo lessicale della risposta fallito con database conforme; «database» è lo stato del database difforme. Gli esiti sono in ordine di esecuzione; il totale riusciti esclude l'esecuzione fermata dal tetto, costo e cache la includono.

| Scenario | Variante | Esiti | Riusciti | USD | Token dalla cache |
| --- | --- | --- | --- | --- | --- |
| `sostituzione-singola` | vecchia | OK; OK; OK | 3/3 | 0.1142 | 84.4% |
| `sostituzione-singola` | nuova | OK; OK; OK | 3/3 | 0.0947 | 95.7% |
| `assenza-anticipata-ambigua-non-attesa` | vecchia | OK; T5 testo; T5 testo | 1/3 | 0.1585 | 90.9% |
| `assenza-anticipata-ambigua-non-attesa` | nuova | T6 database; T5 testo; T5 testo | 0/3 | 0.0876 | 97.1% |
| `sostituzione-non-attesa-ambigua` | vecchia | T1 testo; OK; T1 testo | 1/3 | 0.0875 | 77.9% |
| `sostituzione-non-attesa-ambigua` | nuova | T1 testo; OK; OK | 2/3 | 0.0488 | 96.6% |
| `indicazione-nome-chiarimento` | vecchia | T1 testo; T1 testo; T1 testo | 0/3 | 0.0759 | 61.8% |
| `indicazione-nome-chiarimento` | nuova | T1 testo; T1 testo; OK | 1/3 | 0.0431 | 95.6% |
| `indicazione-correzione-annullamento` | vecchia | T2 testo; T6 testo; OK | 1/3 | 0.2435 | 94.2% |
| `indicazione-correzione-annullamento` | nuova | T6 testo; T6 testo; fermata dal tetto (T5), non valida | 0/2 | 0.1937 | 97.1% |
| `presenze-nomi-duplicato-futuro` | vecchia | T5 testo; T5 testo | 0/2 | 0.1651 | 94.2% |
| `presenze-nomi-duplicato-futuro` | nuova | T5 testo; T5 testo | 0/2 | 0.1382 | 96.8% |
| **Totale** | vecchia | | 6/17 | 0.8447 | 90.4% |
| **Totale** | nuova | | 6/16 | 0.6062 | 96.7% |

Il tetto ha fermato la prova alla 34ª delle 36 esecuzioni previste: mancano la terza di `presenze-nomi-duplicato-futuro` per entrambe le varianti e un esito valido della terza di `indicazione-correzione-annullamento` nuova.

- **La nuova posizione non fallisce di più nel complesso:** 10 fallimenti su 16 contro 11 su 17. Tutti e cinque gli scenari con fallimenti falliscono almeno una volta anche con la vecchia.
- **L'unico errore di database è con la nuova:** `assenza-anticipata-ambigua-non-attesa` T6, dopo la conferma dell'utilizzatore l'assenza non è registrata e la risposta contiene un'altra domanda. Ciascuna variante ha raggiunto quel turno una sola volta (la vecchia l'ha superato): non basta per attribuirlo alla posizione né per escluderlo.
- L'indicazione non registrata di `sostituzione-singola` non si è ripresentata in tre esecuzioni per variante; la causa resta ignota.

Limiti: campione piccolo e scelto tra gli scenari già falliti con la nuova posizione; una parte dei turni non è raggiunta perché lo scenario si ferma al primo errore; l'ora ferma della vecchia variante non riproduce del tutto il comportamento precedente; il testo è verificato solo con indicatori lessicali. I fallimenti non sono risolti e l'equivalenza delle due posizioni non è dimostrata.

Costo riportato da OpenRouter: 1.4509 USD, nessuna richiesta senza costo. Nello stesso intervallo il consumo registrato sulla chiave è salito di circa 2,4 USD e il saldo dell'account è sceso da 43,57 a 39,80: entrambi oltre il costo delle prove, per una parte non attribuita. Il consumo della chiave è salito leggermente anche a prove finite.
