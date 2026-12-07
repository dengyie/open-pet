import { useCallback, useEffect, useRef, useState } from 'react'
import { catalogApi, resolveCatalogInstallJob } from '../features/catalog/api.ts'
import { cloneCatalog, defaultCatalog } from '../lib/defaults.ts'
import { messageFromError } from '../lib/errors.ts'
import { useJob } from './useJob.ts'
import { useSse } from './useSse.ts'
import type {
  CatalogBlocklistEntry,
  CatalogInstallSelection,
  CatalogItemKind,
  CatalogState
} from '@openpet/shared/src/openpet-contracts.ts'
import type { CatalogPaneProps } from '../panes/CatalogPane.tsx'

export function useCatalogPane() {
  const [loading, setLoading] = useState(true)
  const [catalog, setCatalog] = useState<CatalogState>(defaultCatalog)
  const [status, setStatus] = useState('')
  const [preparing, setPreparing] = useState('')
  const [installing, setInstalling] = useState(false)
  const [installJobId, setInstallJobId] = useState<string | null>(null)
  const [selection, setSelection] = useState<CatalogInstallSelection | null>(null)
  const [blocklistDraft, setBlocklistDraft] = useState<CatalogBlocklistEntry>({ type: 'pluginId', value: '' })
  const { job: installJob } = useJob(installJobId)
  const catalogEvents = useSse(['catalog'])
  const mountedRef = useRef(true)
  const lastCatalogEventIdRef = useRef<string | null>(null)
  const catalogRefreshSequenceRef = useRef(0)
  const preparingRef = useRef(false)
  const installingRef = useRef(false)
  const clearingSelectionRef = useRef(false)
  const blocklistMutatingRef = useRef(false)
  const refreshingRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const commitCatalog = useCallback((nextCatalog: CatalogState) => {
    if (!mountedRef.current) return
    catalogRefreshSequenceRef.current += 1
    setCatalog(cloneCatalog(nextCatalog))
  }, [])

  const refreshCatalog = useCallback(async () => {
    const sequence = ++catalogRefreshSequenceRef.current
    const nextCatalog = cloneCatalog(await catalogApi.list())
    if (mountedRef.current && sequence === catalogRefreshSequenceRef.current) setCatalog(nextCatalog)
    return nextCatalog
  }, [])

  useEffect(() => {
    let mounted = true
    refreshCatalog().then(() => {
      if (mounted && mountedRef.current) setLoading(false)
    }).catch((error) => {
      if (!mounted || !mountedRef.current) return
      setStatus(messageFromError(error, 'Catalog 加载失败'))
      setLoading(false)
    })
    return () => { mounted = false }
  }, [refreshCatalog])

  useEffect(() => {
    if (catalogEvents.lastEventName !== 'catalog.refreshed' || !catalogEvents.lastEventId) return
    if (catalogEvents.lastEventId === lastCatalogEventIdRef.current) return
    lastCatalogEventIdRef.current = catalogEvents.lastEventId
    let mounted = true
    refreshCatalog().catch((error) => {
      if (mounted && mountedRef.current) setStatus(messageFromError(error, 'Catalog 事件刷新失败'))
    })
    return () => { mounted = false }
  }, [catalogEvents.lastEventId, catalogEvents.lastEventName, refreshCatalog])

  useEffect(() => {
    if (!installing || !installJobId || !installJob || installJob.jobId !== installJobId) return
    const resolved = resolveCatalogInstallJob(installJob)
    if (resolved.kind === 'pending') return
    installingRef.current = false
    if (!mountedRef.current) return
    if (resolved.kind === 'succeeded') {
      commitCatalog(resolved.result.catalog)
      setSelection(null)
      setStatus(selection?.kind === 'pet-pack' ? 'Pet pack 已安装' : '插件已安装，默认保持停用')
    } else {
      setStatus(resolved.message)
      void refreshCatalog().catch(() => {})
    }
    setInstalling(false)
    setInstallJobId(null)
  }, [commitCatalog, installJob, installJobId, installing, refreshCatalog, selection?.kind])

  const onPrepareInstall = async (kind: CatalogItemKind, itemId: string) => {
    if (installing || preparing) return
    if (installingRef.current || preparingRef.current || clearingSelectionRef.current) return
    preparingRef.current = true
    const key = `${kind}:${itemId}`
    if (mountedRef.current) {
      setPreparing(key)
      setStatus('')
    }
    try {
      if (selection?.selectionId) await catalogApi.clearSelection(selection.selectionId)
      const nextSelection = await catalogApi.prepare({ kind, itemId })
      if (!mountedRef.current) return
      setSelection(nextSelection)
      setStatus(kind === 'plugin' ? '插件包已下载并进入安装审查' : 'Pet pack 已下载并通过检查')
    } catch (error) {
      if (mountedRef.current) {
        setStatus(messageFromError(error, 'Catalog 安装准备失败'))
      }
      await refreshCatalog().catch(() => {})
    } finally {
      preparingRef.current = false
      if (mountedRef.current) setPreparing('')
    }
  }

  const onClearSelection = async () => {
    if (installing) return
    if (installingRef.current || clearingSelectionRef.current) return
    clearingSelectionRef.current = true
    try {
      if (selection?.selectionId) await catalogApi.clearSelection(selection.selectionId)
    } catch (_) {}
    finally {
      clearingSelectionRef.current = false
      if (mountedRef.current) setSelection(null)
    }
  }

  const onInstallSelection = async () => {
    if (!selection?.selectionId) return
    if (installingRef.current || preparingRef.current || clearingSelectionRef.current) return
    const selected = selection
    installingRef.current = true
    let handedOffToJob = false
    if (mountedRef.current) {
      setInstalling(true)
      setInstallJobId(null)
      setStatus('')
    }
    try {
      const started = await catalogApi.install(selected.selectionId)
      if (!mountedRef.current) return
      if ('result' in started) {
        commitCatalog(started.result.catalog)
        setSelection(null)
        setStatus(selected.kind === 'plugin' ? '插件已安装，默认保持停用' : 'Pet pack 已安装')
        setInstalling(false)
      } else {
        handedOffToJob = true
        setInstallJobId(started.jobId)
        setStatus('Catalog 安装任务已提交')
      }
    } catch (error) {
      if (mountedRef.current) {
        setStatus(messageFromError(error, 'Catalog 安装失败'))
      }
      await refreshCatalog().catch(() => {})
      if (mountedRef.current) {
        setInstalling(false)
      }
    } finally {
      if (!handedOffToJob) {
        installingRef.current = false
      }
    }
  }

  const onAddBlocklistEntry = async () => {
    if (installing || preparing) return
    if (installingRef.current || preparingRef.current || blocklistMutatingRef.current) return
    blocklistMutatingRef.current = true
    if (mountedRef.current) setStatus('')
    try {
      const result = await catalogApi.addBlocklistEntry(blocklistDraft)
      if (!mountedRef.current) return
      commitCatalog(result.catalog)
      setBlocklistDraft({ ...blocklistDraft, value: '' })
      setStatus('Blocklist 已更新')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Blocklist 更新失败'))
    } finally {
      blocklistMutatingRef.current = false
    }
  }

  const onRemoveBlocklistEntry = async (type: CatalogBlocklistEntry['type'], value: string) => {
    if (installing || preparing) return
    if (installingRef.current || preparingRef.current || blocklistMutatingRef.current) return
    blocklistMutatingRef.current = true
    if (mountedRef.current) setStatus('')
    try {
      const result = await catalogApi.removeBlocklistEntry({ type, value })
      if (!mountedRef.current) return
      commitCatalog(result.catalog)
      setStatus('Blocklist 已移除')
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, 'Blocklist 移除失败'))
    } finally {
      blocklistMutatingRef.current = false
    }
  }

  const onRefreshCatalog = useCallback(async () => {
    if (refreshingRef.current || installingRef.current || preparingRef.current) return catalog
    refreshingRef.current = true
    try {
      return await refreshCatalog()
    } finally {
      refreshingRef.current = false
    }
  }, [catalog, refreshCatalog])

  const paneProps = {
    catalog,
    status,
    preparing,
    installing,
    selection,
    blocklistDraft,
    onPrepareInstall,
    onClearSelection,
    onInstallSelection,
    onChangeBlocklistDraft: (draft: CatalogBlocklistEntry) => {
      if (mountedRef.current) setBlocklistDraft(draft)
    },
    onAddBlocklistEntry,
    onRemoveBlocklistEntry,
    onRefreshCatalog
  } satisfies CatalogPaneProps

  return { loading, paneProps }
}
