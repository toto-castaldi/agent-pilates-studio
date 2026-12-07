# TEC-060 — Individuare e leggere i turni lenti

Guida per l'operatore: come trovare in produzione i turni con risposta lenta, in particolare il primo messaggio dopo molta inattività, e leggerne i dati raccolti per REQ-OPS-013. Serve a preparare l'analisi della causa, che è un item successivo: qui non si corregge nulla. Punti di misura, schema e limiti sono in [usage-metrics](../design/usage-metrics.md#diagnosi-dei-tempi-di-risposta).

I dati esistono solo per i messaggi ricevuti dopo l'aggiornamento alla release che contiene TEC-060: gli eventi precedenti non hanno diagnosi e la dashboard li esclude.

## Aprire la dashboard

Dal portatile, con il tunnel SSH della [procedura di produzione](TEC-035-produzione.md#dashboard-delle-metriche-duso):

```bash
ssh -N -L 13100:127.0.0.1:13100 jarvis   # non serve con l'accesso Tailscale di TEC-035
```

Aprire `http://127.0.0.1:13100`, accedere come `admin` e scorrere la dashboard «Metriche d'uso dell'agente» fino ai pannelli della diagnosi. In alto:

- **periodo**: restringerlo ai giorni in cui è stata segnalata la lentezza;
- **Utilizzatore**: la persona che l'ha segnalata, oppure «All»;
- **Primo turno dopo inattività di almeno**: 4 h (predefinito, uguale a `PILATES_IDLE_COMPACT_SECONDS`, oltre cui il turno compatta la conversazione alla ripresa), 1 h o 30 min. Con le soglie più basse si vede se la lentezza compare già dopo pause brevi, per esempio alla scadenza della cache dei prompt del provider.

## Trovare i turni lenti

1. **Primi turni dopo inattività e altri turni**: confronta numero, mediana, 95° percentile e massimo dei due gruppi. Se il massimo del primo gruppo è di minuti e quello dell'altro no, il fenomeno è legato alla ripresa.
2. **Turni più lenti**: i 20 turni dell'agente più lenti del periodo. Annotare l'**Evento** (numero progressivo, senza dati personali), l'ora di ricezione e la persona. È la riga da cui partire per l'analisi.
3. **Richieste e compattazioni dei turni più lenti**: le righe dello stesso evento in ordine di inizio, in millisecondi dalla ricezione. Mostrano che cosa è successo dentro il turno e in quale momento.

## Leggere un turno

Nella riga del turno in «Turni più lenti» ogni fase è in millisecondi; la loro somma, più il «Non attribuito», è il tempo complessivo.

| Se è alto… | Indica | Da controllare |
| --- | --- | --- |
| Consegna WhatsApp | Meta ha consegnato tardi il messaggio al server | Precisione di un secondo; valori di minuti escludono il gateway |
| Ammissione | Broker o database lenti prima di Hermes | Inattività del gateway e tempo dall'avvio |
| Attesa prima del turno | Messaggio in coda: sessione occupata, accorpamento dei testi, avvio del gateway | Altri messaggi della stessa persona negli stessi secondi |
| Preparazione | Sessione e agente caricati o ricostruiti, cronologia lunga | Colonna «Agente» (`ricostruito`) e «Messaggi in cronologia» |
| Compattazioni | Riassunto alla ripresa o a soglia prima della risposta | Righe `compattazione resume` / `threshold` del turno: durata ed esito; riga `richiesta compression` |
| Richieste al modello | Modello lento, cache assente o errori del provider | Righe `richiesta main`: «Primo token», «Token in cache», «Ritentativi», «Errore del provider» |
| Tool | Query SQL lente o numerose | Numero di richieste principali e durata dei tool |
| Invio WhatsApp | Meta lenta nell'accettare la risposta o ritentativi | «Tentativi di invio»; eventi `whatsapp_send_failed` nel log |
| Non attribuito | Tempo fuori dalle fasi misurate (code interne, attese tra tentativi d'invio, persistenza) | Se è grande, annotarlo: è un punto non coperto dalla misura |

Ipotesi tipiche per il primo messaggio dopo molta inattività:

- **compattazione alla ripresa**: riga `compattazione resume` eseguita con durata vicina al ritardo; il riassunto usa il modello principale con il suo livello di thinking;
- **cache dei prompt assente**: nella richiesta principale «Token in cache» a zero o molto più basso che negli altri turni, con primo token più lento; il pannello «Richieste al modello: durata, cache e ritentativi» confronta la quota di cache tra i due gruppi;
- **provider lento o in errore**: ritentativi con stato HTTP (per esempio 429 o 503) o durata alta già al primo tentativo; la colonna «Fornitori» indica chi ha servito le richieste;
- **ricostruzione dell'agente**: «Agente» `ricostruito` con preparazione alta, spesso dopo un riavvio («Dall'avvio del gateway» basso);
- **ritardo di Meta**: consegna alta, con il resto del turno normale.

Più ipotesi possono sommarsi nello stesso turno: annotare tutte le fasi rilevanti.

## Annotare per l'analisi

Per ogni turno lento riportare, senza testi, numeri di telefono o nomi oltre a quanto serve all'operatore: data e ora, numero dell'evento, tempo complessivo, fasi principali, righe di compattazione e di richiesta con durata, primo token, token in cache, ritentativi ed errore. Le schermate della dashboard mostrano nomi e cognomi degli insegnanti: non condividerle fuori dallo studio.

Per un'estrazione più ampia si può interrogare il database in sola lettura, limitandosi alle viste `studio_metrics`, che non contengono telefoni né testi:

```bash
docker exec -i agent-pilates-prod-postgres-1 psql -X -U studio_admin -d studio -c "
  SELECT id, received_at, total_ms, delivery_ms, conversation_idle_ms, agent_reused, history_messages,
         admission_ms, queue_ms, preparation_ms, compaction_ms, request_ms, tool_ms, send_ms, unattributed_ms
  FROM studio_metrics.usage_events
  WHERE turn_kind = 'agent' AND send_attempts IS NOT NULL AND received_at > now() - interval '7 days'
  ORDER BY total_ms DESC LIMIT 20"
```

Le righe di un evento:

```bash
docker exec -i agent-pilates-prod-postgres-1 psql -X -U studio_admin -d studio -c "
  SELECT 'richiesta' AS tipo, ordinal, purpose AS dettaglio, start_ms, duration_ms, ttft_ms, input_tokens, cached_tokens, retries, error_status
  FROM studio_metrics.usage_model_requests WHERE event_id = <evento>
  UNION ALL
  SELECT 'compattazione', ordinal, reason || ' ' || outcome, start_ms, duration_ms, NULL, tokens_before, tokens_after, NULL, NULL
  FROM studio_metrics.usage_compactions WHERE event_id = <evento>
  ORDER BY start_ms"
```

Il ruolo `studio_admin` può leggere anche altri dati: usare solo queste query, senza salvarne l'output fuori dal server se non serve all'analisi.

## Limiti

- Le richieste al modello fallite senza alcuna risposta non hanno una riga: il loro tempo resta nel «Non attribuito» o nella durata della richiesta riuscita che le ha ritentate.
- I ritentativi interni del client OpenAI o di OpenRouter verso altri fornitori non sono visibili; restano dentro la durata della richiesta.
- Il primo token è vuoto se la risposta non è in streaming (titoli, riassunti).
- I token delle compattazioni sono stime di Hermes, non conteggi del provider.
- Le conversazioni nuove contano tra gli «altri turni».
- I dati dipendono da punti interni di Hermes 0.22.7: dopo un aggiornamento di Hermes vanno riverificati con `npm run test:usage` prima di fidarsi della dashboard.
