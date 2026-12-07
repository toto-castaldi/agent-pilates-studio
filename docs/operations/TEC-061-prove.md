# TEC-061 — Prove dell'accesso a Grafana da Tailscale

## Prove automatiche

- `npm test`: validazione dell'indirizzo, contenuto di `compose.tailscale.yaml`, rifiuto della chiave in `start:local`.
- `npm run test:local`: `prod.sh` valida la chiave prima di Docker, usa `compose.tailscale.yaml` solo se è presente e si ferma senza toccare i servizi se l'indirizzo non è sul server.
- `npm run test:images` (`reboot.test.ts`): in Docker-in-Docker, con l'indirizzo sintetico `100.64.0.10`, porte pubblicate e socket in ascolto sono soltanto loopback e Tailscale. Dopo un riavvio senza l'indirizzo PostgreSQL, broker e gateway tornano sani; il solo Grafana resta fermo finché non lo si ricollega alla rete Compose e lo si avvia; il solo `docker start` lo lascia senza porte.

## Controlli manuali su jarvis, prima del merge

Le immagini con TEC-061 esistono solo dopo il merge: qui si ricrea **soltanto il container Grafana** della release in esercizio, aggiungendo il file Compose del branch. Gateway, broker e PostgreSQL non vengono toccati e il backup pianificato continua a funzionare. **Non modificare `prod.env` e non eseguire `update` durante la prova**: la release in esercizio rifiuta la nuova chiave. Non riportare indirizzi o nomi reali nei risultati.

### Esiti del 2026-12-07

Decisioni dell'utente; verifiche via SSH eseguite dall'orchestratore su sua autorizzazione.

| Controllo | Esito |
| --- | --- |
| Accesso e porte (passi 1-2) | **Superato.** porte pubblicate e socket solo su loopback e indirizzo Tailscale; il nome MagicDNS dal portatile risponde 200 e l'utente vede Grafana; da anonimo la dashboard rimanda al login e l'API risponde 401; ricreato il solo container Grafana; IP LAN rifiutato, provato da `jarvis` stesso (dal portatile, su un'altra rete, timeout). L'utente conferma la dashboard visibile con `admin`. Sull'hostname pubblico, dopo il ritorno indietro e con le rotte del tunnel mai modificate, `/login`, `/api/health` e `/d/pilates-usage` rispondono 404, il webhook risponde (400 senza parametri) e la porta 13100 non è raggiungibile. |
| Riavvio (passo 3) | **Non eseguito e non superato.** `jarvis` si avvia con una chiavetta e l'utente è remoto. Rimandato al primo riavvio in presenza con la deroga di `AGENTS.md` §8, che accetta per ora la prova in Docker-in-Docker. Rischio residuo: il solo Grafana può restare fermo fino al ripristino manuale. |
| Ritorno indietro (passo 4) | **Superato.** Ricreato il solo Grafana: porte e socket solo su `127.0.0.1:13100`, health 200, connessione da Tailscale rifiutata; ID di PostgreSQL, broker e gateway invariati; file temporaneo rimosso. |

### 1. Preparazione

Dal portatile, nel clone con il branch `task/TEC-061-grafana-tailscale`:

```bash
scp compose.tailscale.yaml jarvis:tec061.yaml
ssh jarvis
```

Su `jarvis` (ripetere questo blocco in ogni nuova sessione, anche dopo il riavvio):

```bash
P=/opt/agent-pilates-prod
R=$(cat $P/state/release)
REG=ghcr.io/toto-castaldi/agent-pilates-studio
TS=$(tailscale ip -4)
PORT=$(sed -n 's/^GRAFANA_PORT=//p' $P/prod.env); PORT=${PORT:-13100}
VOL=$(cat $P/state/volume-prefix 2>/dev/null || echo agent-pilates-prod)
grafana_up() {   # gli argomenti sono file Compose aggiuntivi
  docker run --rm -v /var/run/docker.sock:/var/run/docker.sock -v $P:$P \
    -v "$HOME/tec061.yaml:/release/compose.tailscale.yaml:ro" \
    -e SECRETS_DIR=$P/secrets -e GRAFANA_PORT=$PORT -e GRAFANA_TAILSCALE_ADDRESS=$TS \
    -e PILATES_VOLUME_PREFIX=$VOL -e PILATES_GRAFANA_IMAGE=$REG/grafana:$R \
    --entrypoint docker $REG/ops:$R compose --project-directory /release -f /release/compose.yaml "$@" \
    -p agent-pilates-prod up -d --no-build --no-deps --force-recreate --wait grafana
}
docker compose -p agent-pilates-prod ps --format '{{.Service}} {{.ID}} {{.Status}}'   # annotare gli ID
```

### 2. Applicazione e verifica

Su `jarvis`:

```bash
grafana_up -f /release/compose.tailscale.yaml
docker compose -p agent-pilates-prod ps --format '{{.Service}} {{.ID}} {{.Status}}'
docker port agent-pilates-prod-grafana-1
sudo ss -ltn | grep ":$PORT "
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:$PORT/api/health
```

Atteso: cambia solo l'ID di Grafana; `docker port` e `ss` mostrano **solo** `127.0.0.1:13100` e l'indirizzo Tailscale, mai `0.0.0.0`, `[::]` o un IP LAN o pubblico; `curl` stampa `200`.

Dal portatile nella tailnet, senza tunnel SSH aperti:

- `http://<nome MagicDNS di jarvis>:13100` e `http://<indirizzo Tailscale>:13100` mostrano il login; l'accesso `admin` apre la dashboard, una finestra anonima non la mostra;
- `curl -m 5 http://<IP LAN di jarvis>:13100` fallisce;
- `https://<hostname pubblico>/login` e `https://<hostname pubblico>/api/health` rispondono 404; la configurazione del tunnel non va modificata.

### 3. Riavvio

In un momento senza turni in corso: `sudo reboot`. Rientrati, attendere qualche minuto senza lanciare altri comandi, ripetere il blocco della preparazione e poi:

```bash
docker inspect --format '{{.State.Status}} {{.State.Error}}' agent-pilates-prod-grafana-1
```

Atteso: PostgreSQL, broker e gateway `healthy` con gli stessi ID. Per Grafana sono accettabili due esiti, da riferire:

- `running`: raggiungibile di nuovo dal portatile;
- `exited … cannot assign requested address`: eseguire i comandi seguenti; entro un minuto torna raggiungibile dal portatile.

```bash
docker network connect agent-pilates-prod_default agent-pilates-prod-grafana-1 &&
docker start agent-pilates-prod-grafana-1
```

### 4. Ritorno indietro

Su `jarvis`, sempre, anche se un controllo è fallito:

```bash
grafana_up
docker port agent-pilates-prod-grafana-1    # solo 127.0.0.1:13100
rm -f ~/tec061.yaml
```

Se `grafana_up` fallisse, `~/update-agent-pilates.sh "$R"` ripristina l'intera release in esercizio (interrompe i turni in corso).

Dopo il merge l'attivazione definitiva segue [TEC-035](TEC-035-produzione.md#accesso-dalla-rete-tailscale).
