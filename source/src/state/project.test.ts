import { describe, expect, it } from 'vitest'
import { createHistory, historyReducer } from './project'
import { buildSheetPlan, remainingSeparateSlots } from '../core/layout'
import { validateProject } from '../core/validation'
import type { Imported } from '../bridge'

function sampleImport(id: string, name: string, suggestedFill = '#112233'): Imported {
  return {
    asset: { id, kind: 'png', path: `assets/${id}.png`, width: 1000, height: 800 },
    name,
    source: `data:image/png;base64,${id}`,
    suggestedFill,
  }
}

describe('project history and batch actions', () => {
  it('edits one artwork size and uses it for fitting, undo and reset', () => {
    let state = createHistory()
    state = historyReducer(state, { type: 'import', images: [sampleImport('a1', 'Pin A'), sampleImport('a2', 'Pin B')] })
    state = historyReducer(state, { type: 'applyFitAll', mode: 'bleed' })
    const [first, second] = state.present.designs
    state = historyReducer(state, { type: 'designCircles', id: second.id, circles: { inner: 58, outer: 70, safeInset: 2.5 } })
    expect(state.present.designs[0]).toBe(first)
    expect(state.present.designs[1].transform.mmPerPixel).toBeCloseTo(70 / 800)
    state = historyReducer(state, { type: 'undo' })
    expect(state.present.designs[1]).toBe(second)
    state = historyReducer(state, { type: 'redo' })
    state = historyReducer(state, { type: 'applyFitAll', mode: 'fill' })
    expect(state.present.designs.map(d => d.transform.mmPerPixel)).toEqual([44 / 800, 58 / 800])
    state = historyReducer(state, { type: 'designCircles', id: second.id, circles: undefined })
    expect(state.present.designs[1].circles).toBeUndefined()
    expect(state.present.designs[1].transform.mmPerPixel).toBeCloseTo(44 / 800)
  })

  it('tracks undo/redo accurately without colliding revisions on divergent edits', () => {
    let state = createHistory()
    const savedRev = state.present.revision
    state = historyReducer(state, { type: 'name', name: 'Batch A', timestamp: 100 })
    state = historyReducer(state, { type: 'name', name: 'Batch B', timestamp: 1000 })
    expect(state.present.name).toBe('Batch B')
    expect(state.present.revision).not.toBe(savedRev)

    state = historyReducer(state, { type: 'undo' })
    expect(state.present.name).toBe('Batch A')
    const branchRev = state.present.revision

    state = historyReducer(state, { type: 'undo' })
    expect(state.present.revision).toBe(savedRev)

    state = historyReducer(state, { type: 'redo' })
    expect(state.present.revision).toBe(branchRev)

    // Branching forward after undo produces a strictly fresh revision.
    state = historyReducer(state, { type: 'name', name: 'Branch C', timestamp: 2000 })
    expect(state.future).toEqual([])
    expect(state.present.revision).toBeGreaterThan(branchRev)
  })

  it('coalesces continuous keyed edits and caps history at 50 entries', () => {
    let state = createHistory()
    state = historyReducer(state, { type: 'name', name: 'A', coalesceKey: 'name', timestamp: 100 })
    state = historyReducer(state, { type: 'name', name: 'AB', coalesceKey: 'name', timestamp: 250 })
    state = historyReducer(state, { type: 'name', name: 'ABC', coalesceKey: 'name', timestamp: 400 })
    expect(state.past).toHaveLength(1)
    expect(state.present.name).toBe('ABC')

    for (let i = 0; i < 65; i++) {
      state = historyReducer(state, { type: 'name', name: `Job ${i}` })
    }
    expect(state.past).toHaveLength(50)
  })

  it('supports duplicate, batch fit, batch fill, setQuantityAll, fillRemaining, and removeZeroCopies', () => {
    let state = createHistory()
    state = historyReducer(state, {
      type: 'import',
      images: [sampleImport('a1', 'Pin A', '#aa0000'), sampleImport('a2', 'Pin B', '#00aa00')],
    })
    expect(state.present.designs).toHaveLength(2)

    const firstId = state.present.designs[0].id
    state = historyReducer(state, { type: 'duplicate', id: firstId, newId: 'dup-1' })
    expect(state.present.designs).toHaveLength(3)
    expect(state.present.designs[1].name).toBe('Pin A (copy)')

    state = historyReducer(state, { type: 'applyFitAll', mode: 'bleed' })
    expect(state.present.designs.every(d => d.fit === 'bleed')).toBe(true)
    expect(state.present.designs[0].transform.mmPerPixel).toBeCloseTo(53 / 800, 12)

    state = historyReducer(state, { type: 'applyFillAll', fill: '#123456' })
    expect(state.present.designs.every(d => d.fill === '#123456')).toBe(true)

    state = historyReducer(state, { type: 'applySuggestedFills', fills: { a1: '#aa0000', a2: '#00aa00' } })
    expect(state.present.designs.map(d => d.fill)).toEqual(['#aa0000', '#aa0000', '#00aa00'])

    state = historyReducer(state, { type: 'setQuantityAll', quantity: 4 })
    expect(state.present.designs.map(d => d.quantity)).toEqual([4, 4, 4])

    state = historyReducer(state, { type: 'fillRemaining', remaining: 6 })
    expect(state.present.designs.map(d => d.quantity)).toEqual([6, 6, 6])

    state = historyReducer(state, { type: 'design', id: 'dup-1', patch: { quantity: 0 } })
    state = historyReducer(state, { type: 'removeZeroCopies' })
    expect(state.present.designs.map(d => d.name)).toEqual(['Pin A', 'Pin B'])
    expect(state.present.assets).toHaveLength(2)
  })

  it('fills each separate design sheet in one undoable step without adding sheets', () => {
    let state = createHistory()
    state = historyReducer(state, { type: 'import', images: ['a1', 'a2', 'a3'].map(id => sampleImport(id, id)) })
    state = historyReducer(state, { type: 'setQuantityAll', quantity: 3 })
    const { settings } = state.present
    state = historyReducer(state, { type: 'settings', settings: { ...settings, layout: { ...settings.layout, mixing: 'separate' } } })
    const plan = () => {
      const result = buildSheetPlan(state.present)
      if (!result.ok) throw new Error(result.error)
      return result.plan
    }
    const quantities = () => state.present.designs.map(d => d.quantity)
    const before = state
    expect(plan().perSheet).toBe(18)
    expect(remainingSeparateSlots(plan(), state.present.designs)).toBe(45)

    state = historyReducer(state, { type: 'fillSeparateSheets', perSheet: plan().perSheet })
    expect(quantities()).toEqual([18, 18, 18])
    expect(plan().sheets.map(sheet => sheet.slots.length)).toEqual([18, 18, 18])
    expect(remainingSeparateSlots(plan(), state.present.designs)).toBe(0)
    expect(state.past).toHaveLength(before.past.length + 1)
    expect(historyReducer(state, { type: 'fillSeparateSheets', perSheet: 18 })).toBe(state)

    state = historyReducer(state, { type: 'undo' })
    expect(state.present).toBe(before.present)

    const [full, zero, partial] = state.present.designs
    state = historyReducer(state, { type: 'design', id: full.id, patch: { quantity: 20 } })
    state = historyReducer(state, { type: 'design', id: zero.id, patch: { quantity: 0 } })
    state = historyReducer(state, { type: 'design', id: partial.id, patch: { quantity: 7 } })
    state = historyReducer(state, { type: 'fillSeparateSheets', perSheet: 10 })
    expect(quantities()).toEqual([20, 0, 10])

    state = historyReducer(state, { type: 'setQuantityAll', quantity: 0 })
    expect(historyReducer(state, { type: 'fillSeparateSheets', perSheet: 18 })).toBe(state)
    state = historyReducer(state, { type: 'fillRemaining', remaining: 4, designId: partial.id })
    expect(quantities()).toEqual([0, 0, 4])
  })

  it('fills completely or not at all at the copy limit and rejects invalid counts', () => {
    const withQuantities = (...values: number[]) => {
      let state = historyReducer(createHistory(), { type: 'import', images: values.map((_, i) => sampleImport(`a${i}`, `Pin ${i}`)) })
      values.forEach((quantity, i) => {
        state = historyReducer(state, { type: 'design', id: state.present.designs[i].id, patch: { quantity } })
      })
      return state
    }
    const quantities = (state: ReturnType<typeof createHistory>) => state.present.designs.map(d => d.quantity)

    // Reaching the limit exactly is allowed, valid and undone in one step.
    const separate = withQuantities(99_985, 5)
    const separateFilled = historyReducer(separate, { type: 'fillSeparateSheets', perSheet: 10 })
    expect(quantities(separateFilled)).toEqual([99_990, 10])
    expect(validateProject(separateFilled.present)).toEqual([])
    expect(historyReducer(separateFilled, { type: 'undo' }).present).toBe(separate.present)

    const mixed = withQuantities(99_990, 4)
    const [first, second] = mixed.present.designs
    const mixedFilled = historyReducer(mixed, { type: 'fillRemaining', remaining: 6 })
    expect(quantities(mixedFilled)).toEqual([99_993, 7])
    expect(validateProject(mixedFilled.present)).toEqual([])
    expect(historyReducer(mixedFilled, { type: 'undo' }).present).toBe(mixed.present)
    expect(quantities(historyReducer(mixed, { type: 'fillRemaining', remaining: 6, designId: second.id }))).toEqual([99_990, 10])

    // One copy too many leaves the project and history untouched, with no partial fill.
    expect(historyReducer(mixed, { type: 'fillRemaining', remaining: 7 })).toBe(mixed)
    for (const { id } of [first, second]) {
      expect(historyReducer(mixed, { type: 'fillRemaining', remaining: 7, designId: id })).toBe(mixed)
    }
    const aggregate = withQuantities(99_985, 5, 1)
    expect(historyReducer(aggregate, { type: 'fillSeparateSheets', perSheet: 10 })).toBe(aggregate)
    const single = withQuantities(99_991, 3)
    expect(historyReducer(single, { type: 'fillSeparateSheets', perSheet: 18 })).toBe(single)

    const small = withQuantities(3, 3)
    for (const value of [0, -1, 1.5, NaN, Infinity]) {
      expect(historyReducer(small, { type: 'fillSeparateSheets', perSheet: value })).toBe(small)
      expect(historyReducer(small, { type: 'fillRemaining', remaining: value })).toBe(small)
      expect(historyReducer(small, { type: 'fillRemaining', remaining: value, designId: small.present.designs[0].id })).toBe(small)
    }
  })
})
