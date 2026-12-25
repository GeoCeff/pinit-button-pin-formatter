import { designCircles, LIMITS, type CircleSettings, type Design, type Project } from './model'
import { validateProject } from './validation'

export interface Point { x: number; y: number }
export interface Slot extends Point { designId: string; circles: CircleSettings }
export interface Sheet { slots: Slot[] }
export interface SheetPlan { width: number; height: number; capacity: number; perSheet: number; arrangement: string; centers: Point[]; sheets: Sheet[]; variableCapacity?: boolean }
export type PlanResult = { ok: true; plan: SheetPlan } | { ok: false; error: string }
const EPS = 1e-8

function centers(w: number, h: number, d: number, gap: number, stagger: boolean, parity: number): Point[] {
  const pitch = d + gap
  const rowPitch = stagger ? Math.sqrt(3) * pitch / 2 : pitch
  const rows = Math.max(0, Math.floor((h - d + EPS) / rowPitch) + 1)
  const cols = Math.max(0, Math.floor((w + gap + EPS) / pitch))
  if (rows * cols > LIMITS.slots) throw new Error('This geometry exceeds 10,000 circles per sheet. Increase the diameter or use smaller paper.')
  const out: Point[] = []
  for (let row = 0; row < rows; row++) {
    const shift = stagger && (row + parity) % 2 ? pitch / 2 : 0
    for (let col = 0; col < cols; col++) {
      const x = d / 2 + shift + col * pitch
      if (x + d / 2 <= w + EPS) out.push({ x, y: d / 2 + row * rowPitch })
    }
  }
  return out
}

const isCopyCount = (n: number) => Number.isSafeInteger(n) && n >= 0
const canFill = (plan: SheetPlan) => !plan.variableCapacity && Number.isSafeInteger(plan.perSheet) && plan.perSheet > 0

/** Empty slots on the last sheet, or 0 when filling them all would exceed the project copy limit. */
export function remainingSheetSlots(plan: SheetPlan, totalCopies: number): number {
  if (!canFill(plan) || !isCopyCount(totalCopies)) return 0
  const slots = totalCopies === 0 ? plan.perSheet : (plan.perSheet - (totalCopies % plan.perSheet)) % plan.perSheet
  return totalCopies + slots <= LIMITS.copies ? slots : 0
}

/**
 * Empty slots on each active design's own last sheet. Designs with zero copies have no sheet to fill.
 * Returns 0 when filling every sheet would exceed the project copy limit, so a partial fill is never offered.
 */
export function remainingSeparateSlots(plan: SheetPlan, designs: Pick<Design, 'quantity'>[]): number {
  if (!canFill(plan) || !designs.every(d => isCopyCount(d.quantity))) return 0
  const total = designs.reduce((sum, d) => sum + d.quantity, 0)
  const filled = designs.reduce((sum, d) => sum + Math.ceil(d.quantity / plan.perSheet) * plan.perSheet, 0)
  return filled <= LIMITS.copies ? filled - total : 0
}

type Entry = { design: Design; diameter: number }
type Row = { start: number; height: number; used: number }

function packMixed(project: Project, entries: Entry[], across: number, down: number, columns: boolean): Sheet[] | undefined {
  const { paper, layout } = project.settings
  const limit = layout.perSheet ?? LIMITS.slots
  const pages: { sheet: Sheet; rows: Row[]; bottom: number }[] = []
  for (const { design, diameter } of entries) {
    const circles = designCircles(project.settings, design)
    // Smaller artwork can use the space left on earlier sheets.
    let pageIndex = 0
    for (let i = 0; i < design.quantity; i++) {
      let row: Row | undefined
      while (pageIndex < pages.length) {
        const page = pages[pageIndex]
        if (page.sheet.slots.length < limit) {
          row = page.rows.find(r => r.used + diameter <= across + EPS)
          if (row || page.bottom + diameter <= down + EPS) break
        }
        pageIndex++
      }
      if (pageIndex === pages.length) {
        if (pages.length >= LIMITS.pages) return
        pages.push({ sheet: { slots: [] }, rows: [], bottom: 0 })
      }
      const page = pages[pageIndex]
      if (!row) {
        row = { start: page.bottom, height: diameter, used: 0 }
        page.rows.push(row)
        page.bottom += diameter + layout.gap
      }
      const u = row.used + diameter / 2
      const v = row.start + row.height / 2
      page.sheet.slots.push({ designId: design.id, circles,
        x: paper.margins.left + (columns ? v : u), y: paper.margins.top + (columns ? u : v) })
      row.used += diameter + layout.gap
    }
  }
  return pages.map(page => page.sheet)
}

type Footprint = { u: number; v: number; radius: number }

function packStaggeredMixed(project: Project, entries: Entry[], across: number, down: number, columns: boolean, parity: number): Sheet[] | undefined {
  const { paper, layout } = project.settings
  const limit = layout.perSheet ?? LIMITS.slots
  const binWidth = entries[0].diameter + layout.gap
  const pages: { sheet: Sheet; bins: Map<number, Footprint[]> }[] = []
  const remaining = entries.map(({ design }) => design.quantity)

  while (remaining.some(count => count > 0)) {
    if (pages.length >= LIMITS.pages) return
    const page = { sheet: { slots: [] as Slot[] }, bins: new Map<number, Footprint[]>() }
    pages.push(page)

    let row = parity
    let previousDiameter = 0
    let nextColumn = 0
    let emptyRows = 0
    let placedInRow = false
    for (const [index, { design, diameter }] of entries.entries()) {
      if (remaining[index] === 0) continue
      if (page.sheet.slots.length === limit) break
      const circles = designCircles(project.settings, design)
      const radius = diameter / 2
      const pitch = diameter + layout.gap
      if (diameter !== previousDiameter) {
        row = parity
        nextColumn = 0
        emptyRows = 0
        placedInRow = false
        previousDiameter = diameter
      }

      // Alternate the horizontal offset so a circle can nest between its neighbors.
      // Start each size at the top and lower it onto the existing circle contours.
      while (emptyRows < 2 && remaining[index] > 0 && page.sheet.slots.length < limit) {
        const shift = row % 2 ? pitch / 2 : 0
        const u = radius + shift + nextColumn * pitch
        if (u + radius > across + EPS) {
          emptyRows = placedInRow ? 0 : emptyRows + 1
          placedInRow = false
          nextColumn = 0
          row++
          continue
        }
        nextColumn++
        let v = radius
        const bin = Math.floor(u / binWidth)
        // The largest possible center clearance is one bin width.
        for (let neighbor = bin - 1; neighbor <= bin + 1; neighbor++) {
          for (const other of page.bins.get(neighbor) ?? []) {
            const clearance = radius + other.radius + layout.gap
            const du = Math.abs(u - other.u)
            if (du < clearance - EPS) {
              v = Math.max(v, other.v + Math.sqrt(clearance ** 2 - du ** 2))
            }
          }
        }
        if (v + radius > down + EPS) continue
        const footprint = { u, v, radius }
        const bucket = page.bins.get(bin)
        if (bucket) bucket.push(footprint)
        else page.bins.set(bin, [footprint])
        page.sheet.slots.push({ designId: design.id, circles,
          x: paper.margins.left + (columns ? v : u), y: paper.margins.top + (columns ? u : v) })
        remaining[index]--
        placedInRow = true
      }
    }
  }
  return pages.map(page => page.sheet)
}

export function sheetLabel(project: Project, plan: SheetPlan, index: number): string {
  const sizes = new Set(plan.sheets[index].slots.map(({ circles }) => `${circles.inner}/${circles.outer}`))
  const size = sizes.size === 1 ? `${[...sizes][0]} mm` : 'Mixed sizes'
  return `${project.name || 'dfCuts'} · Sheet ${index + 1}/${plan.sheets.length} · ${size} · 100%`
}

export function buildSheetPlan(project: Project): PlanResult {
  const issues = validateProject(project)
  if (issues.length) return { ok: false, error: issues[0] }
  try {
    const { paper, layout, output } = project.settings
    // All printed guides have a 0.12 mm stroke. Crosshairs extend up to 1.5 mm beyond the cut radius.
    const footprint = (circles: CircleSettings) => Math.max(
      circles.outer,
      output.guides.crosshairs ? circles.outer + 3.12 : 0,
      output.guides.outer ? circles.outer + 0.12 : 0,
      output.guides.inner ? circles.inner + 0.12 : 0,
      output.guides.safe ? circles.inner - 2 * circles.safeInset + 0.12 : 0
    )
    const entries = project.designs.filter(d => d.quantity > 0)
      .map(design => ({ design, diameter: footprint(designCircles(project.settings, design)) }))
    const diameter = entries[0]?.diameter ?? footprint(project.settings.circles)
    const bottomMargin = output.sheetLabel && output.format !== 'pins' ? Math.max(paper.margins.bottom, 6) : paper.margins.bottom
    const portrait = [Math.min(paper.width, paper.height), Math.max(paper.width, paper.height)]
    const dimensions = paper.orientation === 'auto' ? [portrait, [...portrait].reverse()] : [paper.orientation === 'portrait' ? portrait : [...portrait].reverse()]
    if (entries.some(entry => entry.diameter !== diameter)) {
      const sorted = [...entries].sort((a, b) => b.diameter - a.diameter)
      let best: SheetPlan | undefined
      let bestArea = Infinity
      let fitsPaper = false
      for (const [width, height] of dimensions) {
        const w = width - paper.margins.left - paper.margins.right
        const h = height - paper.margins.top - bottomMargin
        if (sorted[0].diameter > Math.min(w, h) + EPS) continue
        fitsPaper = true
        const consider = (sheets: Sheet[], arrangement: string) => {
          if (best && best.sheets.length < sheets.length) return
          if (best?.sheets.length === sheets.length && (layout.mixing === 'separate' || layout.arrangement === 'grid')) return
          const area = sheets.reduce((sum, { slots }) => {
            let right = 0
            let bottom = 0
            for (const slot of slots) {
              const radius = footprint(slot.circles) / 2
              right = Math.max(right, slot.x - paper.margins.left + radius)
              bottom = Math.max(bottom, slot.y - paper.margins.top + radius)
            }
            return sum + right * bottom
          }, 0)
          if (best?.sheets.length === sheets.length && bestArea <= area + EPS) return
          const perSheet = Math.max(...sheets.map(sheet => sheet.slots.length))
          bestArea = area
          best = { width, height, sheets, perSheet, capacity: perSheet, centers: [], arrangement, variableCapacity: true }
        }
        if (layout.mixing === 'separate') {
          const sheets: Sheet[] = []
          for (const { design } of entries) {
            const result = buildSheetPlan({
              ...project, designs: [design],
              settings: { ...project.settings, paper: { ...paper, orientation: width <= height ? 'portrait' : 'landscape' } },
            })
            if (!result.ok || sheets.length + result.plan.sheets.length > LIMITS.pages) break
            sheets.push(...result.plan.sheets)
            if (design === entries[entries.length - 1].design) consider(sheets, 'Separate sizes')
          }
        } else {
          for (const columns of layout.arrangement === 'grid' ? [false] : [false, true]) {
            const sheets = packMixed(project, sorted, columns ? h : w, columns ? w : h, columns)
            if (sheets) consider(sheets, columns ? 'Mixed columns' : 'Mixed rows')
            if (layout.arrangement !== 'grid') {
              for (const parity of [0, 1]) {
                const staggered = packStaggeredMixed(project, sorted, columns ? h : w, columns ? w : h, columns, parity)
                if (staggered) consider(staggered, columns ? 'Mixed staggered columns' : 'Mixed staggered rows')
              }
            }
          }
        }
      }
      if (best) return { ok: true, plan: best }
      return { ok: false, error: fitsPaper
        ? 'This job exceeds the layout limits. Split it into smaller projects.'
        : 'An artwork does not fit inside the paper margins. Increase the paper or reduce its cut diameter or margins.' }
    }
    let best: { points: Point[]; width: number; height: number; label: string } | undefined
    for (const [width, height] of dimensions) {
      const w = width - paper.margins.left - paper.margins.right
      const h = height - paper.margins.top - bottomMargin
      if (w + EPS < diameter || h + EPS < diameter) continue
      const candidates: { points: Point[]; label: string }[] = []
      if (layout.arrangement !== 'staggered') candidates.push({ points: centers(w, h, diameter, layout.gap, false, 0), label: 'Grid' })
      if (layout.arrangement !== 'grid') for (const parity of [0, 1]) {
        candidates.push({ points: centers(w, h, diameter, layout.gap, true, parity), label: 'Staggered rows' })
        candidates.push({ points: centers(h, w, diameter, layout.gap, true, parity).map(p => ({ x: p.y, y: p.x })), label: 'Staggered columns' })
      }
      for (const candidate of candidates) {
        const pts = candidate.points
        if (!pts.length || (best && best.points.length >= pts.length)) continue
        const minX = Math.min(...pts.map(p => p.x)) - diameter / 2
        const maxX = Math.max(...pts.map(p => p.x)) + diameter / 2
        const minY = Math.min(...pts.map(p => p.y)) - diameter / 2
        const maxY = Math.max(...pts.map(p => p.y)) + diameter / 2
        const dx = paper.margins.left + (w - (maxX - minX)) / 2 - minX
        const dy = paper.margins.top + (h - (maxY - minY)) / 2 - minY
        best = { points: pts.map(p => ({ x: p.x + dx, y: p.y + dy })).sort((a,b) => a.y - b.y || a.x - b.x), width, height, label: candidate.label }
      }
    }
    if (!best?.points.length) return { ok: false, error: 'No circle fits inside the paper margins. Increase the paper or reduce the cut diameter, gap or margins.' }
    const perSheet = Math.min(best.points.length, layout.perSheet ?? best.points.length)
    const count = layout.mixing === 'mixed' ? Math.ceil(project.designs.reduce((n,d) => n + d.quantity, 0) / perSheet) : project.designs.reduce((n,d) => n + Math.ceil(d.quantity / perSheet), 0)
    if (count > LIMITS.pages) return { ok: false, error: 'This job exceeds 1,000 sheets. Split it into smaller projects.' }
    const sheets: Sheet[] = []
    let sheet: Sheet | undefined
    for (const design of project.designs) {
      if (layout.mixing === 'separate') sheet = undefined
      for (let i = 0; i < design.quantity; i++) {
        if (!sheet || sheet.slots.length === perSheet) { sheet = { slots: [] }; sheets.push(sheet) }
        sheet.slots.push({ ...best.points[sheet.slots.length], designId: design.id, circles: designCircles(project.settings, design) })
      }
    }
    return { ok: true, plan: { width: best.width, height: best.height, arrangement: best.label, capacity: best.points.length, perSheet, centers: best.points, sheets } }
  } catch (error) { return { ok: false, error: (error as Error).message } }
}
