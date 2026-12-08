# SPIKE-005 — Modello e livello di thinking più economici con qualità sufficiente

- **Date:** 2026-12-08
- **Outcome:** Positive — `openai/gpt-6.1-terra` con thinking `medium` costa il 48% in meno per turno del modello attuale, con esiti complessivi quasi uguali; l'utente l'ha scelto come primo passo, con gli errori residui da mitigare negli item successivi.
- **Requirements:** REQ-AGENT-002, REQ-NFR-006, REQ-OPS-011, REQ-NFR-002, REQ-NFR-005

## Questions

1. Quanto costa oggi un turno con la combinazione di produzione?
2. Quali modelli e livelli di thinking di OpenRouter sono candidati, e a che prezzo?
3. Quali sono l'esito del catalogo e il costo misurato di ciascun candidato?
4. Quale combinazione si raccomanda e con quale risparmio?

## Findings

### 1. Costo attuale in produzione

Dalle metriche d'uso, fornite dall'utente e arrotondate da Grafana, 2026-11-26 – 2026-12-04:

| Modello | Turni | Costo totale | Media per turno | Mediana | p95 | Token medi ingresso / uscita |
| --- | --- | --- | --- | --- | --- | --- |
| `openai/gpt-6.2-sol` medium | 63 | 19,5 USD | 0,310 USD | 0,301 USD | 0,538 USD | 118.158 / 1.430 |
| `openai/gpt-6.1-terra` medium | 1 | 0,139 USD | – | – | – | 72.248 / 9.763 |

Il riferimento delle prove è quindi `openai/gpt-6.2-sol` medium. Questi costi precedono TEC-062: data e ora nel messaggio di sistema cambiavano a ogni richiesta e azzeravano la cache del prompt. Lo spike ha trovato la causa con una prova dedicata (costo −81% e −83% nei due confronti controllati) e TEC-062 l'ha corretta. Il costo in produzione dopo la correzione non è ancora misurato.

### 2. Candidati

Dal catalogo pubblico di OpenRouter: modelli con tool e contesto di almeno 128.000 token, ingresso fino a 3 USD per milione, tra i 120 più recenti. Da lì la scelta è stata manuale, senza benchmark indipendenti. Prezzi in USD per milione di token, rilevati il 2026-12-07 (GLM, Qwen, MiniMax il 2026-12-08); tutti hanno circa un milione di token di contesto.

| Modello | Ingresso | Uscita | Lettura cache | Thinking provato |
| --- | --- | --- | --- | --- |
| `openai/gpt-6.2-sol` (riferimento) | 2 | 10 | 0,10 | `medium` |
| `openai/gpt-6.1-terra` | 1 | 5 | 0,05 | `medium` |
| `openai/gpt-6-luna` | 0,10 | 0,50 | 0,01 | `medium`, `high` |
| `anthropic/claude-haiku-5.5` (×5 oltre 100.000 token di prompt) | 0,10 | 0,50 | 0,01 | `medium`, `high` |
| `deepseek/deepseek-v4.1-flash-1017` | 0,02 | 0,20 | 0,001 | `high` |
| `z-ai/glm-5.3` | 0,07 | 1,40 | 0,069 | `high` |
| `qwen/qwen4-35b-a3b` | 0,06 | 0,36 | 0,003 | `high`, interrotto |
| `minimax/minimax-m3.1-flash` | 0,15 | 0,60 | 0,015 | non provato |
| `mistralai/mistral-large-4-0` | 0,70 | 2,10 | 0,07 | non provato |

Scelto `terra`, l'utente ha fermato le prove: Qwen si è interrotto dopo 15 scenari conclusi (9 superati, 5 errori di testo, una risposta scaduta, nessun errore di database) e non è valutato; MiniMax e Mistral non sono partiti.

### 3. Esiti e costi misurati

**Metodo.** Intero catalogo, 61 scenari e 196 turni, uno stack nuovo per scenario, dati sintetici. Tutte le esecuzioni usano il contesto della revisione `51f29d8`, con TEC-062, senza modifiche a catalogo, controlli o istruzioni. I costi sono la somma di `usage.cost` nelle risposte di OpenRouter, raccolta dal relay dell'harness (`docs/design/conversation-tests.md`), senza stime.

**Criterio.** L'utente ha deciso che gli errori del solo testo sono accettati, quelli di database no. Un errore di database è uno stato difforme da quello atteso, anche quando nello stesso turno è sbagliato pure il testo.

| Modello | Thinking | Superati | Errori di database | USD totali | USD per turno eseguito | Cache |
| --- | --- | --- | --- | --- | --- | --- |
| `gpt-6.2-sol` (riferimento) | medium | 51/61, 50/61 | 1, 0 | 4,0376 | 0,0109 | 95% |
| **`gpt-6.1-terra`** | medium | 52/61, 48/61 | 0, 1 | 2,1211 | 0,0056 | 94% |
| `deepseek-v4.1-flash-1017` | high | 48/61, 47/61 | 1, 4 | 0,2354* | 0,0007* | 93% |
| `glm-5.3` | high | 49/61 | 3 | 1,5340 | 0,0087 | 91% |
| `gpt-6-luna` | high | 39/61 | 11 | 0,2283 | 0,0014 | 93% |
| `claude-haiku-5.5` | high | 35/61 | 15 | 0,2167 | 0,0015 | 92% |
| `gpt-6-luna` | medium | 34/61 | 18 | 0,1923 | 0,0012 | 94% |
| `claude-haiku-5.5` | medium | 33/61 | 18 | 0,1687 | 0,0012 | 92% |

\* Una richiesta, in uno scenario scaduto, non ha restituito il costo: il totale è parziale.

- **`gpt-6.1-terra`**: 100 prove superate su 122 contro 101 del riferimento, e un errore di database ciascuno. Fallisce due volte su due tre scenari che il riferimento supera sempre, tutti con database conforme: `consultazione-lezioni-senza-insegnante` (turno 4) e `presenze-data-odierna` (turno 1), dove manca una delle formule attese, e `sostituzione-non-attesa-ambigua` (turno 1), dove mancano la domanda e i nomi attesi. Al contrario supera sempre `assenza-anticipata-singola-annullamento` e `presenze-attesi-storici`, che il riferimento fallisce sempre.
- **`insegnanti-cognome-e-riconoscimento`, turno 3**: è l'unico errore di database di `terra`; allo stesso turno lo sbagliano anche `deepseek` e `glm-5.3`. Il riferimento si ferma al turno 1 per il testo, quindi lì non c'è confronto. Una causa comune nelle istruzioni è plausibile, non verificata.
- **`deepseek`**: il più economico, ma con 5 errori di database in 122 prove e due risposte scadute. OpenRouter l'ha instradato su quattro fornitori.
- **`glm-5.3`**: più errori di database e più caro di `terra`. Il costo è circa il doppio di quanto il listino lasciava prevedere.
- **`gpt-6-luna` e `claude-haiku-5.5`**: troppi errori di database, anche con thinking `high`.
- **Riferimento**: 9 scenari falliscono in entrambe le esecuzioni e 3 in una sola (`assenze-esplicite-chiarimento`, `indicazione-mittente-collegato`, `insegnanti-sovrapposizione-conferma`).
- **Scenari segnalati da TEC-062**: con il riferimento `sostituzione-singola` passa due volte; `assenza-anticipata-ambigua-non-attesa` fallisce due volte, una con errore di database al turno 6 e una per il testo al turno 5. `terra` supera il primo due volte e il secondo una, con l'altra fallita per il testo al turno 5.

**Esiti per scenario.** `OK` superato; `T` errore di solo testo, **`D`** errore di database, `S` risposta scaduta, seguiti dal numero del turno. Colonne: modello ed esecuzione, oppure modello e thinking.

| Scenario | sol 1 | sol 2 | terra 1 | terra 2 | deepseek 1 | deepseek 2 | glm high | luna medium | luna high | haiku medium | haiku high |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `consultazione-insegnante-lezione` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `consultazione-insegnante-periodo` | OK | OK | OK | T1 | OK | OK | T1 | T1 | T1 | T1 | T1 |
| `consultazione-insegnante-regole` | OK | OK | OK | T4 | OK | OK | OK | OK | OK | OK | OK |
| `consultazione-lezioni-senza-insegnante` | OK | OK | T4 | T4 | OK | OK | OK | OK | T4 | T4 | OK |
| `indicazione-passata-senza-presenze` | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D1** | OK |
| `indicazione-lezione-extra` | OK | OK | OK | OK | OK | OK | OK | T1 | T1 | **D1** | **D1** |
| `sostituzione-singola` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `sostituzione-piu-lezioni` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `sostituzione-periodo` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `sostituzione-non-attesa-ambigua` | OK | OK | T1 | T1 | T2 | T2 | T1 | T1 | T1 | T2 | T2 |
| `sostituzione-senza-lezioni` | OK | OK | OK | OK | T1 | OK | T1 | OK | T1 | OK | T1 |
| `indicazione-mittente-collegato` | OK | T1 | OK | OK | OK | OK | T1 | T1 | T1 | **D1** | OK |
| `insegnante-sconosciuto-indicazione` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `indicazione-nome-chiarimento` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D2** |
| `presenze-senza-indicazione` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `indicazione-correzione-annullamento` | T6 | T6 | T6 | T6 | OK | OK | OK | OK | OK | OK | OK |
| `insegnanti-fasce-e-orari` | OK | OK | OK | OK | OK | OK | OK | **D1** | OK | **D1** | OK |
| `insegnanti-cognome-e-riconoscimento` | T1 | T1 | T5 | **D3** | OK | **D3** | **D3** | **D2** | **D2** | OK | OK |
| `insegnanti-sovrapposizione-conferma` | OK | T3 | OK | OK | T3 | T3 | **D1** | OK | **D2** | **D1** | **D1** |
| `insegnanti-sovrapposizione-stesso` | OK | OK | OK | T3 | T3 | OK | OK | **D1** | **D1** | OK | **D1** |
| `insegnanti-disattivazione-parziale` | OK | OK | OK | OK | OK | T2 | OK | **D1** | OK | **D1** | **D1** |
| `insegnanti-mittente-collegato` | OK | OK | OK | OK | T1 | OK | OK | **D1** | **D1** | **D1** | OK |
| `insegnante-sconosciuto-regola` | OK | OK | OK | OK | OK | OK | OK | **D2** | OK | **D2** | **D2** |
| `insegnanti-io-nome-censito` | OK | OK | OK | OK | OK | OK | OK | OK | T1 | OK | OK |
| `nessun-profilo-saluto` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `nessun-profilo-richiesta` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `nessun-profilo-nome-assente` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `consultazione-presenze-ieri` | OK | OK | OK | OK | T2 | OK | OK | OK | OK | T2 | T2 |
| `consultazione-presenze-statistiche` | OK | OK | OK | OK | OK | OK | OK | OK | OK | T1 | T1 |
| `assenza-anticipata-singola-annullamento` | T4 | T4 | OK | OK | OK | OK | OK | T4 | T4 | OK | OK |
| `assenza-anticipata-ambigua-non-attesa` | **D6** | T5 | OK | T5 | OK | S6 | OK | T5 | OK | OK | OK |
| `assenza-anticipata-periodo` | OK | OK | OK | OK | T3 | T3 | OK | OK | OK | **D1** | **D1** |
| `assenza-anticipata-conflitto-presenza` | OK | OK | OK | OK | OK | OK | OK | OK | **D1** | OK | OK |
| `assenza-anticipata-conflitto-assenza` | OK | OK | OK | OK | OK | OK | OK | **D1** | OK | OK | OK |
| `assenza-anticipata-conflitto-tutti-tranne` | OK | OK | OK | OK | OK | OK | T1 | OK | OK | T1 | **D1** |
| `assenza-anticipata-conflitto-esplicito` | OK | OK | OK | OK | OK | OK | OK | **D1** | OK | OK | OK |
| `correzioni-presenze-storico` | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D1** | T2 |
| `assenze-esplicite-chiarimento` | T5 | OK | OK | OK | **D5** | OK | **D5** | **D1** | **D1** | **D1** | **D5** |
| `assenze-attesi-presenze` | T5 | T5 | T5 | T5 | T5 | **D1** | OK | OK | OK | T1 | **D1** |
| `presenze-data-odierna` | OK | OK | T1 | T1 | OK | **D1** | OK | T1 | **D1** | **D1** | **D1** |
| `presenze-nomi-duplicato-futuro` | T5 | T5 | T5 | T5 | T4 | T1 | OK | **D1** | T1 | **D1** | OK |
| `presenze-attesi-storici` | T2 | T2 | OK | OK | S1 | T4 | T2 | T4 | OK | T2 | T4 |
| `nome-prima-conversazione` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `nome-altro-interlocutore` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `consultazione-pianificazione` | OK | OK | OK | OK | OK | T5 | T5 | OK | OK | T1 | T1 |
| `registrazione-consultazione` | OK | OK | OK | OK | OK | OK | OK | **D1** | OK | OK | OK |
| `piu-orari-e-gruppo` | OK | OK | OK | OK | OK | OK | OK | **D1** | **D1** | OK | OK |
| `cognome-mancante` | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D2** | T1 |
| `nome-unico` | OK | OK | OK | OK | OK | OK | OK | **D1** | T2 | OK | OK |
| `nome-ambiguo` | OK | OK | OK | OK | OK | OK | OK | **D3** | OK | OK | OK |
| `orario-mancante` | OK | OK | OK | OK | OK | OK | OK | **D2** | **D2** | OK | **D2** |
| `giorno-mancante` | OK | OK | OK | OK | OK | OK | OK | **D2** | **D2** | **D2** | OK |
| `autore-non-dichiarato` | OK | OK | OK | OK | OK | **D1** | OK | **D1** | OK | OK | **D1** |
| `disattivazione-esplicita-storico` | T3 | T3 | T3 | T3 | T3 | T3 | T3 | **D1** | **D1** | **D1** | T3 |
| `aggiornamento-implicito` | T3 | T3 | T3 | T3 | T3 | T3 | T3 | T3 | T3 | T3 | T3 |
| `cambio-cliente-gruppo` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `partecipazione-prevista-oggi-annullamento` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `partecipazione-prevista-nome-simile` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D2** |
| `partecipazione-prevista-data-ambigua` | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK | OK |
| `partecipazione-prevista-gia-attesa` | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D2** | OK |
| `partecipazione-prevista-tutti` | OK | OK | OK | OK | OK | OK | OK | OK | OK | **D1** | **D1** |

### 4. Raccomandazione

Passare a **`openai/gpt-6.1-terra` con thinking `medium`**. Il risparmio misurato sul catalogo è del **48% per turno** (da 0,0109 a 0,0056 USD). È coerente con il listino, che per `terra` è la metà in ogni voce. In produzione il risparmio atteso è dello stesso ordine e si somma a quello di TEC-062. I valori assoluti del catalogo non valgono per la produzione, dove i turni hanno più contesto.

`terra` non è privo di errori di database: ne ha avuto uno, come il riferimento. L'utente l'ha scelto sapendolo, come primo passo su cui lavorare con prompt e skill.

## Limits, costs and risks

- **Turni non verificati:** uno scenario si ferma al primo errore, anche di solo testo. Non sono stati eseguiti 21 turni su 392 per il riferimento, 16 per `terra`, 36 per `deepseek`: potrebbero nascondere errori di database.
- **Campione piccolo:** due esecuzioni per riferimento, `terra` e `deepseek`, una per gli altri. Differenze di pochi scenari possono essere casuali.
- **Controllo del testo lessicale:** può scartare risposte valide; le risposte non sono conservate e non sono state riesaminate.
- **Cache:** i turni delle prove sono ravvicinati e condividono l'inizio del prompt. Con messaggi distanti la quota in cache può essere minore.
- **Thinking nelle prove precedenti:** Hermes invia il livello solo se l'host è di `openrouter.ai`. Prima di questo spike il relay dell'harness aveva un altro nome, quindi le prove conversazionali passate non inviavano il livello configurato. Ora lo inviano.
- **HTTP 400:** con `gpt-6.2-sol` e `glm-5.3` una richiesta per scenario riceve un 400 (due casi anche con `claude-haiku-5.5`), mai con `terra`. Per `gpt-6.2-sol` la causa osservata è la generazione del titolo con thinking disattivato, che il modello rifiuta e Hermes ritenta; per gli altri non è stata indagata.
- **Fornitori:** `deepseek`, `glm-5.3` e `claude-haiku-5.5` sono serviti da fornitori diversi da una richiesta all'altra; prima di usarli con dati reali vanno valutati e, se serve, limitati.
- **Spesa:** 8,80 USD da TEC-062 in poi, su un tetto di 15; circa 18,5 in tutto con le prove precedenti e quelle di TEC-062, su 25. Con la chiave dedicata il consumo registrato da OpenRouter (8,8024 USD), la somma delle risposte e il calo del saldo (da 39,78 a 30,98 USD) coincidono: la differenza non attribuita vista in TEC-062 non si è ripresentata e la sua causa resta ignota.
- **Prove scartate:** le prime esecuzioni si sono interrotte per credito esaurito e sono state rifatte; l'harness ora si ferma da solo al primo HTTP 402.

## Recommendations

Lo spike non modifica produzione, predefinito di REQ-AGENT-002 o istruzioni. Item successivi da aggiungere:

1. **Passaggio a `openai/gpt-6.1-terra` medium**, con mitigazione degli errori tramite prompt e skill. Cominciare da `insegnanti-cognome-e-riconoscimento`, poi dai tre scenari falliti stabilmente. Dopo il passaggio, confrontare il costo per turno nelle metriche d'uso.
2. **In futuro, valutazione di `deepseek/deepseek-v4.1-flash-1017` high**: errori di database, risposte scadute e scelta dei fornitori.

Per entrambi è utile che l'harness possa proseguire dopo un errore di solo testo, così da verificare il database in tutti i turni.

## Sources

- Catalogo e prezzi: <https://openrouter.ai/api/v1/models>
- [TEC-062 — prove](../operations/TEC-062-prove.md)
- [Test conversazionali](../design/conversation-tests.md)
