import { describe, expect, it } from 'vitest'
import { defaultSettings, effectivePpi, fitImage, LIMITS, mmToPixels, mmToPt, newProject, pinExportFilename, STARTER_PRESETS, type Project } from './model'
import { buildSheetPlan, remainingSeparateSlots, remainingSheetSlots, sheetLabel } from './layout'
import { parseProject, validateProject } from './validation'
import { checkExportSize } from '../render/spec'

function order(): Project {
  const p = newProject()
  p.assets = [{ id: 'a', kind: 'png', path: 'assets/a.png', width: 1200, height: 800 }]
  p.designs = ['a', 'b'].map((id, i) => ({
    id,
    name: id,
    assetId: 'a',
    quantity: i ? 7 : 20,
    fit: 'safe',
    transform: fitImage(p.assets[0], p.settings.circles, 'safe'),
    fill: '#ffffff',
  }))
  return p
}

function planned(p: Project) {
  const r = buildSheetPlan(p)
  if (!r.ok) throw new Error(r.error)
  return r.plan
}

describe('physical geometry and fit', () => {
  it('packs independently sized artwork on one sheet with room for guides and gap', () => {
    const p = order()
    p.designs[0].quantity = 2
    p.designs[1].quantity = 2
    p.designs[1].circles = { inner: 58, outer: 70, safeInset: 2.5 }
    p.settings.output.guides.crosshairs = true
    p.settings.output.sheetLabel = true
    p.settings.paper.margins = { left: 7, right: 11, top: 5, bottom: 0 }
    const saved = parseProject(JSON.parse(JSON.stringify(p)))
    const plan = planned(saved)
    expect(plan.sheets).toHaveLength(1)
    expect(sheetLabel(saved, plan, 0)).toContain('Mixed sizes')
    const { slots } = plan.sheets[0]
    expect(slots.map(s => [s.circles.inner, s.circles.outer])).toEqual([[58, 70], [58, 70], [44, 53], [44, 53]])
    for (const [i, slot] of slots.entries()) {
      const radius = slot.circles.outer / 2 + 1.56
      expect(slot.x - radius).toBeGreaterThanOrEqual(7 - 1e-8)
      expect(slot.x + radius).toBeLessThanOrEqual(plan.width - 11 + 1e-8)
      expect(slot.y - radius).toBeGreaterThanOrEqual(5 - 1e-8)
      expect(slot.y + radius).toBeLessThanOrEqual(plan.height - 6 + 1e-8)
      for (const other of slots.slice(0, i)) {
        expect(Math.hypot(slot.x - other.x, slot.y - other.y)).toBeGreaterThanOrEqual(
          radius + other.circles.outer / 2 + 1.56 + p.settings.layout.gap - 1e-8,
        )
      }
    }
    p.settings.layout.perSheet = 3
    expect(planned(p).sheets.map(sheet => sheet.slots.length)).toEqual([3, 1])
    p.settings.layout.mixing = 'separate'
    expect(planned(p).sheets.map(sheet => [...new Set(sheet.slots.map(slot => slot.designId))])).toEqual([['a'], ['b']])
    p.designs[1].circles.outer = 57
    expect(() => parseProject(p)).toThrow('Artwork')
  })

  it('fits a mixed-size order on one sheet by nesting circles between rows', () => {
    const p = order()
    p.settings.paper.orientation = 'portrait'
    p.settings.paper.width = 100
    p.settings.paper.height = 102
    p.settings.layout.gap = 0.5
    p.settings.output.guides.outer = true
    p.settings.circles = { inner: 16, outer: 21, safeInset: 2 }
    p.designs[0].quantity = 1
    p.designs[1].quantity = 8
    p.designs[1].circles = { inner: 16, outer: 20, safeInset: 2 }
    p.designs.push({ ...p.designs[1], id: 'c' })
    p.settings.layout.arrangement = 'grid'
    expect(planned(p).sheets).toHaveLength(2)

    for (const arrangement of ['auto', 'staggered'] as const) {
      p.settings.layout.arrangement = arrangement
      const plan = planned(p)
      expect(plan.sheets).toHaveLength(1)
      expect(plan.arrangement).toContain('staggered')
      const { slots } = plan.sheets[0]
      expect(slots.filter(slot => slot.designId === 'a')).toHaveLength(1)
      expect(slots.filter(slot => slot.designId === 'b')).toHaveLength(8)
      expect(slots.filter(slot => slot.designId === 'c')).toHaveLength(8)
      for (const [index, slot] of slots.entries()) {
        const radius = slot.circles.outer / 2 + 0.06
        expect(slot.x - radius).toBeGreaterThanOrEqual(-1e-8)
        expect(slot.x + radius).toBeLessThanOrEqual(plan.width + 1e-8)
        expect(slot.y - radius).toBeGreaterThanOrEqual(-1e-8)
        expect(slot.y + radius).toBeLessThanOrEqual(plan.height + 1e-8)
        for (const other of slots.slice(0, index)) {
          expect(Math.hypot(slot.x - other.x, slot.y - other.y)).toBeGreaterThanOrEqual(
            radius + other.circles.outer / 2 + 0.06 + p.settings.layout.gap - 1e-8,
          )
        }
      }
    }
  })

  it('keeps print units exact and image corners inside or filling the selected circle', () => {
    expect(mmToPt(25.4)).toBe(72)
    expect(mmToPixels(25.4, 300)).toBe(300)
    const p = order()
    const a = p.assets[0]
    const t = fitImage(a, p.settings.circles, 'safe')
    expect(Math.hypot(a.width, a.height) * t.mmPerPixel).toBeCloseTo(40, 12)
    expect(Math.min(a.width, a.height) * fitImage(a, p.settings.circles, 'fill').mmPerPixel).toBe(44)
    expect(Math.min(a.width, a.height) * fitImage(a, p.settings.circles, 'bleed').mmPerPixel).toBe(53)
    expect(effectivePpi({ ...t, mmPerPixel: 25.4 / 200 })).toBe(200)
  })

  it('finds 18 default circles and never changes diameters to fit', () => {
    const p = order()
    const before = structuredClone(p.settings.circles)
    expect(planned(p).capacity).toBe(18)
    expect(p.settings.circles).toEqual(before)
  })

  it.each(['inner', 'safe'] as const)('keeps printed %s guides inside the paper without reserving space for contained guides', guide => {
    const p = order()
    p.settings.circles = { inner: 52.5, outer: 52.5, safeInset: 0 }
    p.settings.paper.orientation = 'portrait'
    p.settings.layout = { ...p.settings.layout, arrangement: 'grid', gap: 0 }
    expect(planned(p).capacity).toBe(20)
    p.settings.output.guides[guide] = true
    const plan = planned(p)
    const radius = 52.5 / 2 + 0.06
    expect(plan.capacity).toBe(15)
    for (const center of plan.centers) {
      expect(center.x - radius).toBeGreaterThanOrEqual(-1e-7)
      expect(center.x + radius).toBeLessThanOrEqual(plan.width + 1e-7)
      expect(center.y - radius).toBeGreaterThanOrEqual(-1e-7)
      expect(center.y + radius).toBeLessThanOrEqual(plan.height + 1e-7)
    }
    p.settings.circles.inner = 50
    expect(planned(p).capacity).toBe(20)
  })

  it('reserves crosshair and bottom sheet label margins safely inside paper bounds', () => {
    const p = order()
    p.settings.output.guides.crosshairs = true
    p.settings.output.sheetLabel = true
    const plan = planned(p)
    const radiusWithCrosshair = p.settings.circles.outer / 2 + 1.56
    for (const center of plan.centers) {
      expect(center.x - radiusWithCrosshair).toBeGreaterThanOrEqual(-1e-7)
      expect(center.x + radiusWithCrosshair).toBeLessThanOrEqual(plan.width + 1e-7)
      expect(center.y - radiusWithCrosshair).toBeGreaterThanOrEqual(-1e-7)
      expect(center.y + radiusWithCrosshair).toBeLessThanOrEqual(plan.height - 6 + 1e-7)
    }
  })

  it('keeps circles within asymmetric margins and apart across arrangements and orientations', () => {
    for (const arrangement of ['grid', 'staggered', 'auto'] as const) {
      for (const orientation of ['portrait', 'landscape', 'auto'] as const) {
        for (const outer of [25, 32, 53, 67]) {
          const p = order()
          p.settings.circles = { inner: outer - 4, outer, safeInset: 1 }
          p.settings.paper.orientation = orientation
          p.settings.paper.margins = { top: 3, right: 11, bottom: 7, left: 5 }
          p.settings.layout = { ...p.settings.layout, arrangement, gap: 2 }
          p.settings.output.guides.outer = true
          const plan = planned(p)
          const radius = outer / 2 + 0.06
          for (const center of plan.centers) {
            expect(center.x - radius).toBeGreaterThanOrEqual(5 - 1e-7)
            expect(center.x + radius).toBeLessThanOrEqual(plan.width - 11 + 1e-7)
            expect(center.y - radius).toBeGreaterThanOrEqual(3 - 1e-7)
            expect(center.y + radius).toBeLessThanOrEqual(plan.height - 7 + 1e-7)
          }
          for (let a = 0; a < plan.centers.length; a++) {
            for (let b = a + 1; b < plan.centers.length; b++) {
              expect(Math.hypot(plan.centers[a].x - plan.centers[b].x, plan.centers[a].y - plan.centers[b].y)).toBeGreaterThanOrEqual(outer + 2 - 1e-7)
            }
          }
          expect(planned(p)).toEqual(plan)
        }
      }
    }
  })

  it('honors totals, mixing modes, remaining-slot calculations, and caps without filling unused slots', () => {
    const p = order()
    const plan = planned(p)
    expect(plan.sheets.map(s => s.slots.length)).toEqual([18, 9])
    expect(remainingSheetSlots(plan, 27)).toBe(9)
    expect(remainingSheetSlots(plan, 18)).toBe(0)
    expect(remainingSheetSlots(plan, 0)).toBe(18)

    p.settings.layout.mixing = 'separate'
    expect(planned(p).sheets.map(s => s.slots.length)).toEqual([18, 2, 7])
    p.settings.layout.mixing = 'mixed'
    p.settings.layout.perSheet = 10
    const capped = planned(p)
    expect(capped.sheets.map(s => s.slots.length)).toEqual([10, 10, 7])
    const ids = capped.sheets.flatMap(s => s.slots.map(s => s.designId))
    expect(ids.filter(id => id === 'a')).toHaveLength(20)
    expect(ids.filter(id => id === 'b')).toHaveLength(7)
    p.designs.forEach(d => { d.quantity = 0 })
    expect(planned(p).sheets).toEqual([])
  })

  it('counts empty slots per active design on separate sheets, except when capacity varies', () => {
    const p = order()
    p.settings.layout.mixing = 'separate'
    p.designs.push({ ...p.designs[1], id: 'c' })
    p.designs.forEach(d => { d.quantity = 3 })
    expect(planned(p).sheets.map(s => s.slots.length)).toEqual([3, 3, 3])
    expect(remainingSeparateSlots(planned(p), p.designs)).toBe(45)

    p.designs[0].quantity = 18
    p.designs[1].quantity = 0
    expect(remainingSeparateSlots(planned(p), p.designs)).toBe(15)
    p.settings.layout.perSheet = 10
    expect(remainingSeparateSlots(planned(p), p.designs)).toBe(2 + 7)
    p.designs.forEach(d => { d.quantity = 0 })
    expect(remainingSeparateSlots(planned(p), p.designs)).toBe(0)

    p.designs.forEach(d => { d.quantity = 3 })
    p.designs[1].circles = { inner: 58, outer: 70, safeInset: 2.5 }
    const variable = planned(p)
    expect(variable.variableCapacity).toBe(true)
    expect(remainingSeparateSlots(variable, p.designs)).toBe(0)
  })

  it('offers a fill only when completing every sheet stays within the copy limit', () => {
    const plan = { ...planned(order()), perSheet: 18 }
    // 100,000 = 18 × 5555 + 10, so the last full sheet that fits ends at 99,990.
    expect(remainingSheetSlots(plan, 99_989)).toBe(1)
    expect(remainingSheetSlots(plan, 99_990)).toBe(0)
    expect(remainingSheetSlots(plan, 99_991)).toBe(0)
    expect(remainingSheetSlots(plan, LIMITS.copies)).toBe(0)
    expect(remainingSheetSlots({ ...plan, perSheet: 10 }, 99_995)).toBe(5)

    const slots = (perSheet: number, ...quantities: number[]) =>
      remainingSeparateSlots({ ...plan, perSheet }, quantities.map(quantity => ({ quantity })))
    expect(slots(10, 99_985, 5)).toBe(10)
    // Each design fits alone, but together they do not.
    expect(slots(10, 99_985, 5, 1)).toBe(0)
    // One design cannot be completed, so the other's empty slots are not offered either.
    expect(slots(18, 99_991, 3)).toBe(0)

    for (const perSheet of [0, -1, 1.5, NaN, Infinity]) {
      expect(remainingSheetSlots({ ...plan, perSheet }, 3)).toBe(0)
      expect(slots(perSheet, 3)).toBe(0)
    }
    for (const quantity of [-1, 1.5, NaN, Infinity]) {
      expect(remainingSheetSlots(plan, quantity)).toBe(0)
      expect(slots(18, 3, quantity)).toBe(0)
    }
  })

  it('returns errors for zero capacity, tiny-circle overload and excessive page counts', () => {
    const p = order()
    p.settings.circles.outer = 500
    expect(buildSheetPlan(p).ok).toBe(false)
    p.settings.circles = { inner: 0.1, outer: 0.1, safeInset: 0 }
    expect(buildSheetPlan(p).ok).toBe(false)
    p.settings = defaultSettings()
    p.settings.layout.perSheet = 1
    p.designs[0].quantity = 2000
    expect(buildSheetPlan(p).ok).toBe(false)
  })

  it('validates starter presets and produces clean deterministic pin filenames', () => {
    for (const preset of STARTER_PRESETS) {
      const p = newProject()
      p.settings = preset.settings
      expect(validateProject(p)).toEqual([])
    }
    expect(pinExportFilename(0, 'Garden Club (Spring) #1!')).toBe('pin-0001-garden-club-spring-1.png')
    expect(pinExportFilename(11, '   ')).toBe('pin-0012-design.png')
  })
})

describe('untrusted project validation', () => {
  it.each([null, {}, { version: 9 }, { version: 1, settings: null }])('rejects malformed manifests without crashing (%j)', value => {
    expect(validateProject(value).length).toBeGreaterThan(0)
    expect(() => parseProject(value)).toThrow()
  })

  it('accepts webp assets, bleed fit, flip transforms, and pins export format', () => {
    const p = order()
    p.assets[0] = { id: 'a', kind: 'webp', path: 'assets/a.webp', width: 1200, height: 800 }
    p.designs[0].fit = 'bleed'
    p.designs[0].transform.flipX = true
    p.designs[0].transform.flipY = false
    p.settings.output.format = 'pins'
    p.settings.output.guides.crosshairs = true
    p.settings.output.sheetLabel = true
    expect(validateProject(p)).toEqual([])
    expect(() => checkExportSize({ project: p, plan: planned(p) })).not.toThrow()
  })

  it('rejects path traversal, duplicate IDs, non-finite transforms and unsafe quantities', () => {
    for (const mutate of [
      (p: Project) => { p.assets[0].path = '../secret.png' },
      (p: Project) => { p.designs[1].id = p.designs[0].id },
      (p: Project) => { p.designs[0].transform.x = NaN },
      (p: Project) => { p.designs[0].quantity = 1.5 },
      (p: Project) => { p.settings.circles.safeInset = 22 },
      (p: Project) => { p.settings.circles.inner = 54 },
      (p: Project) => { (p.designs[0].transform as any).flipX = 'yes' },
    ]) {
      const p = order()
      mutate(p)
      expect(() => parseProject(p)).toThrow()
    }
  })

  it('budgets PDF artwork without counting a full-page raster and still bounds raster exports', () => {
    const p = order()
    p.designs = p.designs.slice(0, 1)
    p.settings.output.dpi = 1200
    expect(() => checkExportSize({ project: p, plan: planned(p) })).not.toThrow()
    for (const format of ['png', 'jpg'] as const) {
      p.settings.output.format = format
      expect(() => checkExportSize({ project: p, plan: planned(p) })).toThrow(/raster budget/)
    }
    p.settings.output.format = 'pdf'
    p.settings.output.dpi = 2400
    p.designs = Array.from({ length: 3 }, (_, i) => ({ ...p.designs[0], id: `design-${i}` }))
    expect(() => checkExportSize({ project: p, plan: planned(p) })).toThrow(/tile budget/)
    p.designs = p.designs.slice(0, 1)
    p.settings.circles.outer = 100
    expect(() => checkExportSize({ project: p, plan: planned(p) })).toThrow(/raster budget/)
  })

  it('rejects fractional density and output smaller than a pixel', () => {
    const p = order()
    p.settings.output.dpi = 150.5
    expect(() => parseProject(p)).toThrow(/whole-number DPI/)
    p.settings.output.dpi = 1
    p.settings.circles = { inner: 0.1, outer: 0.1, safeInset: 0 }
    p.settings.paper.width = p.settings.paper.height = 1
    expect(() => checkExportSize({ project: p, plan: planned(p) })).toThrow(/DPI is too low/)
  })
})
