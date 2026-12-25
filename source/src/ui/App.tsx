import { useCallback, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { designCircles, effectivePpi, fitImage, newProject, STARTER_PRESETS, type CircleSettings, type Design, type FitMode, type Preset, type Project } from '../core/model'
import { buildSheetPlan, remainingSeparateSlots, remainingSheetSlots } from '../core/layout'
import { validateProject } from '../core/validation'
import { buildRenderSpec, checkExportSize, type RenderSpec } from '../render/spec'
import { createHistory, historyReducer } from '../state/project'
import type { AppInfo, RecentProject } from '../bridge'
import { CenterColorField, Check, CloseConfirmation, Confirm, Dialog, NumberField } from './controls'
import { Icon } from './Icon'
import { WorkbenchNavigation, type WorkbenchItem } from './WorkbenchNavigation'
import { CutMark, CutGeometry } from './CutGeometry'
import { QuickStart } from './QuickStart'
import { ArtworkControls, ArtworkLibrary } from './Workspace'
import { Editor, useImages } from './Editor'
import { SheetPreview } from './SheetPreview'
import { Settings } from './Settings'
import { ExportOptions } from './ExportOptions'

export function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, createHistory)
  const project = history.present
  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0

  const [savedRevision, setSavedRevision] = useState(0)
  const [selectedId, setSelectedId] = useState('')
  const [sources, setSources] = useState<Record<string, string>>({})
  const [suggestedFills, setSuggestedFills] = useState<Record<string, string>>({})
  const images = useImages(sources)
  const [savedPresets, setSavedPresets] = useState<Preset[]>([])
  const [recentProjects, setRecentProjects] = useState<RecentProject[]>([])
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const [location, setLocation] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [canOpenOutput, setCanOpenOutput] = useState(false)
  const [ioBusy, setIoBusy] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState('')
  const [cmyk, setCmyk] = useState(false)
  const [page, setPage] = useState(0)
  const [picking, setPicking] = useState(false)
  const [workspaceView, setWorkspaceView] = useState('artwork')
  const [adjustmentsOpen, setAdjustmentsOpen] = useState(false)
  const [guides, setGuides] = useState({ inner: true, outer: true, safe: false, center: true })
  const [tutorialOpen, setTutorialOpen] = useState(() => {
    try { return localStorage.getItem('pinit.quick-start.v1') !== 'seen' } catch { return true }
  })
  const [noticePaused, setNoticePaused] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const dragDepth = useRef(0)
  const [confirm, setConfirm] = useState<{ title?: string; confirmLabel?: string; message: string; resolve: (v: boolean) => void } | null>(null)
  const [closeRequest, setCloseRequest] = useState<{ exporting: boolean } | null>(null)
  const [closeBusy, setCloseBusy] = useState(false)
  const [closeError, setCloseError] = useState('')
  const job = useRef<{ id: string; worker: Worker; canceled: boolean } | null>(null)

  const deferred = useDeferredValue(project)
  const result = useMemo(() => buildSheetPlan(deferred), [deferred])
  const valid = useMemo(() => validateProject(project), [project])
  const renderedSpec = useMemo(() => (result.ok ? buildRenderSpec(deferred, result.plan) : null), [deferred, result])
  const lastSpec = useRef<RenderSpec | null>(null)
  if (renderedSpec) lastSpec.current = renderedSpec
  const spec = lastSpec.current
  const plan = spec?.plan
  const design = project.designs.find(d => d.id === selectedId) ?? project.designs[0]
  const safeDesign = spec?.project.designs.find(d => d.id === design?.id)
  const circles = designCircles(project.settings, design)
  const editorDesign = valid.length ? safeDesign : design
  const editorCircles = designCircles(valid.length && spec ? spec.project.settings : project.settings, editorDesign)
  const printedSizes = new Set(project.designs.filter(d => d.quantity > 0).map(d => {
    const size = designCircles(project.settings, d)
    return `${size.inner}/${size.outer}`
  }))
  const asset = project.assets.find(a => a.id === design?.assetId)
  const dirty = project.revision !== savedRevision
  const saveState = ioBusy ? 'working' : dirty ? 'unsaved' : location ? 'saved' : 'local'
  const saveLabel = ioBusy ? 'Working…' : dirty ? 'Unsaved changes' : location ? 'Saved locally' : 'Local project'
  const total = project.designs.reduce((n, d) => n + (Number.isFinite(d.quantity) ? d.quantity : 0), 0)
  const separateSheets = project.settings.layout.mixing === 'separate'
  const remainingSlots = !renderedSpec || deferred !== project ? 0
    : separateSheets ? remainingSeparateSlots(renderedSpec.plan, project.designs) : remainingSheetSlots(renderedSpec.plan, total)
  const fillSheets = () => {
    if (!renderedSpec || remainingSlots <= 0) return
    dispatch(separateSheets
      ? { type: 'fillSeparateSheets', perSheet: renderedSpec.plan.perSheet }
      : { type: 'fillRemaining', remaining: remainingSlots })
  }
  const lowResCount = project.designs.filter(d => d.quantity > 0 && effectivePpi(d.transform) < 200).length
  const currentDesignId = design?.id

  const updateDesign = useCallback((patch: Partial<Design>, coalesceKey?: string) => {
    if (currentDesignId) dispatch({ type: 'design', id: currentDesignId, patch, coalesceKey: coalesceKey ? `${currentDesignId}:${coalesceKey}` : undefined })
  }, [currentDesignId])

  const updateArtworkSize = (size: CircleSettings | undefined, field?: keyof CircleSettings) => {
    if (currentDesignId) dispatch({
      type: 'designCircles', id: currentDesignId, circles: size,
      coalesceKey: field ? `${currentDesignId}:size:${field}` : undefined,
    })
  }

  const updateSettings = useCallback((settings: Project['settings']) => {
    dispatch({ type: 'settings', settings, coalesceKey: 'settings' })
  }, [])

  const pickColor = useCallback((fill: string) => {
    updateDesign({ fill })
    setPicking(false)
  }, [updateDesign])

  const cancelPick = useCallback(() => setPicking(false), [])
  const selectDesign = useCallback((id: string) => { setSelectedId(id); setWorkspaceView('artwork') }, [])

  useEffect(() => window.desktop.setDirty(dirty), [dirty])
  useEffect(() => window.desktop.onCloseRequested(request => { setCloseRequest(request); setCloseError(''); setPicking(false) }), [])
  useEffect(() => {
    if (!notice || noticePaused || notice.startsWith('Export saved:') || notice.startsWith('Calibration sheet saved:')) return
    const timer = setTimeout(() => setNotice(''), 6000)
    return () => clearTimeout(timer)
  }, [notice, noticePaused])

  const refreshRecent = useCallback(() => {
    window.desktop.recentProjects().then(setRecentProjects).catch(() => {})
  }, [])

  useEffect(() => {
    window.desktop.presets().then(setSavedPresets).catch(e => setError(e.message))
    window.desktop.runtimeStatus().then(s => setCmyk(s.cmyk)).catch(e => setError(e.message))
    window.desktop.appInfo().then(info => { setAppInfo(info); setCmyk(info.cmyk) }).catch(() => {})
    refreshRecent()
    return window.desktop.onProgress(setProgress)
  }, [refreshRecent])

  useEffect(() => { setPage(0) }, [plan?.sheets.length])
  useEffect(() => { setPicking(false) }, [design?.id])

  const operation = useCallback(async (fn: () => Promise<void>) => {
    setError('')
    setNotice('')
    setCanOpenOutput(false)
    setIoBusy(true)
    try { await fn() } catch (e) { setError((e as Error).message) } finally { setIoBusy(false) }
  }, [])

  async function canDiscard() {
    return !dirty || await new Promise<boolean>(resolve => setConfirm({ message: 'Save your project first to keep the latest artwork and settings.', resolve }))
  }

  function applyOpened(opened: Awaited<ReturnType<typeof window.desktop.openProject>>) {
    if (!opened) return
    dispatch({ type: 'replace', project: opened.project })
    setSavedRevision(opened.project.revision)
    setSources(Object.fromEntries(opened.images.map(i => [i.asset.id, i.source])))
    setSuggestedFills(Object.fromEntries(opened.images.map(i => [i.asset.id, i.suggestedFill])))
    setLocation(opened.location)
    setSelectedId('')
    setWorkspaceView('artwork')
    refreshRecent()
    if (opened.profileMissing) setError('The saved CMYK profile is missing. Import it again in Export sheets or select the bundled generic profile.')
    if (opened.missing.length) setError(`${opened.missing.length} source image(s) are missing or changed. Select each design and relink artwork. Its edits are preserved.`)
  }

  async function importArtwork() {
    await operation(async () => {
      if (valid.length) throw new Error('Correct the project settings before importing artwork.')
      const added = await window.desktop.importImages()
      if (!added.length) return
      dispatch({ type: 'import', images: added })
      setSources(previous => ({ ...previous, ...Object.fromEntries(added.map(i => [i.asset.id, i.source])) }))
      setSuggestedFills(previous => ({ ...previous, ...Object.fromEntries(added.map(i => [i.asset.id, i.suggestedFill])) }))
      setSelectedId('')
      setWorkspaceView('artwork')
      setNotice(`Imported ${added.length} ${added.length === 1 ? 'design' : 'designs'}.`)
    })
  }

  async function importDroppedPaths(paths: string[]) {
    await operation(async () => {
      if (valid.length) throw new Error('Correct the project settings before importing artwork.')
      const { imported, skipped } = await window.desktop.importPaths(paths)
      if (!imported.length) {
        if (skipped) throw new Error('No supported PNG, JPG, or WebP images were found in the dropped items.')
        return
      }
      dispatch({ type: 'import', images: imported })
      setSources(previous => ({ ...previous, ...Object.fromEntries(imported.map(i => [i.asset.id, i.source])) }))
      setSuggestedFills(previous => ({ ...previous, ...Object.fromEntries(imported.map(i => [i.asset.id, i.suggestedFill])) }))
      setSelectedId('')
      setWorkspaceView('artwork')
      setNotice(`Imported ${imported.length} ${imported.length === 1 ? 'design' : 'designs'}${skipped ? ` (${skipped} unsupported skipped)` : ''}.`)
    })
  }

  async function pasteArtwork() {
    await operation(async () => {
      if (valid.length) throw new Error('Correct the project settings before importing artwork.')
      const pasted = await window.desktop.importClipboard()
      if (!pasted) {
        setNotice('No image found on the clipboard.')
        return
      }
      dispatch({ type: 'import', images: [pasted] })
      setSources(previous => ({ ...previous, [pasted.asset.id]: pasted.source }))
      setSuggestedFills(previous => ({ ...previous, [pasted.asset.id]: pasted.suggestedFill }))
      setSelectedId('')
      setWorkspaceView('artwork')
      setNotice('Pasted artwork from clipboard.')
    })
  }

  async function openProject() {
    if (!await canDiscard()) return
    await operation(async () => {
      applyOpened(await window.desktop.openProject())
    })
  }

  async function openRecent(projectPath: string) {
    if (!await canDiscard()) return
    await operation(async () => {
      try {
        applyOpened(await window.desktop.openRecentProject(projectPath))
      } catch (err) {
        refreshRecent()
        throw err
      }
    })
  }

  async function saveProject(saveAs = false) {
    await operation(async () => {
      const snapshot = structuredClone(project)
      const path = await window.desktop.saveProject(snapshot, saveAs)
      if (path) {
        setSavedRevision(snapshot.revision)
        setLocation(path)
        refreshRecent()
        setNotice('Project saved with preserved source artwork.')
      }
    })
  }

  async function answerClose(action: 'cancel' | 'discard' | 'save') {
    if (closeBusy) return
    setCloseBusy(true)
    setCloseError('')
    try {
      if (action === 'cancel') {
        await window.desktop.respondToClose('cancel')
        setCloseRequest(null)
        return
      }
      if (action === 'save') {
        const snapshot = structuredClone(project)
        const path = await window.desktop.saveProject(snapshot, false)
        if (!path) return
        setSavedRevision(snapshot.revision)
        setLocation(path)
      }
      const active = job.current
      if (active) {
        active.canceled = true
        active.worker.terminate()
        setProgress('Stopping export…')
      }
      await window.desktop.respondToClose('discard')
    } catch (e) {
      setCloseError((e as Error).message)
      if (job.current?.canceled) setProgress('Export stopped. Cancel the export to retry cleanup.')
    } finally {
      setCloseBusy(false)
    }
  }

  async function relink() {
    if (!design) return
    await operation(async () => {
      const imported = await window.desktop.relinkImage()
      if (!imported) return
      dispatch({ type: 'relink', id: design.id, image: imported })
      setSources(previous => ({ ...previous, [imported.asset.id]: imported.source }))
      setSuggestedFills(previous => ({ ...previous, [imported.asset.id]: imported.suggestedFill }))
      setNotice('Artwork relinked. Position, scale and quantity were retained.')
    })
  }

  function fit(mode: Exclude<FitMode, 'manual'>) {
    if (!asset || valid.length) return
    updateDesign({ fit: mode, transform: fitImage(asset, circles, mode) })
  }

  const savePreset = useCallback(async (name: string) => {
    await operation(async () => {
      const settings = structuredClone(project.settings)
      settings.output.profile = null
      await window.desktop.savePreset({ name, settings })
      setSavedPresets(await window.desktop.presets())
      setNotice('Preset saved. Existing projects keep their own settings.')
    })
  }, [operation, project.settings])

  const deletePreset = useCallback(async (name: string) => {
    await operation(async () => {
      await window.desktop.deletePreset(name)
      setSavedPresets(await window.desktop.presets())
      setNotice(`Deleted preset “${name}”.`)
    })
  }, [operation])

  const exportCalibration = useCallback(async () => {
    await operation(async () => {
      if (valid.length) throw new Error('Correct the circle or paper dimensions before exporting a calibration sheet.')
      const file = await window.desktop.exportCalibration(structuredClone(project.settings))
      if (file) {
        setCanOpenOutput(true)
        setNotice(`Calibration sheet saved: ${file}`)
      }
    })
  }, [operation, project.settings, valid.length])

  async function cancelExport() {
    const active = job.current
    if (!active) return
    active.canceled = true
    active.worker.terminate()
    setProgress('Canceling…')
    try {
      await window.desktop.cancelExport(active.id)
      if (job.current === active) {
        job.current = null
        setProgress('Export canceled. Existing files are unchanged.')
        setExporting(false)
      }
    } catch (e) {
      setError((e as Error).message)
    }
  }

  async function startExport() {
    setError('')
    setNotice('')
    setCanOpenOutput(false)
    setExporting(true)
    setProgress('Choose where to save…')
    let id: string | null = null
    try {
      const snapshot = structuredClone(project)
      const planned = buildSheetPlan(snapshot)
      if (!planned.ok) throw new Error(planned.error)
      const frozen = buildRenderSpec(snapshot, planned.plan)
      checkExportSize(frozen)
      id = await window.desktop.beginExport(snapshot)
      if (!id) {
        setExporting(false)
        setProgress('')
        return
      }
      const worker = new Worker(new URL('../render/export.worker.ts', import.meta.url), { type: 'module' })
      const active = { id, worker, canceled: false }
      job.current = active
      setExportOpen(false)
      setProgress('Preparing artwork…')
      const fail = async (message: string) => {
        if (active.canceled) return
        active.canceled = true
        worker.terminate()
        try { await window.desktop.cancelExport(active.id) } catch {}
        if (job.current === active) {
          job.current = null
          setExporting(false)
          setProgress('')
          setError(message)
        }
      }
      worker.onerror = event => void fail(event.message || 'The export worker stopped. Try a smaller job.')
      worker.onmessage = async event => {
        if (active.canceled) return
        if (event.data.error) { await fail(event.data.error); return }
        if (event.data.progress) setProgress(event.data.progress)
        if (event.data.file) {
          try {
            await window.desktop.writeExport(active.id, event.data.file.name, event.data.file.bytes)
            if (!active.canceled) worker.postMessage({ ack: true })
          } catch (e) {
            await fail((e as Error).message)
          }
        }
        if (event.data.done) {
          worker.terminate()
          setProgress('Verifying and saving files…')
          try {
            const destination = await window.desktop.finishExport(active.id)
            setCanOpenOutput(true)
            setNotice(`Export saved: ${destination}`)
            setProgress('Export complete.')
            job.current = null
            setExporting(false)
          } catch (e) {
            await fail((e as Error).message)
          }
        }
      }
      worker.postMessage({ spec: frozen, sources: structuredClone(sources) })
    } catch (e) {
      if (id) await window.desktop.cancelExport(id).catch(() => {})
      setExporting(false)
      setProgress('')
      setError((e as Error).message)
    }
  }

  async function removeDesign(item: Design) {
    const approved = await new Promise<boolean>(resolve =>
      setConfirm({ title: 'Remove artwork?', message: `Remove “${item.name}” and its copy count from this project?`, confirmLabel: 'Remove artwork', resolve })
    )
    if (approved) dispatch({ type: 'remove', id: item.id })
  }

  async function createProject() {
    if (!await canDiscard()) return
    await operation(async () => {
      await window.desktop.resetSession()
      dispatch({ type: 'replace', project: newProject() })
      setSavedRevision(0)
      setSources({})
      setSuggestedFills({})
      setLocation('')
      setSelectedId('')
      setWorkspaceView('artwork')
    })
  }

  function duplicateDesign(item: Design) {
    if (project.designs.length >= 500) {
      setError('A project supports at most 500 designs.')
      return
    }
    const newId = crypto.randomUUID()
    dispatch({ type: 'duplicate', id: item.id, newId })
    setSelectedId(newId)
    setNotice(`Duplicated “${item.name}”.`)
  }

  const invalid = valid[0] ?? (!result.ok ? result.error : '')

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return
      const mod = event.ctrlKey || event.metaKey
      if (!mod || event.altKey) return
      const key = event.key.toLowerCase()
      const target = event.target
      const editable = target instanceof HTMLElement && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)

      if (key === 'z' && !event.shiftKey && !editable) {
        event.preventDefault()
        if (!ioBusy && !exporting) dispatch({ type: 'undo' })
      } else if ((key === 'y' || (key === 'z' && event.shiftKey)) && !editable) {
        event.preventDefault()
        if (!ioBusy && !exporting) dispatch({ type: 'redo' })
      } else if (key === 'v' && !editable) {
        event.preventDefault()
        if (!ioBusy && !exporting) void pasteArtwork()
      } else if (key === 's') {
        event.preventDefault()
        if (!ioBusy && !invalid) void saveProject(event.shiftKey)
      } else if (key === 'o') {
        event.preventDefault()
        if (!ioBusy && !exporting) void openProject()
      } else if (key === 'i') {
        event.preventDefault()
        if (!ioBusy && !exporting) void importArtwork()
      } else if (key === 'e') {
        event.preventDefault()
        if (!ioBusy && !exporting && !invalid && total > 0) setExportOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const setOutput = (output: Project['settings']['output']) => updateSettings({ ...project.settings, output })
  function closeTutorial() {
    try { localStorage.setItem('pinit.quick-start.v1', 'seen') } catch {}
    setTutorialOpen(false)
  }

  const artworkLibrary = (
    <ArtworkLibrary
      designs={project.designs}
      selectedId={design?.id}
      sources={sources}
      remainingSlots={remainingSlots}
      variant={workspaceView === 'library' ? 'gallery' : 'tray'}
      disabled={ioBusy || exporting}
      onImport={() => void importArtwork()}
      onManage={() => setWorkspaceView('library')}
      onSelect={selectDesign}
      onRemove={item => void removeDesign(item)}
      onDuplicate={duplicateDesign}
      onSetQuantity={(id, quantity) => dispatch({ type: 'design', id, patch: { quantity } })}
      onApplyFitAll={mode => dispatch({ type: 'applyFitAll', mode })}
      onSetQuantityAll={quantity => dispatch({ type: 'setQuantityAll', quantity })}
      onFillSheet={fillSheets}
      onApplyEdgeFills={() => dispatch({ type: 'applySuggestedFills', fills: suggestedFills })}
      onApplyCurrentFillAll={() => { if (design) dispatch({ type: 'applyFillAll', fill: design.fill }) }}
      currentFill={design?.fill}
    />
  )

  const dockItems: WorkbenchItem[] = [
    { id: 'artwork', label: 'Artwork', kind: 'view', icon: <Icon name="image" size={24} /> },
    { id: 'sheet', label: 'Sheet', kind: 'view', icon: <Icon name="stack" size={24} /> },
    { id: 'library', label: 'Library', kind: 'view', icon: <Icon name="folder" size={24} /> },
    { id: 'help', label: 'Help', kind: 'action', icon: <Icon name="help" size={24} /> },
    { id: 'export', label: 'Export', kind: 'action', icon: <Icon name="download" size={24} />, disabled: ioBusy || exporting || !!invalid || !total },
  ]

  const isExportNotice = notice.startsWith('Export saved:') || notice.startsWith('Calibration sheet saved:')

  return (
    <div
      className="app"
      onPointerDownCapture={() => { document.documentElement.dataset.input = 'pointer' }}
      onKeyDownCapture={() => { document.documentElement.dataset.input = 'keyboard' }}
      onDragEnter={event => {
        if (!event.dataTransfer?.types.includes('Files')) return
        event.preventDefault()
        dragDepth.current++
        setDragActive(true)
      }}
      onDragOver={event => {
        if (!event.dataTransfer?.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={event => {
        if (!event.dataTransfer?.types.includes('Files')) return
        dragDepth.current = Math.max(0, dragDepth.current - 1)
        if (dragDepth.current === 0) setDragActive(false)
      }}
      onDrop={event => {
        if (!event.dataTransfer?.files?.length) { dragDepth.current = 0; setDragActive(false); return }
        event.preventDefault()
        dragDepth.current = 0
        setDragActive(false)
        const paths = [...event.dataTransfer.files].map(file => window.desktop.getPathForFile(file)).filter(Boolean)
        if (paths.length && !ioBusy && !exporting) void importDroppedPaths(paths)
      }}
    >
      <a className="skip-link" href="#artwork-workspace">Skip to artwork workspace</a>

      <header className="topbar">
        <div className="brand" aria-label="dfCuts">
          <span className="brand-symbol"><CutMark /></span>
          <strong>dfCuts</strong>
        </div>
        <div className="project-block">
          <div className="project-name">
            <input name="project-name" aria-label="Project name" title={project.name} autoComplete="off" spellCheck={false} maxLength={200} value={project.name} onChange={event => dispatch({ type: 'name', name: event.target.value, coalesceKey: 'name' })} />
            <Icon name="edit" className="project-edit-icon" size={14} />
          </div>
          <div className="actions file-actions">
            <button className="quiet-button icon-button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo || ioBusy || exporting} onClick={() => dispatch({ type: 'undo' })}>
              <Icon name="undo" size={16} />
            </button>
            <button className="quiet-button icon-button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!canRedo || ioBusy || exporting} onClick={() => dispatch({ type: 'redo' })}>
              <Icon name="redo" size={16} />
            </button>
            <span className="project-save-state" data-state={saveState} role="status" aria-live="polite" aria-atomic="true">
              {saveState === 'saved' ? <Icon name="check" size={14} /> : <i aria-hidden="true" />}
              {saveLabel}
            </span>
            <button className="quiet-button" disabled={ioBusy || exporting} onClick={() => void createProject()}>
              <Icon name="plus" size={16} />New
            </button>
            <button className="quiet-button" disabled={ioBusy || exporting} onClick={() => void openProject()}>
              <Icon name="folder" size={16} />Open
            </button>
            <button disabled={ioBusy || !!invalid} onClick={() => void saveProject()}>
              <Icon name="save" size={16} />Save
            </button>
            <button className="quiet-button" aria-label="Save project as a copy" disabled={ioBusy || !!invalid} onClick={() => void saveProject(true)}>
              Save as
            </button>
          </div>
        </div>
        <button className="export-block" disabled={ioBusy || exporting || !!invalid || !total} onClick={() => setExportOpen(true)}>
          <span>Export sheets</span>
          <Icon name="download" size={24} />
        </button>
      </header>

      <div className="workspace-tools">
        <div className="workspace-title">Print workbench</div>
        <WorkbenchNavigation
          items={dockItems}
          active={workspaceView}
          onSelect={id => {
            if (id === 'export') setExportOpen(true)
            else if (id === 'help') setTutorialOpen(true)
            else setWorkspaceView(id)
          }}
        />
        <span className="workspace-note">{project.designs.length} {project.designs.length === 1 ? 'artwork' : 'artworks'} · {total.toLocaleString()} copies</span>
      </div>

      <div className="status-area">
        {error ? (
          <div className="message error" role="alert">
            <span>{error}</span>
            <button className="text-button" onClick={() => setError('')} aria-label="Dismiss error">Dismiss</button>
          </div>
        ) : null}
        {notice ? (
          <div
            className="message notice"
            role="status"
            onMouseEnter={() => setNoticePaused(true)}
            onMouseLeave={() => setNoticePaused(false)}
            onFocusCapture={() => setNoticePaused(true)}
            onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget)) setNoticePaused(false) }}
          >
            <Icon name="check" size={16} />
            <span>{notice}</span>
            {isExportNotice && canOpenOutput ? (
              <div className="notice-actions">
                <button type="button" className="text-button" onClick={() => void window.desktop.openOutput('folder').catch(e => setError(e.message))}>
                  <Icon name="folder" size={14} />Open folder
                </button>
                <button type="button" className="text-button" onClick={() => void window.desktop.openOutput('file').catch(e => setError(e.message))}>
                  <Icon name="external" size={14} />Open file
                </button>
              </div>
            ) : null}
            <button className="icon-button" onClick={() => { setNotice(''); setNoticePaused(false); setCanOpenOutput(false) }} aria-label="Dismiss notification">
              <Icon name="close" size={15} />
            </button>
          </div>
        ) : null}
        {invalid ? (
          <div className="message error" role="alert">
            <span>{invalid} Last valid preview is retained.</span>
            <button className="text-button" onClick={() => setWorkspaceView('sheet')}>Review settings</button>
          </div>
        ) : null}
      </div>

      <aside className="dock-bay" aria-label="Project artwork">
        <div className="tray-slot">
          {workspaceView === 'artwork' ? (
            <div className="artwork-shelf">{artworkLibrary}</div>
          ) : (
            <div className="tray-summary">
              <span className="summary-symbol"><Icon name="stack" size={24} /></span>
              <strong>{project.designs.length} {project.designs.length === 1 ? 'design' : 'designs'}</strong>
              <span>{total.toLocaleString()} {total === 1 ? 'copy' : 'copies'} to print</span>
              <div className="summary-dimensions">
                <span>{printedSizes.size > 1 ? 'Mixed pin sizes' : printedSizes.size === 1 ? `${[...printedSizes][0]} mm face/cut` : ''}</span>
              </div>
              <button className="text-button" onClick={() => setWorkspaceView('artwork')}>
                <Icon name="left" size={16} />Back to artwork
              </button>
            </div>
          )}
        </div>
      </aside>

      <main className="workspace" id="artwork-workspace" tabIndex={-1} data-view={workspaceView}>
        <div className="studio-zone">
          <section className="editor-panel" aria-label="Artwork editor" hidden={workspaceView !== 'artwork'}>
            <header className="studio-heading">
              <div className="design-heading">
                {design && sources[design.assetId] ? <img className="heading-thumbnail" src={sources[design.assetId]} alt="" /> : <Icon name="image" size={22} />}
                <div>
                  {design ? <h1 title={design.name}>{design.name}</h1> : <h2>Artwork</h2>}
                  <span>{circles.inner} mm face / {circles.outer} mm cut</span>
                </div>
              </div>
              {design ? (
                <div className="studio-actions">
                  <div className="fit-modes" role="group" aria-label="Artwork fit">
                    <button aria-label="Fit within safe circle" aria-pressed={design.fit === 'safe'} disabled={!!invalid} onClick={() => fit('safe')}>Safe</button>
                    <button aria-label="Fit within face circle" aria-pressed={design.fit === 'contain'} disabled={!!invalid} onClick={() => fit('contain')}>Face</button>
                    <button aria-label="Fill face circle" aria-pressed={design.fit === 'fill'} disabled={!!invalid} onClick={() => fit('fill')}>Fill</button>
                    <button aria-label="Fill cut circle (full bleed)" aria-pressed={design.fit === 'bleed'} disabled={!!invalid} onClick={() => fit('bleed')}>Bleed</button>
                  </div>
                  <div className="quick-copies">
                    <NumberField label="Copies" value={design.quantity} onChange={quantity => updateDesign({ quantity })} min={0} max={100000} integer />
                  </div>
                  <button className="adjust-toggle" aria-expanded={adjustmentsOpen} aria-controls="artwork-adjustments" onClick={() => setAdjustmentsOpen(value => !value)}>
                    <Icon name="sliders" size={16} />
                    {adjustmentsOpen ? 'Hide adjustments' : 'Adjust artwork'}
                  </button>
                </div>
              ) : (
                <span className="offline-note"><Icon name="shield" size={16} />Offline workspace</span>
              )}
            </header>

            <div className="editor-layout" data-adjustments={adjustmentsOpen && !!design}>
              <aside id="artwork-adjustments" className="adjustment-drawer" hidden={!adjustmentsOpen || !design} aria-label="Artwork adjustments">
                {design && asset ? (
                  <ArtworkControls
                    design={design}
                    circles={circles}
                    onSizeChange={updateArtworkSize}
                    asset={asset}
                    onChange={updateDesign}
                    onFit={fit}
                    onRelink={() => void relink()}
                    picking={picking}
                    onTogglePick={() => setPicking(previous => !previous)}
                    sourceReady={!!images[design.assetId]}
                    ioBusy={ioBusy}
                  />
                ) : null}
              </aside>

              <div className="stage-surface">
                {design && asset && editorDesign ? (
                  <>
                    <Editor
                      key={design.id + '-' + asset.id}
                      design={editorDesign}
                      asset={asset}
                      image={images[design.assetId]}
                      circles={editorCircles}
                      onChange={updateDesign}
                      guideVisibility={{ ...guides, centerColor: project.settings.output.guides.centerColor }}
                      picking={picking}
                      onPick={pickColor}
                      onCancelPick={cancelPick}
                    />
                    {!sources[design.assetId] ? (
                      <div className="missing-message">
                        Source missing. <button className="text-button" onClick={() => void relink()}>Relink artwork</button>
                      </div>
                    ) : !images[design.assetId] ? (
                      <p className="artwork-loading" role="status">Loading artwork…</p>
                    ) : null}
                  </>
                ) : (
                  <div className="empty-editor">
                    <div className="empty-copy">
                      <CutGeometry />
                      <h1 className="max-w-5xl">Add your artwork.</h1>
                      <p>Bring PNG, JPG, or WebP files — drag and drop, paste, or browse.<br />Position once, then let dfCuts prepare the sheet.</p>
                      <button className="primary" disabled={ioBusy} onClick={() => void importArtwork()}>
                        <Icon name="upload" size={18} />Import first design
                      </button>
                      <button className="text-button empty-help" onClick={() => setTutorialOpen(true)}>
                        Show me how it works<Icon name="right" size={15} />
                      </button>
                      {recentProjects.length ? (
                        <div className="recent-projects" aria-label="Recent projects">
                          <span>Recent projects</span>
                          <ul>
                            {recentProjects.slice(0, 4).map(item => (
                              <li key={item.path}>
                                <button type="button" className="text-button" disabled={ioBusy} title={item.path} onClick={() => void openRecent(item.path)}>
                                  <Icon name="folder" size={14} />
                                  <span>{item.name || 'Untitled project'}</span>
                                  <small>{item.designCount} {item.designCount === 1 ? 'design' : 'designs'}</small>
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <footer className="editor-footer">
              <div className="guide-legend">
                <span>Guides</span>
                <Check label="Cut" checked={guides.outer} onChange={value => setGuides({ ...guides, outer: value })} />
                <Check label="Face" checked={guides.inner} onChange={value => setGuides({ ...guides, inner: value })} />
                <Check label="Safe" checked={guides.safe} onChange={value => setGuides({ ...guides, safe: value })} />
                <Check label="Center" checked={guides.center} onChange={value => setGuides({ ...guides, center: value })} />
                {guides.center ? (
                  <CenterColorField value={project.settings.output.guides.centerColor} onChange={centerColor => {
                    const output = project.settings.output
                    setOutput({ ...output, guides: { ...output.guides, centerColor } })
                  }} />
                ) : null}
              </div>
              {picking ? <p role="status">Click artwork to pick a color.</p> : null}
            </footer>
          </section>

          <section className="sheet-workspace" aria-label="Sheet setup" hidden={workspaceView !== 'sheet'}>
            <header className="mode-heading">
              <div>
                <h1>Sheet setup</h1>
                <p>Dimensions, paper and arrangement.</p>
              </div>
              <Icon name="stack" size={26} />
            </header>
            <Settings
              key={project.id}
              settings={project.settings}
              onChange={updateSettings}
              starterPresets={STARTER_PRESETS}
              savedPresets={savedPresets}
              onSavePreset={savePreset}
              onDeletePreset={deletePreset}
              onExportCalibration={exportCalibration}
              ioBusy={ioBusy}
            />
          </section>

          {workspaceView === 'library' ? (
            <>
              <header className="library-mode-heading">
                <div>
                  <h1>Your artwork</h1>
                  <p>Select a design to edit, or apply batch actions across all pins.</p>
                </div>
                <span className="item-count">{project.designs.length}</span>
              </header>
              <div className="artwork-shelf" data-expanded="true">{artworkLibrary}</div>
            </>
          ) : null}
        </div>

        <section className="preview-panel" aria-label="Sheet preview">
          <header className="preview-heading">
            <h2>Sheet preview</h2>
            <button className="text-button preview-setup" aria-label="Edit sheet settings" onClick={() => setWorkspaceView('sheet')}>
              <Icon name="sliders" size={15} />Setup
            </button>
          </header>
          <div className="preview-paper-label">
            <span>{plan ? plan.width + ' × ' + plan.height + ' mm' : 'No layout'}</span>
            <span><Icon name="check" size={13} />Print at 100%</span>
          </div>
          <div className="paper-stage">
            {spec ? <SheetPreview spec={spec} page={page} images={images} onSelectDesign={selectDesign} /> : <p>Correct the settings to preview sheets.</p>}
          </div>
          <div className="page-nav">
            <button className="icon-button" aria-label="Previous sheet" disabled={!plan || page === 0} onClick={() => setPage(previous => previous - 1)}>
              <Icon name="left" size={18} />
            </button>
            <span className="sheet-counter" role="status" aria-live="polite" aria-atomic="true" aria-label={plan?.sheets.length ? `Sheet ${page + 1} of ${plan.sheets.length}` : 'No sheets yet'}>
              {plan?.sheets.length ? <><strong>{page + 1}</strong><span>/ {plan.sheets.length}</span></> : 'No sheets yet'}
            </span>
            <button className="icon-button" aria-label="Next sheet" disabled={!plan || page >= plan.sheets.length - 1} onClick={() => setPage(previous => previous + 1)}>
              <Icon name="right" size={18} />
            </button>
          </div>
          <footer className="layout-summary">
            <div><strong>{total.toLocaleString()}</strong><span>Total copies</span></div>
            <div><strong>{plan?.variableCapacity ? plan.sheets[page]?.slots.length ?? 0 : plan?.perSheet ?? 0}</strong><span>{plan?.variableCapacity ? 'Copies on this sheet' : 'Copies / sheet'}</span></div>
          </footer>
          <div className="packing-detail">
            <p><span>Layout</span><strong>{plan?.arrangement ?? 'No layout'}</strong></p>
            <p><span title="Margin between the face and cut boundary of the selected artwork">{design ? 'Artwork wrap' : 'Wrap'}</span><strong>{((circles.outer - circles.inner) / 2).toLocaleString(undefined, { maximumFractionDigits: 2 })} mm</strong></p>
            {plan && total > 0 && remainingSlots > 0 && project.designs.length > 0 ? (
              <p className="packing-fill-row">
                <span>Sheet space</span>
                <button type="button" className="text-button" onClick={fillSheets}>
                  Fill {remainingSlots} {remainingSlots === 1 ? 'empty slot' : 'empty slots'}
                </button>
              </p>
            ) : null}
          </div>
        </section>
      </main>

      {dragActive ? (
        <div className="drop-overlay" role="status" aria-live="polite">
          <div className="drop-overlay-card">
            <Icon name="upload" size={28} />
            <strong>Drop PNG, JPG, or WebP artwork</strong>
            <p>Folders and multiple images are imported together.</p>
          </div>
        </div>
      ) : null}

      {tutorialOpen ? <QuickStart hasArtwork={!!project.designs.length} appInfo={appInfo} onClose={closeTutorial} onImport={() => void importArtwork()} /> : null}

      {exporting ? (
        <div className="export-progress">
          <div role="status">
            <strong>Exporting your sheets</strong>
            <p>{progress}</p>
          </div>
          <button disabled={!job.current} onClick={() => void cancelExport()}>Cancel export</button>
        </div>
      ) : null}

      {exportOpen ? (
        <Dialog title="Export sheets" onClose={() => { if (!exporting) setExportOpen(false) }}>
          <p>{total.toLocaleString()} copies across {plan?.sheets.length ?? 0} sheets. A new output folder keeps previous exports intact.</p>
          {invalid || error ? <p role="alert" className="field-error">{invalid || error}</p> : null}
          <ExportOptions
            value={project.settings.output}
            onChange={setOutput}
            cmyk={cmyk}
            lowResCount={lowResCount}
            onProfile={() => void operation(async () => {
              const profile = await window.desktop.importProfile()
              if (profile) setOutput({ ...project.settings.output, profile })
            })}
          />
          <div className="actions dialog-actions">
            <button onClick={() => setExportOpen(false)} disabled={exporting}>Back to workspace</button>
            <button
              className="primary"
              disabled={exporting || ioBusy || !!invalid || (project.settings.output.format === 'pdf' && project.settings.output.color === 'cmyk' && !cmyk)}
              onClick={() => void startExport()}
            >
              Choose folder & export
            </button>
          </div>
        </Dialog>
      ) : null}

      {confirm ? (
        <Confirm
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          onAnswer={value => { confirm.resolve(value); setConfirm(null) }}
        />
      ) : null}

      {closeRequest ? (
        <CloseConfirmation
          name={project.name}
          dirty={dirty}
          exporting={exporting || closeRequest.exporting}
          busy={closeBusy}
          fileBusy={ioBusy}
          saveBlocked={invalid}
          error={closeError}
          onKeepEditing={() => void answerClose('cancel')}
          onDiscard={() => void answerClose('discard')}
          onSave={() => void answerClose('save')}
        />
      ) : null}
    </div>
  )
}
