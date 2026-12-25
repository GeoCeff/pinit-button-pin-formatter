import { effectivePpi, type Design } from '../core/model'

/** Same threshold as the export warning and the inspector's quality note. */
export const LOW_PPI = 200

export type ArtworkStatus = 'attention' | 'ready'
export interface ArtworkFilter { query: string; status: 'all' | ArtworkStatus }

export const NO_FILTER: ArtworkFilter = { query: '', status: 'all' }

export const isFiltering = (filter: ArtworkFilter) => filter.status !== 'all' || filter.query.trim() !== ''

export const hasLowPpi = (design: Design) => effectivePpi(design.transform) < LOW_PPI

export function artworkStatus(design: Design, sources: Record<string, string>): ArtworkStatus {
  return !sources[design.assetId] || hasLowPpi(design) ? 'attention' : 'ready'
}

const searchable = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * View-only: never reorders or edits designs. `outside` is the selected design when the filter
 * excludes it, so the caller can keep it on screen without counting it as a result.
 * Status counts always cover the whole project.
 */
export function filterArtwork(designs: Design[], sources: Record<string, string>, filter: ArtworkFilter, selectedId?: string) {
  const words = searchable(filter.query).split(/\s+/).filter(Boolean)
  const counts = { all: designs.length, attention: 0, ready: 0 }
  const matches: Design[] = []
  let outside: Design | undefined
  for (const design of designs) {
    const status = artworkStatus(design, sources)
    counts[status]++
    const name = searchable(design.name)
    if ((filter.status === 'all' || filter.status === status) && words.every(word => name.includes(word))) matches.push(design)
    else if (design.id === selectedId) outside = design
  }
  return { matches, outside, counts }
}

/** False once every design has been replaced, which is how a newly opened project looks from here. */
export function sharesDesigns(previous: Design[], next: Design[]): boolean {
  const ids = new Set(previous.map(design => design.id))
  return next.some(design => ids.has(design.id))
}
