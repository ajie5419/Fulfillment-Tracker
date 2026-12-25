import { beforeAll, afterAll, it, expect, describe, vi } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import type { RoleContext } from '../../server/services/auth/permissions'
import type { UpdateWorkOrderBody } from '../../server/services/sync/write-client'
import { todayDay } from '../../shared/dates'
import { boardDirectoryQuery } from '../../shared/board-directory-query'

const dbUrl = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
describe.skipIf(!dbUrl)('Fulfillment lifecycle', () => {
  const scope = Array.from({ length: 10 }, (_,i) => 'LC-TEST-' + i)
  const key = { workOrderNumber: 'LC-TEST-0' }
  const wo = key.workOrderNumber
  const where = { workOrderNumber: { in: scope } }
  const ctx: RoleContext = { userId: 'test-planner', roles: [], businessDept: 'PROJECT', deptHeadOf: [], pmOf: new Set(), isAdmin: false }
  let db: typeof import('../../server/utils/prisma').prisma
  async function clean() {
    await db.lifecycleSync.deleteMany({ where })
    await db.projectUnit.deleteMany({ where })
    await db.projectProfile.deleteMany({ where })
    await db.workOrderPlan.deleteMany({ where })
    await db.qmsWorkOrder.deleteMany({ where })
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = dbUrl
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
    await db.qmsWorkOrder.createMany({ data: scope.map((workOrderNumber, i) => ({
      workOrderNumber, status: i === 1 ? 'IN_PROGRESS' : 'OPEN', quantity: 2, version: 1,
      customerName: 'Lifecycle', deliveryDate: new Date(), updatedAt: new Date(),
    })) })
    await db.workOrderPlan.create({ data: { ...key, status: 'PUBLISHED' } })
    await db.projectUnit.create({ data: { workOrderNumber: 'LC-TEST-2', ordinal: 1, assemblyMonth: '2030-01' } })
    await db.projectUnit.create({ data: { workOrderNumber: 'LC-TEST-3', ordinal: 1, assembled: todayDay() } })
    await db.projectUnit.createMany({ data: [1,2].map(ordinal => ({ ...key, ordinal, serial: 'LC-SERIAL-' + ordinal })) })
  })
  afterAll(async () => { if (db) await clean() })
  it('shows three working projects, preserves scope and does not queue historical differences', async () => {
    const { listBoardDirectory } = await import('../../server/services/plan/list')
    const directory = (life?: string) => listBoardDirectory(scope, ctx, boardDirectoryQuery.parse({ life }))
    const result = await directory()
    expect(result.total).toBe(3)
    expect(result.rows.map(r => r.workOrderNumber).sort()).toEqual([wo, 'LC-TEST-2', 'LC-TEST-3'])
    expect((await directory('WAITING')).rows).toContainEqual(expect.objectContaining({ workOrderNumber: 'LC-TEST-1' }))
    expect(result.totals).toContainEqual({ key: 'WORKING', projects: 3, units: 6 })
    expect((await directory('ALL')).total).toBe(10)
    expect((await directory('WAITING')).total).toBe(7)
    expect((await directory('DIFF')).rows.map(r => r.workOrderNumber)).toEqual([wo])
    expect(await db.lifecycleSync.count({ where })).toBe(0)
  })
  it('queues last departure only, retries outages and conflicts, reopens only owned versions', async () => {
    const { projectCommand } = await import('../../server/services/projects/commands')
    const { sendLifecycle, queueLifecycle } = await import('../../server/services/workorder/lifecycle-sync')
    const { QmsRejected } = await import('../../server/services/sync/write-client')
    const { lifecycleIndex } = await import('../../server/services/workorder/lifecycle')
    let remote = await db.qmsWorkOrder.findUniqueOrThrow({ where: key })
    const api = {
      findWorkOrder: vi.fn(async () => remote),
      updateWorkOrder: vi.fn(async (_wo: string, input: UpdateWorkOrderBody) => {
        if (remote.version !== input.version) throw new QmsRejected('conflict', 409, null)
        remote = { ...remote, version: input.version + 1, status: input.status ?? remote.status, updatedAt: new Date() }
        return remote
      }),
    }
    await db.$transaction(tx => queueLifecycle(tx,wo,ctx.userId))
    await sendLifecycle(wo,api)
    expect(remote.status).toBe('IN_PROGRESS')
    const depart = (version: number, n: number) => projectCommand(ctx, { ...key, version,
      action: { type: 'EVENT', event: 'departed', units: [n], note: 'batch', date: todayDay() } })
    const revoke = (version: number) => projectCommand(ctx, { ...key, version,
      action: { type: 'REVOKE_EVENT', event: 'departed', units: [2], reason: 'wrong unit' } })
    expect((await depart(0,1)).syncPending).toBe(false)
    expect((await depart(1,2)).syncPending).toBe(true)
    api.updateWorkOrder.mockRejectedValueOnce(new Error('offline'))
    await sendLifecycle(wo,api)
    expect((await lifecycleIndex([wo])).get(wo)).toMatchObject({ stage: 'SHIPPED', pending: true })
    await db.lifecycleSync.update({ where: key, data: { nextAttempt: new Date(0) } })
    remote = { ...remote, version: 5 }
    await Promise.all([sendLifecycle(wo,api),sendLifecycle(wo,api)])
    expect(api.findWorkOrder).toHaveBeenCalledTimes(1)
    expect(remote).toMatchObject({ status: 'COMPLETED', version: 6 })
    await revoke(2)
    await sendLifecycle(wo,api)
    expect(remote.status).toBe('IN_PROGRESS')
    await depart(3,2)
    await sendLifecycle(wo,api)
    remote = { ...remote, version: 10 }
    await revoke(4)
    await sendLifecycle(wo,api)
    expect(remote).toMatchObject({ version: 10, status: 'COMPLETED' })
    expect((await lifecycleIndex([wo])).get(wo)?.stage).toBe('VERIFY')
  })
  it.each(['lost', 'synced', 'reversed', 'edited', 'conflict'] as const)('reconciles completion: %s', async scenario => {
    const { sendLifecycle, queueLifecycle } = await import('../../server/services/workorder/lifecycle-sync')
    const { QmsRejected } = await import('../../server/services/sync/write-client')
    const id = { workOrderNumber: 'RECOVER-' + scenario }
    const no = id.workOrderNumber
    const cleanup = async () => {
      await db.lifecycleSync.deleteMany({ where: id })
      await db.projectUnit.deleteMany({ where: id })
      await db.qmsWorkOrder.deleteMany({ where: id })
    }
    await cleanup()
    try {
      let remote = await db.qmsWorkOrder.create({ data: { ...id, customerName: 'Test', status: 'IN_PROGRESS',
        quantity: 1, version: 3, deliveryDate: new Date(), updatedAt: new Date() } })
      await db.projectUnit.create({ data: { ...id, ordinal: 1, departed: todayDay() } })
      await db.$transaction(tx => queueLifecycle(tx, no, ctx.userId))
      const api = {
        findWorkOrder: async () => remote,
        updateWorkOrder: vi.fn(async (_wo: string, input: UpdateWorkOrderBody) => {
          if (input.status === 'COMPLETED') {
            remote = { ...remote, status: 'COMPLETED', version: scenario === 'edited' ? 5 : 4, updatedAt: new Date() }
            if (scenario === 'conflict') throw new QmsRejected('version', 409, null)
            throw new Error('response lost')
          }
          remote = { ...remote, status: 'IN_PROGRESS', version: input.version + 1, updatedAt: new Date() }
          return remote
        }),
      }
      await sendLifecycle(no, api)
      if (scenario !== 'conflict') {
        expect(await db.lifecycleSync.findUnique({ where: id })).toMatchObject({ pending: true, completionAttemptVersion: 4 })
        if (scenario === 'synced') await db.qmsWorkOrder.update({ where: id, data: remote })
        if (scenario !== 'reversed') {
          await db.lifecycleSync.update({ where: id, data: { nextAttempt: new Date(0) } })
          await sendLifecycle(no, api)
          expect(api.updateWorkOrder).toHaveBeenCalledTimes(1)
        }
      }
      await db.projectUnit.deleteMany({ where: id })
      await db.$transaction(tx => queueLifecycle(tx, no, 'reverser'))
      await sendLifecycle(no, api)
      expect(remote.status).toBe(['edited', 'conflict'].includes(scenario) ? 'COMPLETED' : 'IN_PROGRESS')
      expect(await db.lifecycleSync.findUnique({ where: id })).toMatchObject({ pending: false, completionAttemptVersion: null })
    } finally {
      await cleanup()
    }
  })
})
