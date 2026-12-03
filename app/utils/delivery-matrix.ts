import type { ClientResponse } from './transport'
import type { StepMode } from '#shared/production'

export type DeliveryData = ClientResponse<'/api/production/progress', 'GET'>
export type DeliveryPart = DeliveryData['parts'][number]
export interface MatrixCell {
  done: number
  planned: number
  due: string | null
  openDue: string | null
  started: boolean
  blocked: boolean
  closed: boolean
  stepId?: string
}
interface MatrixRow {
  key: string
  name: string
  note: string
  cells: Map<string, MatrixCell>
  children: MatrixRow[]
  total?: number | null
  partId?: string
  wo: string
}
const DRAWING_COLUMN = 'drawing'
function percent(cells: Iterable<MatrixCell>) {
  let done = 0,
    planned = 0
  for (const cell of cells) {
    done += cell.done
    planned += cell.planned
  }
  return planned ? (100 * done) / planned : null
}
export function completion(cells: Iterable<MatrixCell>) {
  const p = percent(cells)
  return p == null ? null : Math.round(p)
}
function average(values: number[]) {
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length)
}
function earlier(a: string | null, b: string | null) {
  return a && b ? (a < b ? a : b) : (a ?? b)
}
function rollUp(row: MatrixRow) {
  for (const child of row.children) {
    for (const [key, cell] of child.cells) {
      const prev = row.cells.get(key)
      row.cells.set(
        key,
        prev
          ? {
              done: prev.done + cell.done,
              planned: prev.planned + cell.planned,
              due: earlier(prev.due, cell.due),
              openDue: earlier(prev.openDue, cell.openDue),
              started: prev.started || cell.started,
              blocked: prev.blocked || cell.blocked,
              closed: prev.closed && cell.closed,
            }
          : { ...cell, stepId: undefined },
      )
    }
  }
}
export function deliveryMatrix(data: DeliveryData, mode: StepMode | '', today: string) {
  const columns = new Map<string, { key: string; title: string; seq: number }>()
  const groups = new Map<string, MatrixRow>(),
    sets = new Map<string, MatrixRow>()
  const namedSets = new Set<string>()
  const orders = new Map(data.orders.map((o) => [o.workOrderNumber, o]))
  for (const part of data.parts) {
    if (mode && !part.steps.some((s) => s.mode === mode)) continue
    const wo = part.workOrderNumber
    const productKey = JSON.stringify([wo, part.productName])
    const setKey = JSON.stringify([wo, part.productName, part.setLabel])
    if (part.setLabel) namedSets.add(setKey)
    let group = groups.get(productKey)
    if (!group) {
      group = {
        key: productKey,
        name: part.productName ?? orders.get(wo)?.projectName ?? wo,
        note: wo,
        children: [],
        cells: new Map(),
        wo,
      }
      groups.set(productKey, group)
    }
    let set = sets.get(setKey)
    if (!set) {
      set = { key: setKey, name: part.setLabel ?? '未分套', note: '', children: [], cells: new Map(), wo }
      sets.set(setKey, set)
      group.children.push(set)
    }
    const row: MatrixRow = {
      key: part.id,
      partId: part.id,
      name: part.name,
      note: [part.drawingNo, part.quantity + ' 件'].filter(Boolean).join(' · '),
      children: [],
      cells: new Map(),
      wo,
    }
    set.children.push(row)
    if (part.drawing) {
      const { planned, done, due } = part.drawing
      columns.set(DRAWING_COLUMN, { key: DRAWING_COLUMN, title: '下图', seq: -1 })
      row.cells.set(DRAWING_COLUMN, {
        done: (part.quantity * done) / planned,
        planned: part.quantity,
        due,
        openDue: done < planned ? due : null,
        started: done > 0,
        blocked: false,
        closed: done === planned,
      })
    }
    const repeats = new Map<string, number>()
    for (const step of part.steps) {
      const occurrence = (repeats.get(step.processId) ?? 0) + 1
      repeats.set(step.processId, occurrence)
      if (mode && step.mode !== mode) continue
      const key = JSON.stringify([step.processId, occurrence])
      const due = step.mode === 'EXTERNAL_OUTSOURCE' ? (step.promised ?? step.due) : step.due
      columns.set(key, {
        key,
        title: occurrence > 1 ? step.name + '（' + occurrence + '）' : step.name,
        seq: Math.min(columns.get(key)?.seq ?? step.seq, step.seq),
      })
      row.cells.set(key, {
        done: Math.min(part.quantity, step.done),
        planned: part.quantity,
        due,
        openDue: step.status === 'DONE' ? null : due,
        started: step.status !== 'PENDING',
        blocked: step.status === 'BLOCKED',
        closed: step.status === 'DONE',
        stepId: step.id,
      })
    }
  }
  for (const set of sets.values()) {
    rollUp(set)
    set.note = set.children.length + ' 个工件'
  }
  let late = 0,
    dueToday = 0
  for (const group of groups.values()) {
    rollUp(group)
    for (const c of group.cells.values()) {
      if (c.openDue === today) dueToday++
      else if (c.openDue && c.openDue < today) late++
    }
  }
  const allSets = [...sets.values()]
  const knownSets = allSets.filter((s) => namedSets.has(s.key))
  const setPercents = knownSets.map((s) => percent(s.cells.values())).filter((p) => p !== null)
  const bySet = allSets.length > 0 && knownSets.length === allSets.length && setPercents.length === allSets.length
  for (const group of groups.values()) {
    group.total = bySet
      ? average(group.children.flatMap((s) => percent(s.cells.values()) ?? []))
      : completion(group.cells.values())
  }
  const progress = bySet ? average(setPercents) : completion([...groups.values()].flatMap((g) => [...g.cells.values()]))
  return {
    groups: [...groups.values()],
    columns: [...columns.values()].sort((a, b) => a.seq - b.seq || a.title.localeCompare(b.title, 'zh-CN')),
    progress,
    bySet,
    sets: knownSets.length,
    late,
    dueToday,
  }
}
export type DeliveryRow = ReturnType<typeof deliveryMatrix>['groups'][number]
