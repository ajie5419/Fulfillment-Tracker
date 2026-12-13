import { describe, expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { followRead, followWrite } from '../../shared/follow-record'
import { boardFollowQuery } from '../../shared/board-directory-query'
import type { RoleContext } from '../../server/services/auth/permissions'

const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
describe.skipIf(!url)('跟进台账', () => {
  it('校验对象与权限，保留历史，并发防覆盖，改期和关闭取消旧提醒，重开后独立计时', async () => {
    process.env.DATABASE_URL = url
    const { prisma: db } = await import('../../server/utils/prisma')
    const { readFollowRecords, writeFollowRecord, remindBoardFollows } = await import('../../server/services/plan/follow-record')
    const { listBoardFollow } = await import('../../server/services/plan/board-follow')
    const { listReminders } = await import('../../server/services/alerts/reminders')
    const workOrderNumber = 'T-JOURNAL-1'
    const userId = 'journal-pm'
    const ctx: RoleContext = { userId, isAdmin: false, pmOf: new Set([workOrderNumber]), businessDept: null, roles: [], deptHeadOf: [] }
    const stranger = { ...ctx, userId: 'stranger', pmOf: new Set<string>() }
    const scope = [workOrderNumber]
    const now = new Date('2041-01-01T15:59:00Z')
    const tomorrow = new Date('2041-01-01T16:00:00Z')
    const where = { workOrderNumber }
    const read = (query = {}, actor = ctx) => readFollowRecords(scope, actor, followRead.parse(query), tomorrow)
    try {
      await db.qmsWorkOrder.create({ data: { ...where, customerName: '客户', quantity: 1, status: 'IN_PROGRESS', updatedAt: now, deliveryDate: tomorrow } })
      await db.workOrderPlan.create({ data: { ...where, status: 'PUBLISHED', publishedAt: now } })
      const node = await db.planNode.create({ data: { ...where, name: '跟进节点', seq: 1, dept: 'TECH', planDate: tomorrow } })
      const input = followWrite.parse({ ...where, target: 'node', targetId: node.id, version: 0, action: 'save',
        communication: '电话确认', measures: '补充物料', result: '', promisedDay: '2041-01-03', nextDay: '2041-01-02' })
      const save = (changes = {}) => writeFollowRecord(scope, ctx, followWrite.parse({ ...input, ...changes }), now)
      await expect(writeFollowRecord([], ctx, input, now)).rejects.toThrow('无权')
      await expect(writeFollowRecord(scope, stranger, input, now)).rejects.toThrow('无权')
      await expect(save({ targetId: 'fake' })).rejects.toThrow('不在跟进清单')
      await expect(save({ nextDay: '2040-12-31' })).rejects.toThrow('早于今天')
      const { id } = await save()
      expect((await read({}, stranger)).total).toBe(0)
      await expect(read({ id }, stranger)).rejects.toThrow('无权')
      const list = await listBoardFollow(scope, ctx, boardFollowQuery.parse({}), now)
      expect(list.rows.find(r => r.id === node.id)?.record).toMatchObject({ id, closed: false, nextDay: input.nextDay })
      await expect(save()).rejects.toMatchObject({ statusCode: 409 })
      expect((await remindBoardFollows(now)).count).toBe(0)
      await Promise.all([remindBoardFollows(tomorrow), remindBoardFollows(tomorrow)])
      const reminders = await listReminders(userId, tomorrow)
      expect(reminders.items).toHaveLength(1)
      expect(reminders.items[0]).toMatchObject({ link: '/board?view=journal&record=' + id, mobileLink: '/m/board?view=journal&record=' + id })
      expect((await read({ state: 'due' })).total).toBe(1)
      const concurrent = await Promise.allSettled([save({ version: 1, nextDay: '2041-01-05' }), save({ version: 1, nextDay: '2041-01-05' })])
      expect(concurrent.filter(r => r.status === 'fulfilled')).toHaveLength(1)
      expect((await listReminders(userId, tomorrow)).unread).toBe(0)
      expect((await read({ state: 'due' })).total).toBe(0)
      await db.planNode.delete({ where: { id: node.id } })
      await save({ action: 'close', version: 2, nextDay: null, result: '已交付' })
      expect((await read({ state: 'closed' })).rows[0]?.entries[0]?.result).toBe('已交付')
      expect((await remindBoardFollows(new Date('2041-01-07'))).count).toBe(0)
      await expect(save({ version: 3 })).rejects.toMatchObject({ statusCode: 409 })
      await save({ action: 'reopen', version: 3 })
      expect((await remindBoardFollows(tomorrow)).count).toBe(1)
      const history = await read({ id, pageSize: 2, page: 2 })
      expect(history.total).toBe(4)
      expect(history.rows[0]?.entries.map(e => e.version)).toEqual([2, 1])
      expect(history.rows[0]?.entries[1]).toMatchObject({ communication: '电话确认', measures: '补充物料', promisedDay: input.promisedDay })
      const audit = await db.auditLog.findMany({ where: { entityId: id } })
      expect(audit).toHaveLength(6)
      expect(JSON.stringify(audit)).not.toContain('电话确认')
      const issue = await db.issue.create({ data: { ...where, issueNo: 'FT-JOURNAL-ISSUE', description: '异常',
        category: 'OTHER', source: 'MANUAL', status: 'ACCEPTED', reporterId: userId, dueDate: new Date('2040-12-20') } })
      const issueRef = { target: 'issue', targetId: issue.id }
      const journal = await save(issueRef)
      await db.issue.update({ where: { id: issue.id }, data: { reporterId: 'another' } })
      await expect(read({ id: journal.id })).rejects.toThrow('无权')
      await expect(save({ ...issueRef, version: 1 })).rejects.toThrow('无权')
    } finally {
      const ids = (await db.boardFollow.findMany({ where })).map(r => r.id)
      await db.auditLog.deleteMany({ where: { entityId: { in: ids } } })
      await db.reminder.deleteMany({ where: { userId } })
      await db.boardFollow.deleteMany({ where })
      await db.issue.deleteMany({ where })
      await db.planNode.deleteMany({ where })
      await db.workOrderPlan.deleteMany({ where })
      await db.qmsWorkOrder.deleteMany({ where })
      await db.$disconnect()
    }
  })
})
