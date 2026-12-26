import { describe, expect, it } from 'vitest'
import type { Design } from '../core/model'
import { artworkStatus, filterArtwork, isFiltering, NO_FILTER, sharesDesigns } from './artworkFilter'

const SHARP = 0.1 // 254 PPI
const SOFT = 0.2 // 127 PPI

const design = (id: string, name: string, mmPerPixel = SHARP): Design => ({
  id, name, assetId: `asset-${id}`, quantity: 1, fit: 'safe', fill: '#ffffff',
  transform: { mmPerPixel, x: 0, y: 0, rotation: 0 },
})

const designs = [
  design('a', 'Sample Star Blue'),
  design('b', 'Sample Star Red', SOFT),
  design('c', 'Café Circle'),
  design('d', 'Sample Square'),
]
const sources = { 'asset-a': 'x', 'asset-b': 'x', 'asset-c': 'x' }
const ids = (list: Design[]) => list.map(d => d.id)

describe('artwork library filter', () => {
  it('flags low effective PPI and missing sources, and nothing else', () => {
    expect(designs.map(d => artworkStatus(d, sources))).toEqual(['ready', 'attention', 'ready', 'attention'])
    expect(artworkStatus({ ...designs[0], quantity: 0 }, sources)).toBe('ready')
  })

  it('shows every design in project order when no filter is set', () => {
    const result = filterArtwork(designs, sources, NO_FILTER, 'c')
    expect(result.matches).toEqual(designs)
    expect(result.outside).toBeUndefined()
    expect(result.counts).toEqual({ all: 4, attention: 2, ready: 2 })
  })

  it('matches all words in the display name, ignoring case, order and accents', () => {
    const search = (query: string) => ids(filterArtwork(designs, sources, { query, status: 'all' }).matches)
    expect(search('  star SAMPLE ')).toEqual(['a', 'b'])
    expect(search('cafe')).toEqual(['c'])
    expect(search('asset-a')).toEqual([])
  })

  it('counts multiword name matches independently of status and keeps excluded selections visible', () => {
    for (const status of ['all', 'ready', 'attention'] as const) {
      const result = filterArtwork(designs, sources, { query: ' STAR sample ', status }, 'a')
      expect(result.counts).toEqual({ all: 2, attention: 1, ready: 1 })
      expect(ids(result.matches)).toEqual(status === 'all' ? ['a', 'b'] : status === 'ready' ? ['a'] : ['b'])
      expect(result.outside).toBe(status === 'attention' ? designs[0] : undefined)
    }
  })

  it('distinguishes an empty status from an empty name search', () => {
    const cafe = filterArtwork(designs, sources, { query: 'cafe', status: 'attention' })
    expect(cafe.matches).toEqual([])
    expect(cafe.counts).toEqual({ all: 1, attention: 0, ready: 1 })
    const none = filterArtwork(designs, sources, { query: 'unknown', status: 'ready' }, 'c')
    expect(none.matches).toEqual([])
    expect(none.counts).toEqual({ all: 0, attention: 0, ready: 0 })
    expect(none.outside).toBe(designs[2])
  })

  it('reports a selected design outside the results without counting it as a match', () => {
    const outside = filterArtwork(designs, sources, { query: 'square', status: 'all' }, 'a')
    expect(ids(outside.matches)).toEqual(['d'])
    expect(outside.counts).toEqual({ all: 1, attention: 1, ready: 0 })
    expect(outside.outside?.id).toBe('a')
    expect(filterArtwork(designs, sources, { query: 'square', status: 'all' }, 'd').outside).toBeUndefined()
  })

  it('treats a blank search as no filter', () => {
    expect(isFiltering(NO_FILTER)).toBe(false)
    expect(isFiltering({ query: '   ', status: 'all' })).toBe(false)
    expect(isFiltering({ query: '', status: 'ready' })).toBe(true)
  })

  it('distinguishes edits to a project from a different project', () => {
    expect(sharesDesigns(designs, designs.slice(1))).toBe(true)
    expect(sharesDesigns(designs, [design('z', 'Sample Other')])).toBe(false)
    expect(sharesDesigns(designs, [])).toBe(false)
  })
})
