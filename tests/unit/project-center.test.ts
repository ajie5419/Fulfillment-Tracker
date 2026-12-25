import { describe, expect, it } from 'vitest'
import { eventError, reportRange, rollingMonths, schedule, signerBody } from '../../shared/project-center'

describe('项目中心业务边界', () => {
  it('跨年排产与自然周、闰月按工厂日期计算', () => {
    expect(rollingMonths('2026-12')).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'])
    expect(reportRange('2027-01-03', 'week')).toEqual({start:'2026-12-28',end:'2027-01-03'})
    expect(reportRange('2028-02-13', 'month')).toEqual({start:'2028-02-01',end:'2028-02-29'})
  })
  it('拒绝重复设备和同人编审', () => {
    expect(schedule.safeParse({type:'SCHEDULE',units:[1,1],assemblyMonth:'2027-01',shipmentPlan:null,acceptancePlan:null,reason:'test'}).success).toBe(false)
    expect(signerBody.safeParse({plannerId:'a',leaderId:'a'}).success).toBe(false)
  })
  it('允许同日离厂与收单，禁止倒序和未来日期', () => {
    const unit={serial:'A',assembled:null,tested:null,departed:'2026-12-24',accepted:null}
    const action={type:'EVENT' as const,event:'accepted' as const,date:'2026-12-24',receipt:'file',units:[1],note:''}
    expect(eventError(unit,action,'2026-12-24')).toBe('')
    expect(eventError(unit,{...action,date:'2026-12-23'},'2026-12-24')).toContain('排序')
    expect(eventError(unit,action,'2026-12-23')).toContain('今天')
    expect(eventError(unit,{...action,receipt:undefined},'2026-12-24')).toContain('验收单')
  })
})
