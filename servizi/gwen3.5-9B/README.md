# Launcher Qwen3.5 9B

Richiede Bash e Ollama installato. Dalla radice esegui `./servizi/gwen3.5-9B/run-ollama.sh` per aprire la chat, oppure aggiungi un prompt come argomento. Il launcher usa la variante Q4_K_M del repository Abiray; la variabile QUANT seleziona un altro tag pubblicato. Il primo avvio può richiedere il download dei pesi.

Per usare Lemonade Server, installalo da [lemonade-server.ai](https://lemonade-server.ai/) ed esegui `./gwen3.5-9B/run-lemonade.sh`. Il launcher installa il backend CUDA, forza la GPU `CUDA0` (la RTX 3060), registra e scarica lo stesso modello GGUF con la ricetta `llamacpp`, e mostra CPU, GPU, modello, backend e lo stato Lemonade. Puoi passare un prompt come argomento e cambiare quantizzazione con `QUANT`.

Per avviare il coding agent web esegui `./gwen3.5-9B/run-pi-web.sh`. Il dominio autorizzato predefinito è `belle.iliadboxos.it`; puoi cambiarlo con `PI_WEB_ALLOWED_HOSTS` (hostname esatti separati da virgola) per evitare l’errore `Untrusted request`. Il server ascolta su tutte le interfacce (`0.0.0.0:30141`), quindi è raggiungibile dall’esterno tramite il port forwarding del router. Prima di esporlo su Internet, imposta anche `PI_WEB_PASSWORD`.

Per eseguire Pi Web isolato in Docker e rendere visibile all’agente soltanto `gwen3.5-9B/test`, usa `PI_WEB_PASSWORD='password-lunga' ./gwen3.5-9B/run-pi-web-docker.sh`. Il container usa la rete host per raggiungere Lemonade su `127.0.0.1:13305`, non apre il browser e monta la directory `test` in `/workspace/test`. Lemonade deve essere già avviato sull’host con `./gwen3.5-9B/run-lemonade.sh`.


Usa `./servizi/gwen3.5-9B/run-ollama.sh --serve` per avviare solo il server Ollama senza avviare una chat o scaricare un modello.

## WebGPU

huihui-ai/Huihui-Qwen3.5-4B-abliterated


## Lemonade

https://lemonade-server.ai/

sudo add-apt-repository ppa:lemonade-team/stable
sudo apt install lemonade-server

lemonade run user.Qwen3.5-0.8B-GGUF --checkpoint unsloth/Qwen3.5-0.8B-GGUF:Q4_K_M --recipe llamacpp

lemonade run user.Huihui-Qwen3.5-4B-abliterated --checkpoint mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF:Q8_0 --recipe llamacpp

# 1. Passa repo e quantizzazione separati da uno spazio
lemonade pull user.Huihui-Qwen3.5-4B-abliterated --checkpoint mradermacher/Huihui-Qwen3.5-4B-abliterated-GGUF Q8_0 --recipe llamacpp

# 2. Avvia il modello
lemonade run user.Huihui-Qwen3.5-4B-abliterated

