import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import type { RoleContext } from '../../server/services/auth/permissions'
import type { ProjectAction } from '../../shared/project-center'
import { parseDay, todayDay } from '../../shared/dates'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
describe.skipIf(!DB)('Project center lifecycle', () => {
  let db: typeof import('../../server/utils/prisma').prisma
  let command: typeof import('../../server/services/projects/commands').projectCommand
  let plan: typeof import('../../server/services/projects/reviews').proposePlan
  const wo = 'PC-TEST-2701',
    key = { workOrderNumber: wo }
  const author: RoleContext = {
    userId: 'pc-author',
    roles: [],
    businessDept: 'PROJECT',
    deptHeadOf: [],
    pmOf: new Set(),
    isAdmin: false,
  }
  const leader: RoleContext = { ...author, userId: 'pc-leader', roles: ['LEADER'], businessDept: null }
  const day = todayDay()
  async function cleanup() {
    await db.auditLog.deleteMany({ where: { entityType: 'ProjectProfile', entityId: wo } })
    await db.projectReport.deleteMany({ where: { owner: author.userId } })
    await db.projectReview.deleteMany({ where: key })
    await db.projectProfile.deleteMany({ where: key })
    await db.projectUnit.deleteMany({ where: key })
    await db.uploadFile.deleteMany({ where: { id: 'pc-test-file' } })
    await db.planChangeLog.deleteMany({ where: key })
    await db.planNode.deleteMany({ where: key })
    await db.workOrderPlan.deleteMany({ where: key })
    await db.qmsWorkOrder.deleteMany({ where: key })
  }
  beforeAll(async () => {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: DB }, stdio: 'ignore' })
    process.env.DATABASE_URL = DB
    db = (await import('../../server/utils/prisma')).prisma
    command = (await import('../../server/services/projects/commands')).projectCommand
    plan = (await import('../../server/services/projects/reviews')).proposePlan
    await cleanup()
    await db.qmsWorkOrder.create({
      data: {
        ...key,
        customerName: 'Test',
        quantity: 4,
        deliveryDate: parseDay('2030-12-01'),
        effectiveTime: parseDay(day),
        updatedAt: new Date(),
        status: 'OPEN',
      },
    })
  })
  afterAll(async () => {
    if (db) await cleanup()
  })
  async function act(action: ProjectAction, ctx = author) {
    const version = (await db.projectProfile.findUnique({ where: key }))?.version ?? 0
    return command(ctx, { ...key, version, action })
  }
  async function decide(approve = true, ctx = leader) {
    const { id } = await db.projectReview.findFirstOrThrow({ where: { ...key, state: 'PENDING' } })
    return act({ type: 'REVIEW', id, approve, comment: 'test' }, ctx)
  }
  it('keeps the published version active until a different leader approves changes', async () => {
    await plan(author, { type: 'ADD', input: { name: 'Assembly', dept: 'PRODUCTION', planDate: parseDay('2030-11-01') } }, wo)
    await plan(author, { type: 'PUBLISH' }, wo)
    expect((await db.workOrderPlan.findUniqueOrThrow({ where: key })).status).toBe('DRAFT')
    await expect(decide(true, { ...author, roles: ['LEADER'] })).rejects.toThrow('自审')
    await decide()
    const node = await db.planNode.findFirstOrThrow({ where: key })
    expect(node.baselineDate).toEqual(node.planDate)
    const change = { type: 'EDIT' as const, id: node.id, input: { planDate: parseDay('2030-11-05'), reason: 'test' } }
    await plan(author, change)
    await decide(false)
    expect((await db.planNode.findUniqueOrThrow({ where: { id: node.id } })).planDate).toEqual(node.planDate)
    const linked = { ...change, input: { ...change.input, linkedDates: true } }
    const preview = await plan(author, { ...linked, input: { ...linked.input, preview: true } })
    expect(preview.preview?.changes).toHaveLength(1)
    expect(await db.projectReview.count({ where: { ...key, state: 'PENDING' } })).toBe(0)
    await plan(author, { ...linked, input: { ...linked.input, previewToken: preview.preview?.token } })
    await decide()
    expect(await db.planNode.findUnique({ where: { id: node.id } })).toMatchObject({
      planDate: change.input.planDate,
      baselineDate: node.planDate,
    })
    const { ledger } = await import('../../server/services/projects/ledger')
    expect((await ledger(author, [wo])).rows[0]?.status).toBe('ACTIVE')
    await plan(author, { type: 'ADD', input: { name: 'Test', dept: 'PRODUCTION', startDate: parseDay('2030-11-03'), planDate: parseDay('2030-11-09'), reason: 'overlap' } }, wo)
    await decide()
    const conflict = (await ledger(author, [wo])).rows[0]
    expect(conflict).toMatchObject({ status: 'RISK', risk: true, expected: null, missing: [], blockers: [] })
    await db.planNode.deleteMany({where:{...key,name:'Test'}})
  })
  it('restricts compilation and approval to named signers even for other leaders', async () => {
    const signers = { plannerId: 'pc-assigned', leaderId: 'pc-boss' }
    const { planner, approver } = await import('../../server/services/projects/reviews')
    expect(planner({ ...author, signers })).toBe(false)
    expect(approver({ ...leader, signers })).toBe(false)
    expect(planner({ ...author, signers, userId: signers.plannerId })).toBe(true)
    expect(approver({ ...leader, signers, userId: signers.leaderId })).toBe(true)
  })
  it('rejects stale schedules and binds a signed receipt only after departure', async () => {
    const schedule = {
      type: 'SCHEDULE' as const,
      units: [1, 2],
      assemblyMonth: day.slice(0, 7),
      shipmentPlan: day,
      acceptancePlan: day,
      reason: 'initial',
    }
    await act(schedule)
    expect(await db.projectUnit.count({ where: key })).toBe(0)
    await act({ type: 'SERIAL', ordinal: 1, serial: 'PC-SERIAL-1' })
    await expect(decide()).rejects.toThrow('已变化')
    await decide(false)
    await act(schedule)
    await decide()
    await db.uploadFile.create({
      data: { id: 'pc-test-file', storedName: 'test.pdf', uploaderId: author.userId, mime: 'application/pdf', size: 10 },
    })
    const receipt = { type: 'EVENT' as const, event: 'accepted' as const, date: day, units: [1], note: '', receipt: 'pc-test-file' }
    await expect(act(receipt)).rejects.toThrow('离厂')
    const departure = { type: 'EVENT' as const, units: [1], date: day, event: 'departed' as const, note: 'batch-1' }
    await expect(act(departure, leader)).rejects.toThrow('权限')
    await expect(act({ ...departure, units: [1, 2] })).rejects.toThrow('出厂编号')
    await act(departure)
    await act({ ...departure, event: 'siteNote', note: 'private site note' })
    await act({ type: 'PROFILE', contract: null, sales: '', focus: 'private focus', nextAction: 'private action' })
    const audits = await db.auditLog.findMany({ where: { entityType: 'ProjectProfile', entityId: wo } })
    const metadata = (action: string) => audits.filter((r) => r.action === action).map((r) => r.metadata)
    expect(metadata('project.profile')).toEqual([{ version: expect.any(Number) }])
    expect(metadata('project.event')).toContainEqual({ version: expect.any(Number), units: [1], event: 'siteNote' })
    expect(metadata('project.review')).toContainEqual({
      version: expect.any(Number), reviewId: expect.any(String), fromState: 'PENDING', toState: 'RETURNED',
    })
    expect((await db.projectProfile.findUniqueOrThrow({ where: key })).nextAction).toBe('private action')
    expect((await db.projectUnit.findFirstOrThrow({ where: { ...key, ordinal: 1 } })).siteNote).toContain('private site note')
    await expect(act(departure)).rejects.toThrow('已登记')
    await act(receipt)
    const { ledger } = await import('../../server/services/projects/ledger')
    const data = await ledger(author, [wo])
    expect(data.rows[0]).toMatchObject({ accepted: 1, shipped: 1, quantity: 4, completed: null })
    const { projectWorkbook } = await import('../../app/utils/projectWorkbook')
    const ExcelJS = (await import('exceljs')).default
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await projectWorkbook(JSON.parse(JSON.stringify(data)), day.slice(0, 7)))
    expect(book.getWorksheet('履约台账')?.getCell('J2').value).toBe('部分发货')
    expect(book.getWorksheet('组装排产')?.getCell('D3').value).toBe(2)
    expect(book.getWorksheet('发货验收')?.getCell('K2').value).toBe(day)
    const { reports } = await import('../../server/services/projects/reports')
    const report = await reports(author, [wo], { day, mode: 'week' }, 'original')
    expect(report.history[0]?.text).toContain('original')
    expect((await reports(author, [], { day, mode: 'week' })).history).toEqual([])
  })
})
