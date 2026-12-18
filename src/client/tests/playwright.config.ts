import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: '.',
  testMatch: '**/*.spec.ts',
  outputDir: '../../../test-results',
  workers: 1,
  webServer: {
    command: 'bun run dev --host 127.0.0.1 --port 5187 --strictPort',
    cwd: new URL('../../../', import.meta.url).pathname,
    url: 'http://127.0.0.1:5187',
    reuseExistingServer: false,
  },
})
