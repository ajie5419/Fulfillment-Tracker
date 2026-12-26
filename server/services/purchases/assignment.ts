import { prisma } from '../../utils/prisma'
import { loadDeptIndex, resolveBusinessDept } from '../auth/departments'
import { FlowError } from '../flow/errors'

export async function assertProcurementBuyer(id: string) {
  const user = await prisma.qmsUser.findFirst({ where: { id, status: 'ACTIVE', isDeleted: false } })
  if (!user || resolveBusinessDept(user.departmentId, await loadDeptIndex()) !== 'PURCHASE')
    throw new FlowError('请选择在职采购部人员')
}
