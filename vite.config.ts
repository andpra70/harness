import { harnessApi } from './src/server/harness/web/api'
import { defineConfig } from 'vite'
import { attachTerminal } from './src/server/harness/web/terminal'

const base = process.env.VITE_APP_BASE || '/harness/'
export default defineConfig({
  base,
  plugins: [
    {
      name: 'harness-local',
      configureServer(server) {
        if (server.httpServer) attachTerminal(server.httpServer, base + 'api/harness/terminal')
        server.middlewares.use(base + 'api/harness', harnessApi)
      },
      configurePreviewServer(server) {
        attachTerminal(server.httpServer, base + 'api/harness/terminal')
        server.middlewares.use(base + 'api/harness', harnessApi)
      },
    },
  ],
})
