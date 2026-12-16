import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { extname, join } from 'node:path'
import { downloadModel } from './download-model.ts'

const base = process.env.APP_BASE || '/neural/'
const types: Record<string,string> = {
  '.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript',
  '.mjs':'text/javascript','.wasm':'application/wasm',
}
createServer(async(req,res)=>{
  try{
    const url=new URL(req.url || '/', 'http://localhost')
    // Il front controller può preservare il prefisso o rimuoverlo prima del proxy.
    const path=url.pathname===base.slice(0,-1)?'/':url.pathname.startsWith(base)?'/'+url.pathname.slice(base.length):url.pathname
    if(path==='/api/model')return await downloadModel(req,res)
    if(path.startsWith('/api/harness')){
      res.writeHead(403).end('La console agenti richiede Ollama e il workspace locali.'); return
    }
    if(req.method!=='GET' && req.method!=='HEAD'){res.writeHead(405).end();return}
    const file=path==='/'||path==='/harness'||path==='/harness/'?'index.html':
      /^\/assets\/[\w.-]+$/.test(path)?path.slice(1):null
    if(!file){res.writeHead(404).end();return}
    const source=join(import.meta.dirname,'../dist',file)
    const info=await stat(source)
    if(!info.isFile()){res.writeHead(404).end();return}
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size})
    if(req.method==='HEAD')res.end()
    else await pipeline(createReadStream(source),res)
  }catch{if(!res.headersSent)res.writeHead(404).end();else res.destroy()}
}).listen(Number(process.env.APP_PORT||8080),'0.0.0.0')
