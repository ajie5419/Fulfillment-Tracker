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
  const wo = 'PC-TEST-2701'
  const wo2 = 'PC-TEST-2702'
  const key = { workOrderNumber: wo }
  const author: RoleContext = {
    userId: 'pc-author',
    roles: [],
    businessDept: 'PROJECT',
    deptHeadOf: [],
    pmOf: new Set(),
    isAdmin: false,
  }
  const leader: RoleContext = { ...author, userId: 'pc-leader', roles: ['LEADER'], businessDept: null }
  const ownerCtx: RoleContext = { ...author, userId: 'pc-owner', roles: [], businessDept: 'PURCHASE' }
  const day = todayDay()

  async function cleanup() {
    const coordIds = (
      await db.projectCoordination.findMany({
        where: { OR: [{ authorId: author.userId }, { ownerId: ownerCtx.userId }] },
        select: { id: true },
      })
    ).map((c) => c.id)
    if (coordIds.length) {
      await db.coordinationEntry.deleteMany({ where: { caseId: { in: coordIds } } })
      await db.projectCoordination.deleteMany({ where: { id: { in: coordIds } } })
    }
    await db.issueLog.deleteMany({ where: { issue: { workOrderNumber: { in: [wo, wo2] } } } })
    await db.issue.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.notifyRole.deleteMany({ where: { userId: leader.userId } })
    await db.reminder.deleteMany({ where: { userId: { in: [author.userId, leader.userId, ownerCtx.userId] } } })
    await db.auditLog.deleteMany({
      where: {
        OR: [
          { entityType: 'ProjectProfile', entityId: { in: [wo, wo2] } },
          { entityType: 'ProjectCoordination', entityId: { in: coordIds } },
          { entityType: 'ProjectHistorySnapshot', actorId: author.userId },
          { entityType: 'ProjectReport', actorId: { in: [author.userId, leader.userId] } },
        ],
      },
    })
    await db.projectHistorySnapshot.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.projectDeviceRecord.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.projectReport.deleteMany({ where: { owner: author.userId } })
    await db.projectReview.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.lifecycleSync.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.projectProfile.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.projectUnit.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.uploadFile.deleteMany({ where: { id: { in: ['pc-test-file', 'pc-record-file'] } } })
    await db.assemblyNodePurchase.deleteMany({ where: { node: { workOrderNumber: wo2 } } })
    await db.assemblyNode.deleteMany({ where: { workOrderNumber: wo2 } })
    await db.purchaseLine.deleteMany({ where: { workOrderNumber: wo2 } })
    await db.planChangeLog.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.planNode.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.workOrderPlan.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.qmsWorkOrder.deleteMany({ where: { workOrderNumber: { in: [wo, wo2] } } })
    await db.qmsUser.deleteMany({ where: { id: { in: [author.userId, leader.userId, ownerCtx.userId] } } })
  }

  beforeAll(async () => {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: DB }, stdio: 'ignore' })
    process.env.DATABASE_URL = DB
    db = (await import('../../server/utils/prisma')).prisma
    command = (await import('../../server/services/projects/commands')).projectCommand
    plan = (await import('../../server/services/projects/reviews')).proposePlan
    await cleanup()
    await db.qmsUser.createMany({
      data: [
        { id: author.userId, username: author.userId, realName: '计划编制人', status: 'ACTIVE', updatedAt: new Date() },
        { id: leader.userId, username: leader.userId, realName: '审批领导', status: 'ACTIVE', updatedAt: new Date() },
        { id: ownerCtx.userId, username: ownerCtx.userId, realName: '采购责任人', status: 'ACTIVE', updatedAt: new Date() },
      ],
      skipDuplicates: true,
    })
    await db.qmsWorkOrder.createMany({
      data: [
        {
          workOrderNumber: wo,
          customerName: 'Test',
          projectName: '测试搬梁机',
          division: '车辆OBU',
          quantity: 4,
          deliveryDate: parseDay('2030-12-01'),
          effectiveTime: parseDay(day),
          updatedAt: new Date(),
          status: 'OPEN',
        },
        {
          workOrderNumber: wo2,
          customerName: 'Test-2',
          projectName: '测试制氧机',
          division: '路桥OBU',
          quantity: 2,
          deliveryDate: parseDay('2030-12-15'),
          effectiveTime: parseDay(day),
          updatedAt: new Date(),
          status: 'OPEN',
        },
      ],
    })
  })

  afterAll(async () => {
    if (db) await cleanup()
  })

  async function act(action: ProjectAction, ctx = author, targetWo = wo) {
    const version = (await db.projectProfile.findUnique({ where: { workOrderNumber: targetWo } }))?.version ?? 0
    return command(ctx, { workOrderNumber: targetWo, version, action })
  }
  async function decide(approve = true, ctx = leader, targetWo = wo) {
    const { id } = await db.projectReview.findFirstOrThrow({ where: { workOrderNumber: targetWo, state: 'PENDING' } })
    return act({ type: 'REVIEW', id, approve, comment: 'test' }, ctx, targetWo)
  }

  it('keeps the published version active until a different leader approves changes', async () => {
    await plan(author, { type: 'ADD', input: { name: 'Assembly', dept: 'PRODUCTION', planDate: parseDay('2030-11-01') } }, wo)
    await plan(author, { type: 'PUBLISH' }, wo)
    expect((await db.workOrderPlan.findUniqueOrThrow({ where: key })).status).toBe('DRAFT')
    await expect(decide(true, { ...author, roles: ['LEADER'] })).rejects.toThrow('自审')
    expect(await db.lifecycleSync.findUnique({ where: key })).toBeNull()
    await decide()
    expect(await db.lifecycleSync.findUnique({ where: key })).toMatchObject({ pending: true, actorId: leader.userId })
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
    await plan(
      author,
      { type: 'ADD', input: { name: 'Test', dept: 'PRODUCTION', startDate: parseDay('2030-11-03'), planDate: parseDay('2030-11-09'), reason: 'overlap' } },
      wo,
    )
    await decide()
    const conflict = (await ledger(author, [wo])).rows[0]
    expect(conflict).toMatchObject({ status: 'RISK', risk: true, expected: null, missing: [], blockers: [] })
    await db.planNode.deleteMany({ where: { ...key, name: 'Test' } })
  })

  it('restricts compilation and approval to named signers even for other leaders', async () => {
    const signers = { plannerId: 'pc-assigned', leaderId: 'pc-boss' }
    const { planner, approver } = await import('../../server/services/projects/reviews')
    expect(planner({ ...author, signers })).toBe(false)
    expect(approver({ ...leader, signers })).toBe(false)
    expect(planner({ ...author, signers, userId: signers.plannerId })).toBe(true)
    expect(approver({ ...leader, signers, userId: signers.leaderId })).toBe(true)
  })

  it('rejects stale schedules, binds receipts/records, supports revocation, syncPlan, reports & leader directives', async () => {
    const schedule = {
      type: 'SCHEDULE' as const,
      units: [1, 2],
      assemblyMonth: day.slice(0, 7),
      shipmentPlan: day,
      acceptancePlan: day,
      reason: 'initial',
      syncPlan: true,
    }
    await act(schedule)
    expect(await db.projectUnit.count({ where: key })).toBe(0)
    await act({ type: 'SERIAL', ordinal: 1, serial: 'PC-SERIAL-1' })
    await expect(decide()).rejects.toThrow('已变化')
    await decide(false)
    await act(schedule)
    await decide()
    // syncPlan aligned the published production plan node to shipmentPlan
    const syncedNode = await db.planNode.findFirstOrThrow({ where: { ...key, dept: 'PRODUCTION' } })
    expect(syncedNode.planDate.toISOString().slice(0, 10)).toBe(day)

    await db.uploadFile.createMany({
      data: [
        { id: 'pc-test-file', storedName: 'test.pdf', uploaderId: author.userId, mime: 'application/pdf', size: 10 },
        { id: 'pc-record-file', storedName: 'rec.pdf', uploaderId: author.userId, mime: 'application/pdf', size: 12 },
      ],
    })
    const receipt = { type: 'EVENT' as const, event: 'accepted' as const, date: day, units: [1], note: '', receipt: 'pc-test-file' }
    await expect(act(receipt)).rejects.toThrow('离厂')
    const departure = { type: 'EVENT' as const, units: [1], date: day, event: 'departed' as const, note: 'batch-1' }
    await expect(act(departure, leader)).rejects.toThrow('权限')
    await expect(act({ ...departure, units: [1, 2] })).rejects.toThrow('出厂编号')
    await act(departure)
    await act({ ...departure, event: 'siteNote', note: 'private site note' })
    await act({ type: 'PROFILE', contract: null, sales: '', focus: 'private focus', nextAction: 'private action' })
    await act({ type: 'DEVICE_RECORD', ordinal: 1, kind: 'QUALITY', detail: '出厂终检合格', fileId: 'pc-record-file' })

    const audits = await db.auditLog.findMany({ where: { entityType: 'ProjectProfile', entityId: wo } })
    const metadata = (action: string) => audits.filter((r) => r.action === action).map((r) => r.metadata)
    expect(metadata('project.profile')).toEqual([{ version: expect.any(Number) }])
    expect(metadata('project.event')).toContainEqual({ version: expect.any(Number), units: [1], event: 'siteNote' })
    expect(metadata('project.review')).toContainEqual({
      version: expect.any(Number),
      reviewId: expect.any(String),
      fromState: 'PENDING',
      toState: 'RETURNED',
    })
    expect(metadata('project.device_record')).toContainEqual({
      version: expect.any(Number),
      ordinal: 1,
      kind: 'QUALITY',
      hasFile: true,
    })
    expect((await db.projectProfile.findUniqueOrThrow({ where: key })).nextAction).toBe('private action')
    expect((await db.projectUnit.findFirstOrThrow({ where: { ...key, ordinal: 1 } })).siteNote).toContain('private site note')
    await expect(act(departure)).rejects.toThrow('已登记')
    await act(receipt)

    // Verify revocation blocks revoking departed while accepted exists, then allows revoking accepted
    await expect(act({ type: 'REVOKE_EVENT', units: [1], event: 'departed', reason: 'mistake' })).rejects.toThrow('验收')
    await act({ type: 'REVOKE_EVENT', units: [1], event: 'accepted', reason: 'upload wrong file' })
    expect((await db.projectUnit.findFirstOrThrow({ where: { ...key, ordinal: 1 } })).accepted).toBeNull()
    // Re-bind fresh acceptance for downstream checks
    await db.uploadFile.update({ where: { id: 'pc-test-file' }, data: { acceptanceOrder: null } })
    await act(receipt)

    const { ledger } = await import('../../server/services/projects/ledger')
    const data = await ledger(author, [wo])
    expect(data.rows[0]).toMatchObject({ accepted: 1, shipped: 1, quantity: 4, completed: null, qualityCount: 1 })
    const { projectWorkbook } = await import('../../app/utils/projectWorkbook')
    const ExcelJS = (await import('exceljs')).default
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(await projectWorkbook(JSON.parse(JSON.stringify(data)), day.slice(0, 7)))
    expect(book.getWorksheet('履约台账')?.getCell('J2').value).toBe('部分发货')
    expect(book.getWorksheet('组装排产')?.getCell('D3').value).toBe(2)
    expect(book.getWorksheet('发货验收')?.getCell('K2').value).toBe(day)

    const { reports, commentReport, projectCockpit } = await import('../../server/services/projects/reports')
    const report = await reports(author, [wo], { day, mode: 'week' }, 'original')
    expect(report.history[0]?.text).toContain('original')
    expect(report.analysis.cards.length).toBeGreaterThanOrEqual(4)
    expect((await reports(author, [], { day, mode: 'week' })).history).toEqual([])

    const archivedId = report.history[0]?.id
    expect(archivedId).toBeTruthy()
    await commentReport(leader, { id: archivedId ?? '', comment: '请加快剩余3台组装' })
    const refreshedReport = await reports(leader, [wo], { day, mode: 'week' })
    expect(refreshedReport.history[0]?.leaderComment).toBe('请加快剩余3台组装')

    const cockpit = await projectCockpit(leader, [wo])
    expect(cockpit.activeProjects).toBe(1)
    expect(cockpit.cards.length).toBeGreaterThanOrEqual(4)
  })

  it('supports multi-project coordination closed loop, leader directives, history import and kitting-ready linkage', async () => {
    const { changeCoordination, coordinationBoard, scanCoordinationReminders } = await import(
      '../../server/services/projects/coordination'
    )
    const created = await changeCoordination(author, {
      action: 'CREATE',
      category: 'PURCHASE',
      title: '液压泵站跨项目缺料',
      ownerId: ownerCtx.userId,
      deadline: day,
      impacts: [
        { wo, units: [2, 3], days: 5 },
        { wo: wo2, units: [], days: 3 },
      ],
      note: '请采购部落实交期',
    })
    expect(created.state).toBe('OPEN')

    await changeCoordination(ownerCtx, {
      action: 'SUBMIT',
      id: created.id,
      version: created.version,
      note: '供应商已发货',
    })
    // Owner cannot self-close
    await expect(
      changeCoordination(ownerCtx, { action: 'CLOSE', id: created.id, version: created.version + 1, note: '自关' }),
    ).rejects.toThrow('无权')

    // Leader directive returns VERIFY back to OPEN and emits RED reminder
    const directed = await changeCoordination(leader, {
      action: 'DIRECT',
      id: created.id,
      version: created.version + 1,
      note: '务必今日盯紧物流单号',
    })
    expect(directed.state).toBe('OPEN')
    const redRem = await db.reminder.findFirst({ where: { userId: ownerCtx.userId, level: 'RED', kind: 'COORDINATION' } })
    expect(redRem).not.toBeNull()

    const escalated = await scanCoordinationReminders()
    expect(escalated).toBeGreaterThanOrEqual(0)

    await changeCoordination(ownerCtx, { action: 'SUBMIT', id: created.id, version: directed.version, note: '已到货入库' })
    const closed = await changeCoordination(author, {
      action: 'CLOSE',
      id: created.id,
      version: directed.version + 1,
      note: '核实已到货，关闭',
    })
    expect(closed.state).toBe('CLOSED')

    const board = await coordinationBoard(author, [wo, wo2])
    expect(board.summary.closed).toBeGreaterThanOrEqual(1)

    // Historical Excel import idempotency
    const { saveHistory } = await import('../../server/services/projects/history')
    const firstImport = await saveHistory(author, [
      { workOrderNumber: wo2, kind: 'LEDGER', sheet: '台账', row: 2, description: '历史记录A' },
    ])
    expect(firstImport).toEqual({ added: 1, skipped: 0 })
    const secondImport = await saveHistory(author, [
      { workOrderNumber: wo2, kind: 'LEDGER', sheet: '台账', row: 5, description: '历史记录A' },
    ])
    expect(secondImport).toEqual({ added: 0, skipped: 1 })

    // Purchase arrival -> kitting ready notification
    const line = await db.purchaseLine.create({
      data: {
        workOrderNumber: wo2,
        materialName: '液压阀组',
        quantity: 1,
        unit: '套',
        needDate: parseDay('2030-12-10'),
        status: 'OPEN',
        stage: 'PRODUCTION',
      },
    })
    const kitNode = await db.assemblyNode.create({
      data: {
        workOrderNumber: wo2,
        name: '总装齐套节点',
        needDate: parseDay('2030-12-12'),
        ownerId: ownerCtx.userId,
        purchases: { create: [{ purchaseLineId: line.id }] },
      },
    })
    const { confirmArrival } = await import('../../server/services/purchases/purchases')
    await confirmArrival(line.id, { source: 'PC' }, author.userId)
    const kitRem = await db.reminder.findFirst({
      where: { userId: ownerCtx.userId, kind: 'PROJECT_READY', dedupeKey: { contains: kitNode.id } },
    })
    expect(kitRem).not.toBeNull()

    // Unified Issue (1.A): cross-WO impacts, unit count, delayDays & leader directive supervision
    await db.notifyRole.create({ data: { userId: leader.userId, role: 'LEADER' } })
    const { createIssue, acceptIssue, resolveIssue, directIssue, getIssue } = await import('../../server/services/issues/issues')
    const createdIssue = await createIssue(
      {
        workOrderNumber: wo,
        category: 'MATERIAL_MGMT',
        description: '主泵站延期导致跨项目受阻',
        impactOrders: [wo2],
        impactUnits: 3,
        delayDays: 7,
      },
      author.userId,
    )
    await acceptIssue(createdIssue.id, { userId: author.userId, isAdmin: true }, { responsibleUserId: ownerCtx.userId })
    await resolveIssue(createdIssue.id, { userId: ownerCtx.userId, isAdmin: false }, '已联系加急发运')
    await expect(directIssue(createdIssue.id, { userId: ownerCtx.userId, isAdmin: false }, '越权批示')).rejects.toThrow('领导')
    const directedIssue = await directIssue(createdIssue.id, { userId: leader.userId, isAdmin: false }, '今日内必须落实物流单号')
    expect(directedIssue.status).toBe('ACCEPTED')
    const detail = await getIssue(createdIssue.id, { userId: leader.userId, isAdmin: false })
    expect(detail).toMatchObject({
      impactOrders: [wo2],
      impactUnits: 3,
      delayDays: 7,
      directive: '今日内必须落实物流单号',
      directiveBy: leader.userId,
    })
    const directRem = await db.reminder.findFirst({
      where: { userId: ownerCtx.userId, kind: 'ISSUE_DIRECT', level: 'RED' },
    })
    expect(directRem).not.toBeNull()
  })
})
