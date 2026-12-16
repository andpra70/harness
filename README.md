# Atlante

## Avvio

Richiede Bun e Node.js 24. Dalla radice:

```bash
bun install
(cd harness && bun install)
bun run dev
```

Apri l’indirizzo stampato da Vite. La pagina iniziale mostra i grafi ONNX. La console agenti si trova su `/harness` e richiede Ollama locale sulla porta 11434. Il backend della console accetta richieste da localhost. Per verificare la build usa `bun run build`.

## Sottoprogetti

- [Esploratore ONNX](src/onnx/README.md) — visualizzazione e annotazioni dei grafi.
- [Harness](harness/README.md) — agenti Ollama, server MCP, console e editor del workspace.
- [Launcher Qwen](gwen3.5-9B/README.md) — avvio del modello locale. Lo script `docker.sh` alla radice avvia la variante Docker Model Runner.
# harness

## Pubblicazione e deploy

- `./publish.sh "Messaggio"` include le modifiche del progetto in Git, crea il commit se necessario e invia il branch al suo upstream.
- `./deploy.sh` costruisce e pubblica l’immagine `docker.io/andpra70/neural:latest`, quindi richiama lo script di aggiornamento remoto. Registry, immagine e tag si configurano con `REGISTRY`, `IMAGE_NAME` e `TAG`. Il riferimento deve corrispondere a quello configurato per il servizio remoto.
- `./deploy-server.sh [servizio]` aggiorna da solo il servizio con `update-service.sh`. I default sono servizio `neural`, host SSH `server` e directory `/home/andrea/podmans/front-controller`. Puoi impostare `SERVICE_NAME`, `DEPLOY_HOST` e `REMOTE_FRONT_CONTROLLER`.

Il front controller deve avere una route verso il servizio sulla porta 8080. Il context predefinito dell’immagine è `/neural/`; impostare `VITE_APP_BASE` prima della build per cambiarlo. Il container serve l’esploratore ONNX e il proxy dei modelli. Chat, MCP ed editor operano nel workspace locale tramite `bun run dev`.
