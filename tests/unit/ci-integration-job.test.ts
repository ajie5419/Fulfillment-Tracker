import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import migrateTestDatabase from '../helpers/migrate-test-database'

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8')
const [check, integration = ''] = workflow.split('\n  integration:')

it('主线每次推送独立完成 CI，仅同一 PR 的新提交可取消旧运行', () => {
  expect(workflow).toContain("group: ci-${{ github.workflow }}-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}")
  expect(workflow).toContain("cancel-in-progress: ${{ github.event_name == 'pull_request' }}")
})

it('CI 在独立 MySQL job 构建一次，实际运行该产物的集成测试是必需检查', () => {
  expect(check).toContain('name: Check')
  expect(integration).toContain('name: MySQL integration tests')
  expect(integration).toContain('image: mysql:8.0')
  expect(integration).toContain("REQUIRE_TEST_DATABASE: '1'")
  const url = integration.match(/TEST_DATABASE_URL:\s*(mysql:\/\/[^\s]+)/)?.[1]
  expect(url).toBeTruthy()
  expect(getTestDatabaseUrl(url)).toBe(url)
  expect(workflow.match(/run: pnpm build\s*$/gm)).toHaveLength(1)

  const steps = integration.split(/(?=^      - )/m)
  const order = ['uses: actions/checkout@v4', 'name: Install', 'run: pnpm build', 'run: pnpm test:integration']
    .map(command => steps.findIndex(step => step.includes(command)))
  expect(order.every(index => index >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  expect(steps.find(step => step.includes('run: pnpm test:integration')))
    .toContain('DATABASE_URL: ${{ env.TEST_DATABASE_URL }}')
})

it('集成测试启动时只迁移校验过的测试库，即使环境中已有其他 DATABASE_URL', () => {
  const url = 'mysql://localhost/fulfillment_test'
  vi.stubEnv('TEST_DATABASE_URL', url)
  vi.stubEnv('DATABASE_URL', 'mysql://localhost/fulfillment')
  migrateTestDatabase()
  expect(execFileSync).toHaveBeenCalledExactlyOnceWith('pnpm', ['exec', 'prisma', 'migrate', 'deploy'],
    expect.objectContaining({ env: expect.objectContaining({ DATABASE_URL: url }) }))
})

it('必需测试库缺失或不符合测试命名规则时，在迁移前失败', () => {
  vi.stubEnv('REQUIRE_TEST_DATABASE', '1')
  for (const url of ['', 'mysql://localhost/fulfillment']) {
    vi.stubEnv('TEST_DATABASE_URL', url)
    expect(() => migrateTestDatabase()).toThrow(/拒绝执行集成测试/)
  }
  expect(execFileSync).not.toHaveBeenCalled()
})
