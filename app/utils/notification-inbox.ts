import type { Card } from '~/composables/useWorkbenchFeed'
import type { ReminderItem } from '~/composables/useReminders'
import { RULE_TEXT } from '#shared/alert-rules'

export interface ParsedNotification {
  card: Card
  reminder: ReminderItem
  /** 去掉前缀【红】/【黄】/【提醒】、尾部工单号和长操作说明后的精简标题 */
  shortTitle: string
  /** 对象主体（如：异常 DEMO-ISS-001（设计）、图纸 FF-261115-001） */
  subject: string
  /** 一眼看出的重点短语（如：超期 3 天未解决、逾期 1 天、未签收） */
  highlight: string | null
  /** 补充背景说明（如：要求解决日 2026-11-17、计划 2026-11-19 完成） */
  detail: string | null
  /** 从长括号提取的操作说明（如“请在部门计划里分解…”） */
  hint: string | null
  /** 若为计划节点提醒，提取出节点名与计划日 */
  nodeLabel: string | null
  planDate: string | null
  /** 若为发放单签收提醒，提取单据主体、已发天数、未签收人 */
  releaseKey: string | null
  releaseDays: string | null
  releaseRecipient: string | null
  /** 同类聚合子类别 */
  subKind: string
}

export interface NotificationGroup {
  key: string
  /** 兼容展示用的完整精简标题 */
  title: string
  /** 突出展示的对象主体 */
  subject: string
  /** 一眼看出的核心异常/重点徽章 */
  highlight: string | null
  /** 补充背景信息 */
  detail: string | null
  hint: string | null
  wo: string | null
  rule: ReminderItem['rule']
  ruleText: string
  level: ReminderItem['level']
  cleared: boolean
  issueNo: string | null
  createdAt: string
  unreadCount: number
  primaryLink: string | null
  items: ParsedNotification[]
}

const PREFIX_RE = /^【(?:红|黄|提醒)】\s*/
const PLAN_NODE_RE = /^总计划节点\s+(.+?)\s*[：:]\s*(?:计划\s*(\d{4}-\d{2}-\d{2})[，,]?\s*)?(.*)$/
const HINT_RE = /[（(](请[^）)]+|待[^）)]+)[）)]/
const RELEASE_UNSIGNED_RE = /^(.+?)\s*[：:]\s*(已发放\s*\d+\s*天)[，,]\s*(.+?)(?:仍未签收|未签收|未确认).*$/
const ISSUE_OVERDUE_RE = /^超要求解决日\s*(\d{4}-\d{2}-\d{2})\s*(\d+\s*天未解决.*)$/
const PLAN_OVERDUE_RE = /^(计划\s*\d{4}-\d{2}-\d{2}\s*[^，,]*)[，,]\s*(已逾期\s*\d+\s*天.*|已超期\s*\d+\s*天.*)$/
const GENERIC_HIGHLIGHT_RE = /(已?(?:超期|逾期)\s*\d+\s*(?:天|小时)[^，。]*|超承诺日\s*\d+\s*天[^，。]*|仍无承诺到货日|待受理超时[^，。]*|未签收|未确认|卡交期)/

const LEVEL_RANK: Record<ReminderItem['level'], number> = { RED: 0, YELLOW: 1, REMIND: 2 }

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function splitFocus(body: string): { highlight: string | null; detail: string | null } {
  const clean = body.trim()
  if (!clean) return { highlight: null, detail: null }
  const issueMatch = clean.match(ISSUE_OVERDUE_RE)
  if (issueMatch?.[1] && issueMatch[2]) {
    return { highlight: `超期 ${issueMatch[2]}`, detail: `要求解决日 ${issueMatch[1]}` }
  }
  const planMatch = clean.match(PLAN_OVERDUE_RE)
  if (planMatch?.[1] && planMatch[2]) {
    return { highlight: planMatch[2].replace(/^已/, ''), detail: planMatch[1] }
  }
  const generic = clean.match(GENERIC_HIGHLIGHT_RE)
  if (generic?.[1]) {
    const rest = clean.replace(generic[0], '').replace(/^[，,、\s]+|[，,、\s]+$/g, '')
    return { highlight: generic[1].trim(), detail: rest || null }
  }
  return { highlight: null, detail: clean }
}

export function parseNotificationCard(card: Card): ParsedNotification | null {
  const r = card.reminder
  if (!r) return null
  let text = card.title.replace(PREFIX_RE, '').trim()
  if (card.wo) {
    const woTail = new RegExp(`\\s*[（(]${escapeRegExp(card.wo)}[）)]\\s*$`)
    text = text.replace(woTail, '').trim()
  }
  let hint: string | null = null
  const hintMatch = text.match(HINT_RE)
  if (hintMatch?.[1]) {
    hint = hintMatch[1].trim()
    text = text.replace(hintMatch[0], '').trim()
  }

  let nodeLabel: string | null = null
  let planDate: string | null = null
  let releaseKey: string | null = null
  let releaseDays: string | null = null
  let releaseRecipient: string | null = null
  let subKind = r.rule ?? 'OTHER'
  let subject = text
  let highlight: string | null = null
  let detail: string | null = null

  const planMatch = text.match(PLAN_NODE_RE)
  if (planMatch) {
    nodeLabel = planMatch[1]?.trim() ?? null
    planDate = planMatch[2] ?? null
    const rest = (planMatch[3] ?? '').trim()
    if (rest.includes('还没有分解')) subKind = 'UNSPLIT'
    else if (rest.includes('还没接收')) subKind = 'UNCONFIRMED'
    else if (rest.includes('延误') || rest.includes('拖期')) subKind = 'DELAYED'
    subject = nodeLabel ?? text
    const focus = splitFocus(rest)
    highlight = focus.highlight ?? (subKind === 'UNSPLIT' ? '尚未分解任务' : subKind === 'UNCONFIRMED' ? '待部门接收' : null)
    detail = [planDate ? `计划 ${planDate}` : null, focus.detail].filter(Boolean).join(' · ') || null
    text = nodeLabel ? `${nodeLabel}：${rest || '请及时处理'}` : text
  } else {
    const relMatch = text.match(RELEASE_UNSIGNED_RE)
    if (relMatch?.[1] && relMatch[2] && relMatch[3]) {
      subKind = 'UNSIGNED'
      releaseKey = relMatch[1].trim()
      releaseDays = relMatch[2].trim()
      releaseRecipient = relMatch[3].trim()
      subject = releaseKey
      highlight = `${releaseRecipient} 未签收`
      detail = releaseDays
    } else {
      const colonIdx = text.search(/[：:]/)
      if (colonIdx > 0) {
        subject = text.slice(0, colonIdx).trim()
        const focus = splitFocus(text.slice(colonIdx + 1))
        highlight = focus.highlight
        detail = focus.detail
      } else {
        const focus = splitFocus(text)
        highlight = focus.highlight
        detail = focus.highlight ? focus.detail : null
      }
    }
  }

  return {
    card,
    reminder: r,
    shortTitle: text,
    subject,
    highlight,
    detail,
    hint,
    nodeLabel,
    planDate,
    releaseKey,
    releaseDays,
    releaseRecipient,
    subKind,
  }
}

/**
 * 通知聚合与去重：
 * 1. 同一条预警升级（黄 → 红）：按 alertId 合并为 1 条，展示最高级别与最新时间；
 * 2. 同一发放单多人未签收（W5）：按工单 + 发放单号合并为 1 条，列出未签收人数与名单；
 * 3. 同工单总计划节点未分解 / 未接收（W9）：聚合为 1 组并展开子节点快捷跳转。
 */
export function buildNotificationGroups(cards: readonly Card[]): NotificationGroup[] {
  const map = new Map<string, ParsedNotification[]>()
  const order: string[] = []

  for (const c of cards) {
    const parsed = parseNotificationCard(c)
    if (!parsed) continue
    const r = parsed.reminder
    let key: string
    if (parsed.subKind === 'UNSPLIT' || parsed.subKind === 'UNCONFIRMED') {
      key = `grp:${c.wo ?? ''}:${r.rule ?? ''}:${parsed.subKind}:${r.cleared ? 1 : 0}:${r.level}`
    } else if (parsed.subKind === 'UNSIGNED' && parsed.releaseKey) {
      key = `rel:${c.wo ?? ''}:${parsed.releaseKey}:${r.cleared ? 1 : 0}`
    } else if (r.alertId) {
      key = `alert:${r.alertId}:${r.cleared ? 1 : 0}`
    } else {
      key = `one:${r.id}`
    }
    const list = map.get(key)
    if (list) list.push(parsed)
    else {
      map.set(key, [parsed])
      order.push(key)
    }
  }

  const groups: NotificationGroup[] = []
  for (const key of order) {
    const items = map.get(key)
    if (!items?.length) continue
    // 组内按级别（红 > 黄 > 提醒）+ 时间倒序，取最具代表性的主条目
    const sorted = [...items].sort((a, b) =>
      LEVEL_RANK[a.reminder.level] - LEVEL_RANK[b.reminder.level] || b.card.createdAt.localeCompare(a.card.createdAt),
    )
    const first = sorted[0]
    if (!first) continue
    const r = first.reminder
    const unreadCount = sorted.filter((i) => i.card.unread).length
    const ruleText = r.rule ? RULE_TEXT[r.rule] : '系统通知'
    let title = first.shortTitle
    let subject = first.subject
    let highlight = first.highlight
    let detail = first.detail

    if (sorted.length > 1 && first.subKind === 'UNSPLIT') {
      title = `${sorted.length} 个总计划节点尚未分解部门任务`
      subject = '总计划节点'
      highlight = `${sorted.length} 个节点未分解`
      detail = first.hint ?? '请在部门计划中分解任务并指定责任人'
    } else if (sorted.length > 1 && first.subKind === 'UNCONFIRMED') {
      title = `${sorted.length} 个总计划节点待部门接收确认`
      subject = '总计划节点'
      highlight = `${sorted.length} 个节点待接收`
      detail = first.hint ?? '请前往部门计划接收确认'
    } else if (sorted.length > 1 && first.subKind === 'UNSIGNED' && first.releaseKey) {
      const recipients = [...new Set(sorted.map((i) => i.releaseRecipient).filter((x): x is string => !!x))]
      title = `${first.releaseKey}：${recipients.length || sorted.length} 人未签收`
      subject = first.releaseKey
      highlight = `${recipients.length || sorted.length} 人未签收`
      detail = [first.releaseDays, recipients.length ? recipients.join('、') : null].filter(Boolean).join(' · ')
    }

    groups.push({
      key,
      title,
      subject,
      highlight,
      detail,
      hint: first.hint,
      wo: first.card.wo,
      rule: r.rule,
      ruleText,
      level: r.level,
      cleared: r.cleared,
      issueNo: r.issueNo,
      createdAt: first.card.createdAt,
      unreadCount,
      primaryLink: r.link,
      items: sorted,
    })
  }

  // 仍生效优先，其次按级别（红 > 黄 > 提醒），再按时间倒序
  return groups.sort((a, b) => {
    if (a.cleared !== b.cleared) return a.cleared ? 1 : -1
    if (LEVEL_RANK[a.level] !== LEVEL_RANK[b.level]) return LEVEL_RANK[a.level] - LEVEL_RANK[b.level]
    return b.createdAt.localeCompare(a.createdAt)
  })
}
