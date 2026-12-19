# Launcher Qwen3.5 9B

Richiede Bash e Ollama installato. Dalla radice esegui `./servizi/gwen3.5-9B/run-ollama.sh` per aprire la chat, oppure aggiungi un prompt come argomento. Il launcher usa la variante Q4_K_M del repository Abiray; la variabile QUANT seleziona un altro tag pubblicato. Il primo avvio può richiedere il download dei pesi.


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

