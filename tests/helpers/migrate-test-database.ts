import { execFileSync } from 'node:child_process'
import { getTestDatabaseUrl } from './test-database'

export default function migrateTestDatabase() {
  const databaseUrl = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
  if (!databaseUrl) return

  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  })
}
