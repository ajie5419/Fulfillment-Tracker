import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: { alias: { '#shared': fileURLToPath(new URL('./shared', import.meta.url)) } },
  test: {
    include: ['tests/trial/**/*.trial.ts'],
    globalSetup: './tests/helpers/migrate-test-database.ts',
    fileParallelism: false,
    testTimeout: 180_000,
  },
})
