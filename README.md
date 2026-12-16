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
