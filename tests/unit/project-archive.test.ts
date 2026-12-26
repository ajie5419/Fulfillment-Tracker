import { describe, expect, it } from 'vitest'
import { buildArchiveChecklist, isSourceDelayedNode, propagatedDelayFromPred, summarizeFulfillment, type ArchiveNodeInput } from '../../shared/project-archive'

describe('summarizeFulfillment', () => {
  it('computes delivery-based variance, source delay rate and blames only source-delayed departments', () => {
    const res = summarizeFulfillment({
      publishedDay: '2026-10-01',
      effectiveDay: '2026-09-25',
      dueDay: '2026-11-10',
      expectedDay: '2026-11-15',
      today: '2026-11-12',
      quantity: 2,
      units: [
        { departed: '2026-11-08', accepted: '2026-11-25' },
        { departed: '2026-11-11', accepted: '2026-12-01' },
      ],
      nodes: [
        { id: 'sum', name: '车架汇总', dept: 'PRODUCTION', summary: true, baseline: '2026-10-20', planned: '2026-10-20', expected: '2026-10-25', actual: '2026-10-25', delayDays: 5, source: false },
        { id: 'n1', name: '结构图纸', dept: 'TECH', summary: false, baseline: '2026-10-10', planned: '2026-10-10', expected: '2026-10-10', actual: '2026-10-10', delayDays: 0, source: false, preds: [] },
        { id: 'n2', name: '关键外购件', dept: 'PURCHASE', summary: false, baseline: '2026-10-20', planned: '2026-10-20', expected: '2026-10-25', actual: '2026-10-25', delayDays: 5, source: true, preds: ['n1'] },
        // Downstream node carried over 5 days from n2 without adding its own delay -> NOT source delay.
        { id: 'n3', name: '总装', dept: 'PRODUCTION', summary: false, baseline: '2026-11-05', planned: '2026-11-05', expected: '2026-11-10', actual: '2026-11-10', delayDays: 5, source: false, preds: ['n2'] },
        { id: 'n4', name: '调试', dept: 'PRODUCTION', summary: false, baseline: '2026-11-08', planned: '2026-11-08', expected: '2026-11-08', actual: '2026-11-07', delayDays: 0, source: false, preds: ['n3'] },
      ],
    })

    expect(res.startedAt).toBe('2026-10-01')
    expect(res.startSource).toBe('PLAN_PUBLISHED')
    expect(res.shippedAt).toBe('2026-11-11')
    expect(res.completedAt).toBe('2026-12-01')
    expect(res.durationDays).toBe(41)
    expect(res.acceptanceLagDays).toBe(20)
    // Delivery variance is based on full departure (2026-11-11 vs due 2026-11-10 = +1d), not acceptance (+21d).
    expect(res.deliveryVarianceDays).toBe(1)
    expect(res.totalLeafNodes).toBe(4)
    expect(res.completedLeafNodes).toBe(4)
    expect(res.delayedLeafNodes).toBe(2)
    expect(res.sourceDelayedNodes).toBe(1)
    expect(res.onTimeLeafNodes).toBe(2)
    expect(res.sourceDelayRate).toBe(25)
    expect(res.delayRate).toBe(50)
    // Only PURCHASE caused source delay; PRODUCTION carried over n2's delay and is not unfairly blamed.
    expect(res.delayedDepts).toEqual([
      {
        dept: 'PURCHASE',
        label: '采购部',
        totalNodes: 1,
        delayedNodes: 1,
        sourceNodes: 1,
        carriedNodes: 0,
        maxDelayDays: 5,
        maxSourceDelayDays: 5,
        delayRate: 100,
        sourceDelayRate: 100,
      },
    ])
  })

  it('falls back to contract effective date when no plan is published', () => {
    const res = summarizeFulfillment({
      publishedDay: null,
      effectiveDay: '2026-10-05',
      dueDay: '2026-11-20',
      expectedDay: null,
      today: '2026-10-15',
      quantity: 1,
      units: [],
      nodes: [],
    })

    expect(res.startedAt).toBe('2026-10-05')
    expect(res.startSource).toBe('CONTRACT_EFFECTIVE')
    expect(res.delayRate).toBeNull()
    expect(res.delayedDepts).toEqual([])
    expect(res.shippedAt).toBeNull()
    expect(res.completedAt).toBeNull()
  })

  it('evaluates 6-item archive completeness checklist accurately', () => {
    const partial = buildArchiveChecklist({
      quantity: 2,
      serialCount: 2,
      inspectedCount: 1,
      shippedCount: 2,
      acceptedCount: 1,
      receiptCount: 1,
      openIssues: 1,
      openCoords: 0,
      releaseCount: 3,
    })
    expect(partial.totalCount).toBe(6)
    expect(partial.readyCount).toBe(3)
    expect(partial.items.find((i) => i.key === 'SERIALS')?.done).toBe(true)
    expect(partial.items.find((i) => i.key === 'INSPECTIONS')?.done).toBe(false)
    expect(partial.items.find((i) => i.key === 'ISSUES_CLOSED')?.done).toBe(false)
    expect(partial.items.find((i) => i.key === 'DOCUMENTS')?.done).toBe(true)

    const complete = buildArchiveChecklist({
      quantity: 2,
      serialCount: 2,
      inspectedCount: 2,
      shippedCount: 2,
      acceptedCount: 2,
      receiptCount: 2,
      openIssues: 0,
      openCoords: 0,
      releaseCount: 1,
    })
    expect(complete.readyCount).toBe(6)
  })

  it('accounts for dependency slack before excusing a completed successor delay', () => {
    // Predecessor due Jan 1, finished Jan 6 (+5d), but successor planned Jan 10-12 finishes Jan 15 (+3d).
    // Predecessor finishes before successor planned start (Jan 10), so 0 days propagated -> successor IS source delay.
    const pred: ArchiveNodeInput = {
      id: 'p1', name: '前置', dept: 'PURCHASE', summary: false,
      start: '2025-12-28', baseline: '2026-01-01', planned: '2026-01-01',
      expected: '2026-01-06', actual: '2026-01-06', delayDays: 5, source: false, preds: [],
    }
    const independentLate: ArchiveNodeInput = {
      id: 's1', name: '下游独立延误', dept: 'PRODUCTION', summary: false,
      start: '2026-01-10', baseline: '2026-01-12', planned: '2026-01-12',
      expected: '2026-01-15', actual: '2026-01-15', delayDays: 3, source: false, preds: ['p1'],
    }
    expect(propagatedDelayFromPred(pred, independentLate)).toBe(0)
    expect(isSourceDelayedNode(independentLate, new Map([[pred.id, pred], [independentLate.id, independentLate]]))).toBe(true)

    // Predecessor finishes Jan 11 (+10d), eating through 8d of slack and pushing successor Jan 10-12 by 2d to Jan 14.
    const heavyPred: ArchiveNodeInput = { ...pred, actual: '2026-01-11', expected: '2026-01-11', delayDays: 10 }
    const carriedOnly: ArchiveNodeInput = { ...independentLate, id: 's2', actual: '2026-01-14', expected: '2026-01-14', delayDays: 2 }
    const addedOwnDelay: ArchiveNodeInput = { ...independentLate, id: 's3', actual: '2026-01-15', expected: '2026-01-15', delayDays: 3 }
    const map = new Map([[heavyPred.id, heavyPred], [carriedOnly.id, carriedOnly], [addedOwnDelay.id, addedOwnDelay]])
    expect(propagatedDelayFromPred(heavyPred, carriedOnly)).toBe(2)
    expect(isSourceDelayedNode(carriedOnly, map)).toBe(false)
    expect(isSourceDelayedNode(addedOwnDelay, map)).toBe(true)
  })
})
