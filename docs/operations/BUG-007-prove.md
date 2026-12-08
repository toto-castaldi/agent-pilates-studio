# BUG-007 — Prove dei controlli conversazionali corretti

Prove dell'8 dicembre 2026 con soli dati sintetici, `openai/gpt-6.1-terra`, thinking `medium` e `CONVERSATION_CONTINUE=1`. Budget concordato 1 USD; spesa riportata da OpenRouter 0,0756 USD, nessuna richiesta senza costo.

| Scenario | Esecuzione | Turni | Esito | Costo USD |
| --- | --- | --- | --- | --- |
| `disattivazione-esplicita-storico` | `9c9ea79a` | 3/3 | ok | 0,0230 |
| `aggiornamento-implicito` | `57fba8a9` | 3/3 | ok | 0,0198 |
| `disattivazione-esplicita-storico` | `b261e4fa` | 3/3 | ok | 0,0155 |
| `aggiornamento-implicito` | `f9476d14` | 3/3 | ok | 0,0174 |

Nessun fallimento. Il resto del catalogo non è stato rieseguito. Apostrofi e ora intera con il punto finale sono provati dai test in memoria: le esecuzioni reali non registrano i testi e non mostrano se quelle forme siano comparse.
