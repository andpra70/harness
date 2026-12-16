import { harnessApi } from './harness/web/api'
import { fileURLToPath } from 'node:url'
import { downloadModel } from './server/download-model'
import { defineConfig } from 'vite'

const schema = fileURLToPath(
  new URL('./node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js', import.meta.url),
)

const base = process.env.VITE_APP_BASE || '/'
export default defineConfig({
  base,
  plugins: [
    {
      name: 'hugging-face-download',
      configureServer(server) {
        server.middlewares.use(base + 'api/harness', harnessApi)
        server.middlewares.use(base + 'api/model', downloadModel)
      },
      configurePreviewServer(server) {
        server.middlewares.use(base + 'api/harness', harnessApi)
        server.middlewares.use(base + 'api/model', downloadModel)
      },
    },
  ],
  resolve: { alias: { 'onnx-schema': schema } },
  optimizeDeps: { include: ['onnx-schema'] },
})
