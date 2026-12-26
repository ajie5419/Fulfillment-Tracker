import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { addDays, parseDay } from '../../shared/dates'
import { shanghaiDay } from '../../server/services/alerts/rules'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)

describe.skipIf(!DB)('project archive dossier (MySQL)', () => {
  let db: PrismaClient
  let plan: typeof import('../../server/services/plan/plan')
  let archive: typeof import('../../server/services/projects/archive')
  const wo = 'TEST-ARCHIVE-DOSSIER'
  const actor = 'archive-test-user'
  const fileReceiptId = 'file-archive-receipt-1'
  const fileReleaseId = 'file-archive-release-1'
  const fileDeviceId = 'file-archive-device-1'

  async function clean() {
    const nodes = await db.planNode.findMany({ where: { workOrderNumber: wo }, select: { id: true } })
    if (nodes.length) {
      await db.todo.deleteMany({ where: { refType: 'planNode', refId: { in: nodes.map((n) => n.id) } } })
    }
    await db.uploadFile.deleteMany({ where: { id: { in: [fileReceiptId, fileReleaseId, fileDeviceId] } } })
    await db.release.deleteMany({ where: { workOrderNumber: wo } })
    await db.projectDeviceRecord.deleteMany({ where: { workOrderNumber: wo } })
    await db.projectUnit.deleteMany({ where: { workOrderNumber: wo } })
    await db.projectProfile.deleteMany({ where: { workOrderNumber: wo } })
    await db.purchaseLine.deleteMany({ where: { workOrderNumber: wo } })
    await db.issue.deleteMany({ where: { workOrderNumber: wo } })
    await db.planChangeLog.deleteMany({ where: { workOrderNumber: wo } })
    await db.planNode.deleteMany({ where: { workOrderNumber: wo } })
    await db.workOrderPlan.deleteMany({ where: { workOrderNumber: wo } })
    await db.qmsWorkOrder.deleteMany({ where: { workOrderNumber: wo } })
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB
    plan = await import('../../server/services/plan/plan')
    archive = await import('../../server/services/projects/archive')
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
  })

  afterAll(async () => {
    if (!db) return
    try {
      await clean()
    } finally {
      await db.$disconnect()
    }
  })

  it('aggregates timeline, delay rate, delayed departments, delay reasons and all process materials', async () => {
    const today = shanghaiDay(new Date())
    const due = addDays(today, -2)
    await db.qmsWorkOrder.create({
      data: {
        workOrderNumber: wo,
        projectName: '归档全貌测试项目',
        customerName: '测试客户',
        status: 'COMPLETED',
        quantity: 1,
        deliveryDate: parseDay(due),
        effectiveTime: parseDay(addDays(today, -40)),
        updatedAt: new Date(),
      },
    })

    const n1 = await plan.createNode(wo, {
      name: '图纸设计',
      dept: 'TECH',
      planDate: parseDay(addDays(today, -20)),
      preds: [],
    }, actor)
    const n2 = await plan.createNode(wo, {
      name: '外购件到货',
      dept: 'PURCHASE',
      startDate: parseDay(addDays(today, -19)),
      planDate: parseDay(addDays(today, -10)),
      preds: [n1.id],
    }, actor)
    await plan.publishPlan(wo, actor)

    await plan.completeNode(n1.id, parseDay(addDays(today, -20)), actor)
    await plan.completeNode(n2.id, parseDay(addDays(today, -5)), actor)
    await db.planChangeLog.create({
      data: {
        workOrderNumber: wo,
        nodeId: n2.id,
        nodeName: '外购件到货',
        kind: 'DATE',
        oldDate: parseDay(addDays(today, -10)),
        newDate: parseDay(addDays(today, -5)),
        reason: '供应商液压阀排产延后',
        actorId: actor,
      },
    })
    await db.purchaseLine.create({
      data: {
        workOrderNumber: wo,
        materialName: '比例液压阀',
        quantity: 2,
        needDate: parseDay(addDays(today, -10)),
        arrivedDate: parseDay(addDays(today, -5)),
        status: 'ARRIVED',
        delayReason: 'SUPPLIER',
        delayNote: '阀块二次返修',
        buyerId: actor,
      },
    })
    await db.issue.create({
      data: {
        issueNo: 'ISS-ARCHIVE-1',
        workOrderNumber: wo,
        category: 'MATERIAL_MGMT',
        title: '液压阀缺料影响装配',
        description: '液压阀到货推迟 5 天导致总装延后',
        source: 'MANUAL',
        status: 'CLOSED',
        delayDays: 5,
        reporterId: actor,
      },
    })

    const rel = await db.release.create({
      data: {
        releaseNo: 'FF-ARCHIVE-001',
        type: 'DRAWING',
        workOrderNumber: wo,
        version: 'V1',
        description: '总装施工图',
        issuerId: actor,
      },
    })
    await db.uploadFile.createMany({
      data: [
        { id: fileReleaseId, storedName: 'drawing-v1.pdf', mime: 'application/pdf', size: 10240, uploaderId: actor, releaseId: rel.id },
        { id: fileReceiptId, storedName: 'acceptance.pdf', mime: 'application/pdf', size: 20480, uploaderId: actor, acceptanceOrder: wo },
        { id: fileDeviceId, storedName: 'inspection-report.pdf', mime: 'application/pdf', size: 8192, uploaderId: actor, acceptanceOrder: wo },
      ],
    })
    await db.projectUnit.create({
      data: {
        workOrderNumber: wo,
        ordinal: 1,
        serial: 'SN-ARCHIVE-001',
        departed: addDays(today, -1),
        accepted: today,
        receipt: fileReceiptId,
      },
    })
    await db.projectDeviceRecord.create({
      data: {
        workOrderNumber: wo,
        ordinal: 1,
        kind: 'QUALITY',
        detail: '出厂终检合格报告归档',
        fileId: fileDeviceId,
        authorId: actor,
      },
    })

    const result = await archive.getProjectArchive(wo)
    expect(result.summary.totalLeafNodes).toBe(2)
    expect(result.summary.delayedLeafNodes).toBe(1)
    expect(result.summary.delayRate).toBe(50)
    expect(result.summary.delayedDepts).toEqual([
      expect.objectContaining({ dept: 'PURCHASE', label: '采购部', delayedNodes: 1, maxDelayDays: 5 }),
    ])
    expect(result.summary.shippedAt).toBe(addDays(today, -1))
    expect(result.summary.completedAt).toBe(today)
    expect(result.summary.deliveryVarianceDays).toBe(2)

    expect(result.delayReasons.map((r) => r.source)).toEqual(
      expect.arrayContaining(['PLAN_CHANGE', 'PURCHASE_DELAY', 'ISSUE']),
    )
    expect(result.counts).toEqual({
      releases: 1,
      acceptanceReceipts: 1,
      deviceFiles: 1,
      issueFiles: 0,
      historySnapshots: 0,
    })
    expect(result.materials.map((m) => m.fileId).sort()).toEqual([fileDeviceId, fileReceiptId, fileReleaseId].sort())
  })
})
