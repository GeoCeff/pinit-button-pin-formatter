import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Component as AppleColorPicker } from '@/components/ui/apple-color-picker'
import { effectivePpi, type Asset, type CircleSettings, type Design, type FitMode } from '../core/model'
import { filterArtwork, hasLowPpi, isFiltering, LOW_PPI, NO_FILTER, sharesDesigns, type ArtworkFilter } from './artworkFilter'
import { Check, NumberField, SelectField } from './controls'
import { Icon } from './Icon'

const STATUS_FILTERS: { id: ArtworkFilter['status']; label: string; title: string }[] = [
  { id: 'all', label: 'All', title: 'All designs regardless of status' },
  { id: 'attention', label: 'Needs attention', title: `Source file missing, or below ${LOW_PPI} PPI at print size` },
  { id: 'ready', label: 'Ready', title: `Source file available, at least ${LOW_PPI} PPI at print size` },
]

// The tray and gallery mount separately; this carries the filter across when switching views.
let remembered: { filter: ArtworkFilter; designs: Design[] } = { filter: NO_FILTER, designs: [] }

/** Scrolls only the list, never the page, and only as far as needed. */
function revealInList(list: HTMLElement, row: Element) {
  const view = list.getBoundingClientRect()
  const item = row.getBoundingClientRect()
  if (item.top < view.top) list.scrollTop -= view.top - item.top + 4
  else if (item.bottom > view.bottom) list.scrollTop += Math.min(item.bottom - view.bottom + 4, item.top - view.top)
  if (item.left < view.left) list.scrollLeft -= view.left - item.left + 4
  else if (item.right > view.right) list.scrollLeft += Math.min(item.right - view.right + 4, item.left - view.left)
}

function noMatchCopy({ query, status }: ArtworkFilter, nameMatches: number): { title: string; detail: string } {
  const search = query.trim()
  if (search) {
    if (!nameMatches) return { title: 'No matches', detail: `No design names match “${search}”.` }
    const label = STATUS_FILTERS.find(option => option.id === status)!.label
    return { title: `No matches in ${label}`, detail: `Choose All to see designs matching “${search}”.` }
  }
  return status === 'attention'
    ? { title: 'Nothing needs attention', detail: `Every design has its source file and at least ${LOW_PPI} PPI.` }
    : { title: 'No designs are ready', detail: `Every design has a missing source file or is below ${LOW_PPI} PPI.` }
}

function normalizeAngle(deg: number): number {
  const wrapped = ((deg + 180) % 360 + 360) % 360 - 180
  return wrapped === -180 ? 180 : Number(wrapped.toFixed(2))
}

export function ArtworkLibrary({
  designs,
  selectedId,
  sources,
  remainingSlots,
  variant,
  disabled,
  onImport,
  onManage,
  onSelect,
  onRemove,
  onDuplicate,
  onSetQuantity,
  onApplyFitAll,
  onSetQuantityAll,
  onFillSheet,
  onApplyEdgeFills,
  onApplyCurrentFillAll,
  currentFill,
}: {
  designs: Design[]
  selectedId?: string
  sources: Record<string, string>
  remainingSlots: number
  variant: 'tray' | 'gallery'
  disabled: boolean
  onImport: () => void
  onManage: () => void
  onSelect: (id: string) => void
  onRemove: (design: Design) => void
  onDuplicate: (design: Design) => void
  onSetQuantity: (id: string, quantity: number) => void
  onApplyFitAll: (mode: Exclude<FitMode, 'manual'>) => void
  onSetQuantityAll: (quantity: number) => void
  onFillSheet: () => void
  onApplyEdgeFills: () => void
  onApplyCurrentFillAll: () => void
  currentFill?: string
}) {
  const [batchCopies, setBatchCopies] = useState(5)
  const [filter, setFilter] = useState(remembered.filter)
  const [knownDesigns, setKnownDesigns] = useState(remembered.designs)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const batchNoteId = useId()

  // A filter belongs to the project it was set in; opening another one starts unfiltered.
  if (knownDesigns !== designs) {
    setKnownDesigns(designs)
    if (filter !== NO_FILTER && !sharesDesigns(knownDesigns, designs)) setFilter(NO_FILTER)
  }
  useEffect(() => { remembered = { filter, designs } }, [filter, designs])

  const { matches, outside, counts } = useMemo(
    () => filterArtwork(designs, sources, filter, selectedId),
    [designs, sources, filter, selectedId],
  )
  const rows = outside ? [outside, ...matches] : matches
  const hiddenCount = designs.length - rows.length
  const filtering = isFiltering(filter)
  const noMatches = designs.length > 0 && matches.length === 0
  const emptyCopy = noMatches ? noMatchCopy(filter, counts.all) : null
  const searching = filter.query.trim() !== ''
  const statusTitle = (title: string) => searching ? `Within search results: ${title}` : title
  const unit = searching ? (counts.all === 1 ? 'name match' : 'name matches') : (counts.all === 1 ? 'design' : 'designs')
  const summary = counts.all === 0 ? 'No matches'
    : `Showing ${matches.length} of ${counts.all} ${unit}`

  useLayoutEffect(() => {
    const list = listRef.current
    const row = list?.querySelector('.design-row.selected')
    if (list && row) revealInList(list, row)
  }, [selectedId, filter, variant])

  const resetFilter = () => {
    setFilter(NO_FILTER)
    // The reset button unmounts, so hand focus to a control that stays.
    searchRef.current?.focus({ preventScroll: true })
  }

  const filterBar = designs.length ? (
    <div className="library-filter" role="search" aria-label="Find artwork">
      <input
        ref={searchRef}
        className="library-search"
        type="search"
        name="artwork-search"
        aria-label="Search artwork by name"
        placeholder={variant === 'tray' ? 'Search' : 'Search by name'}
        autoComplete="off"
        spellCheck={false}
        maxLength={200}
        value={filter.query}
        onChange={event => setFilter({ ...filter, query: event.target.value })}
        onKeyDown={event => {
          if (event.key !== 'Escape' || !filter.query) return
          event.preventDefault()
          setFilter({ ...filter, query: '' })
        }}
      />
      <p className="library-count" title={summary} role="status" aria-live="polite" aria-atomic="true">
        <span aria-hidden="true">
          {variant === 'tray' && counts.all > 0 ? `${matches.length}/${counts.all}` : summary}
        </span>
        <span className="sr-only">
          {summary}.
          {outside ? ' The selected design is not in these results and stays selected.' : ''}
        </span>
      </p>
      {variant === 'tray' ? (
        <select
          className="library-status-select"
          name="artwork-status"
          aria-label="Filter artwork by status"
          title={statusTitle(STATUS_FILTERS.find(option => option.id === filter.status)!.title)}
          value={filter.status}
          onChange={event => setFilter({ ...filter, status: event.target.value as ArtworkFilter['status'] })}
        >
          {STATUS_FILTERS.map(option => (
            <option key={option.id} value={option.id}>{option.label} ({counts[option.id]})</option>
          ))}
        </select>
      ) : (
        <div className="library-status" role="group" aria-label="Filter artwork by status">
          {STATUS_FILTERS.map(option => (
            <button
              key={option.id}
              type="button"
              title={statusTitle(option.title)}
              aria-pressed={filter.status === option.id}
              onClick={() => setFilter({ ...filter, status: option.id })}
            >
              {option.id === 'attention' && counts.attention > 0 ? <Icon name="alert" size={13} /> : null}
              {option.label} <span>{counts[option.id]}</span>
            </button>
          ))}
        </div>
      )}
      {filtering ? (
        <button
          type="button"
          className={variant === 'tray' ? 'icon-button quiet-button library-reset' : 'text-button library-reset'}
          aria-label="Reset filters"
          title="Reset filters"
          onClick={resetFilter}
        >
          <Icon name="close" size={14} />
          {variant === 'gallery' ? 'Reset filters' : null}
        </button>
      ) : null}
    </div>
  ) : null

  return (
    <section className="designs-panel" aria-label="Artwork library" data-variant={variant} data-filterable={designs.length > 0}>
      <div className="library-header">
        {variant === 'tray' ? (
          <div className="artwork-rail-heading">
            <h2>Artwork</h2>
            <span className="item-count">{designs.length}</span>
          </div>
        ) : null}
        <button className="import-button" disabled={disabled} onClick={onImport}>
          <Icon name="upload" size={20} />
          <span>Import artwork</span>
        </button>
        {variant === 'gallery' ? <p className="hint">PNG, JPG or WebP · drag & drop or paste supported · original files preserved</p> : null}
      </div>

      {variant === 'gallery' && designs.length > 0 ? (
        <div className="batch-bar" role="region" aria-label="Batch artwork actions" aria-describedby={batchNoteId}>
          <p className="batch-scope" id={batchNoteId}>
            Batch actions apply to all designs, including hidden results.
            {hiddenCount > 0 ? <strong> {hiddenCount} hidden now.</strong> : null}
          </p>
          <div className="batch-group">
            <span className="batch-label">Fit all</span>
            <div className="batch-buttons" role="group" aria-label="Fit all designs">
              <button type="button" disabled={disabled} onClick={() => onApplyFitAll('safe')}>Safe</button>
              <button type="button" disabled={disabled} onClick={() => onApplyFitAll('contain')}>Face</button>
              <button type="button" disabled={disabled} onClick={() => onApplyFitAll('fill')}>Fill</button>
              <button type="button" disabled={disabled} onClick={() => onApplyFitAll('bleed')}>Bleed</button>
            </div>
          </div>

          <div className="batch-group">
            <span className="batch-label">Fill all</span>
            <div className="batch-buttons">
              <button type="button" disabled={disabled} onClick={onApplyEdgeFills}>Match edges</button>
              {currentFill ? (
                <button type="button" disabled={disabled} onClick={onApplyCurrentFillAll} title={`Apply ${currentFill.toUpperCase()} to all`}>
                  Use {currentFill.toUpperCase()}
                </button>
              ) : null}
            </div>
          </div>

          <div className="batch-group">
            <label className="batch-copies-input">
              <span>Copies all</span>
              <input
                type="number"
                aria-label="Set copies for all designs"
                min={0}
                max={100000}
                step={1}
                value={Number.isFinite(batchCopies) ? batchCopies : ''}
                onChange={e => setBatchCopies(e.target.value === '' ? 0 : Math.max(0, Math.min(100000, Math.round(Number(e.target.value)))))}
              />
            </label>
            <button type="button" disabled={disabled} onClick={() => onSetQuantityAll(batchCopies)}>Apply</button>
            {remainingSlots > 0 ? (
              <button type="button" className="batch-fill-sheet" disabled={disabled} onClick={onFillSheet}>
                <Icon name="sparkles" size={14} />
                Fill {remainingSlots} empty {remainingSlots === 1 ? 'slot' : 'slots'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {filterBar}

      <div className="design-list" ref={listRef} role="group" aria-label="Designs" data-no-matches={noMatches}>
        {emptyCopy ? (
          <div className="no-matches">
            <strong>{emptyCopy.title}</strong>
            <p>{emptyCopy.detail}</p>
            <button type="button" className="text-button" onClick={resetFilter}>Show all designs</button>
          </div>
        ) : null}
        {designs.length ? (
          rows.map(design => {
            const lowRes = hasLowPpi(design)
            return (
              <div key={design.id} className={`design-row ${selectedId === design.id ? 'selected' : ''} ${design === outside ? 'outside-results' : ''}`}>
                <button className="design-select" onClick={() => onSelect(design.id)} aria-pressed={selectedId === design.id}>
                  {sources[design.assetId] ? (
                    <img src={sources[design.assetId]} width="52" height="52" alt="" />
                  ) : (
                    <span className="missing-thumb">
                      <Icon name="image" />
                      <small>Missing</small>
                    </span>
                  )}
                  <span className="design-copy">
                    <strong title={design.name}>{design.name}</strong>
                    <span className="design-meta">
                      <small title={`${design.quantity.toLocaleString()} ${design.quantity === 1 ? 'copy' : 'copies'}`}>
                        {design.quantity.toLocaleString()} {design.quantity === 1 ? 'copy' : 'copies'}
                      </small>
                      {variant === 'tray' && lowRes ? (
                        <span className="tray-ppi-warning" title="Below 200 source PPI">
                          <Icon name="alert" size={12} />
                          <span className="sr-only">Low PPI</span>
                        </span>
                      ) : null}
                      {design === outside ? (
                        <span className="outside-note" title="Still selected. It does not match the current search or filter.">Not in results</span>
                      ) : null}
                      {selectedId === design.id ? (
                        <span className="design-selected-mark" aria-hidden="true">
                          <Icon name="check" size={12} />
                        </span>
                      ) : null}
                    </span>
                  </span>
                </button>

                {variant === 'gallery' ? (
                  <div className="gallery-card-footer">
                    <div className="card-stepper" role="group" aria-label={`Copies for ${design.name}`}>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={disabled || design.quantity <= 0}
                        aria-label={`Decrease copies for ${design.name}`}
                        onClick={() => onSetQuantity(design.id, Math.max(0, design.quantity - 1))}
                      >
                        <Icon name="minus" size={13} />
                      </button>
                      <span>{design.quantity.toLocaleString()}</span>
                      <button
                        type="button"
                        className="icon-button"
                        disabled={disabled || design.quantity >= 100000}
                        aria-label={`Increase copies for ${design.name}`}
                        onClick={() => onSetQuantity(design.id, Math.min(100000, design.quantity + 1))}
                      >
                        <Icon name="plus" size={13} />
                      </button>
                    </div>
                    {lowRes ? (
                      <span className="ppi-badge" title="Source resolution is below 200 PPI at this print size">
                        <Icon name="alert" size={12} />
                        Low PPI
                      </span>
                    ) : null}
                    <div className="card-actions">
                      <button
                        type="button"
                        className="card-action-button"
                        disabled={disabled}
                        aria-label={`Duplicate ${design.name}`}
                        title={`Duplicate ${design.name}`}
                        onClick={() => onDuplicate(design)}
                      >
                        <Icon name="copy" size={14} />
                      </button>
                      <button
                        type="button"
                        className="remove-design"
                        disabled={disabled}
                        aria-label={`Remove ${design.name}`}
                        onClick={() => onRemove(design)}
                      >
                        <Icon name="trash" size={15} />
                        Remove
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )
          })
        ) : (
          <div className="empty-list">
            <Icon name="image" size={24} />
            <div>
              <strong>No artwork yet</strong>
              <p>Import or drop PNG, JPG, or WebP files to get started.</p>
            </div>
          </div>
        )}
      </div>

      {variant === 'tray' ? (
        <div className="library-bottom">
          <button className="manage-library text-button" onClick={onManage}>
            <Icon name="folder" size={16} />
            Manage artwork
            <Icon name="right" size={14} />
          </button>
          <p>
            <Icon name="shield" size={14} />
            Original files preserved
          </p>
        </div>
      ) : null}
    </section>
  )
}

export function ArtworkControls({
  design,
  circles,
  onSizeChange,
  asset,
  onChange,
  onFit,
  onRelink,
  picking,
  onTogglePick,
  sourceReady,
  ioBusy,
}: {
  design: Design
  circles: CircleSettings
  onSizeChange: (circles: CircleSettings | undefined, field?: keyof CircleSettings) => void
  asset: Asset
  onChange: (patch: Partial<Design>, coalesceKey?: string) => void
  onFit: (mode: Exclude<FitMode, 'manual'>) => void
  onRelink: () => void
  picking: boolean
  onTogglePick: () => void
  sourceReady: boolean
  ioBusy: boolean
}) {
  const ppi = effectivePpi(design.transform)
  const [colorOpen, setColorOpen] = useState(false)
  const t = design.transform

  return (
    <div className="artwork-controls" aria-label="Artwork adjustments">
      <div className="inspector-heading">
        <h2>Artwork</h2>
        <button className="text-button" disabled={ioBusy} onClick={onRelink} aria-label="Replace or relink source">
          <Icon name="link" size={15} />
          Replace
        </button>
      </div>

      <section className="inspector-section">
        <h3>Pin dimensions</h3>
        <Check label="Use custom pin dimensions" checked={!!design.circles} onChange={custom => onSizeChange(custom ? { ...circles } : undefined)} />
        {design.circles ? (
          <>
            <NumberField label="Artwork face diameter" unit="mm" min={0.1} max={2000} step={0.1} value={circles.inner}
              onChange={inner => onSizeChange({ ...circles, inner }, 'inner')} />
            <NumberField label="Artwork cut diameter" unit="mm" min={0.1} max={2000} step={0.1} value={circles.outer}
              error={circles.outer < circles.inner ? 'Cut diameter must be at least the face diameter.' : undefined}
              onChange={outer => onSizeChange({ ...circles, outer }, 'outer')} />
            <NumberField label="Artwork safe inset" unit="mm" min={0} max={1000} step={0.1} value={circles.safeInset}
              error={circles.safeInset >= circles.inner / 2 ? 'Safe inset must be smaller than the face radius.' : undefined}
              onChange={safeInset => onSizeChange({ ...circles, safeInset }, 'safeInset')} />
          </>
        ) : <p className="hint">Uses the default pin dimensions from Sheet setup.</p>}
      </section>

      <section className="inspector-section">
        <h3>Position & size</h3>
        <SelectField
          label="Image fit"
          value={design.fit}
          onChange={value => (value === 'manual' ? onChange({ fit: 'manual' }) : onFit(value as Exclude<FitMode, 'manual'>))}
        >
          <option value="safe">Fit inside safe circle</option>
          <option value="contain">Fit inside face circle</option>
          <option value="fill">Fill face circle</option>
          <option value="bleed">Fill cut circle (full bleed)</option>
          <option value="manual">Manual</option>
        </SelectField>
        <div className="two-col">
          <NumberField
            label="Artwork width"
            value={asset.width * t.mmPerPixel}
            unit="mm"
            step={0.5}
            min={asset.width * 0.000001}
            onChange={value => onChange({ fit: 'manual', transform: { ...t, mmPerPixel: value / asset.width } }, 'width')}
          />
          <NumberField
            label="Rotation"
            value={t.rotation}
            unit="°"
            onChange={value => onChange({ fit: 'manual', transform: { ...t, rotation: value } }, 'rotation')}
          />
        </div>
        <div className="two-col">
          <NumberField
            label="Horizontal offset"
            value={t.x}
            unit="mm"
            step={0.5}
            onChange={value => onChange({ fit: 'manual', transform: { ...t, x: value } }, 'offsetX')}
          />
          <NumberField
            label="Vertical offset"
            value={t.y}
            unit="mm"
            step={0.5}
            onChange={value => onChange({ fit: 'manual', transform: { ...t, y: value } }, 'offsetY')}
          />
        </div>
        <div className="quick-transform-row" role="group" aria-label="Quick transform">
          <button
            type="button"
            aria-label="Rotate 90 degrees left"
            title="Rotate -90°"
            onClick={() => onChange({ fit: 'manual', transform: { ...t, rotation: normalizeAngle(t.rotation - 90) } })}
          >
            <Icon name="rotateLeft" size={14} />-90°
          </button>
          <button
            type="button"
            aria-label="Rotate 90 degrees right"
            title="Rotate +90°"
            onClick={() => onChange({ fit: 'manual', transform: { ...t, rotation: normalizeAngle(t.rotation + 90) } })}
          >
            <Icon name="rotateRight" size={14} />+90°
          </button>
          <button
            type="button"
            aria-label="Flip horizontally"
            aria-pressed={!!t.flipX}
            title="Flip horizontally"
            onClick={() => onChange({ fit: 'manual', transform: { ...t, flipX: !t.flipX } })}
          >
            <Icon name="flipH" size={14} />Flip H
          </button>
          <button
            type="button"
            aria-label="Flip vertically"
            aria-pressed={!!t.flipY}
            title="Flip vertically"
            onClick={() => onChange({ fit: 'manual', transform: { ...t, flipY: !t.flipY } })}
          >
            <Icon name="flipV" size={14} />Flip V
          </button>
        </div>
        <button className="text-button reset-fit" onClick={() => onFit('safe')}>
          Reset fit
        </button>
      </section>

      <section className="inspector-section">
        <h3>Background</h3>
        <div className="field">
          <span>Background fill</span>
          <button
            className="color-input"
            aria-label="Background color"
            aria-haspopup="dialog"
            aria-expanded={colorOpen}
            onClick={() => {
              if (picking) onTogglePick()
              setColorOpen(true)
            }}
          >
            <i style={{ backgroundColor: design.fill }} />
            <span>{design.fill.toUpperCase()}</span>
            <Icon name="sliders" size={16} />
          </button>
        </div>
        <button className={`eyedropper-button ${picking ? 'active-button' : ''}`} disabled={!sourceReady} aria-pressed={picking} onClick={onTogglePick}>
          <Icon name="dropper" size={16} />
          {picking ? 'Cancel eyedropper' : 'Eyedropper'}
        </button>
      </section>

      <div className={`quality-note ${ppi < 200 ? 'low-quality' : ''}`}>
        <strong>{Number.isFinite(ppi) ? Math.round(ppi).toLocaleString() : '—'} source PPI</strong>
        <p>{ppi < 200 ? 'Below 200 PPI. Export is allowed; fine detail may look soft.' : 'Original detail at the current print size.'}</p>
      </div>

      <AppleColorPicker
        isOpen={colorOpen}
        onClose={() => setColorOpen(false)}
        initialColor={design.fill}
        onChange={fill => onChange({ fill }, 'fill')}
        canPick={sourceReady}
        onPick={onTogglePick}
      />
    </div>
  )
}
