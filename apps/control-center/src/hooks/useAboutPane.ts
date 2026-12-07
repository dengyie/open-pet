import { useCallback, useEffect, useRef, useState } from 'react'
import { aboutApi, resolveAboutUpdateJob } from '../features/about/api.ts'
import { useJob } from './useJob.ts'
import { cloneAboutInfo, cloneUpdateCheck, defaultAboutInfo, defaultUpdateCheck } from '../lib/defaults.ts'
import { messageFromError } from '../lib/errors.ts'
import type { AboutInfoViewState, UpdateCheckViewState } from '@openpet/shared/src/openpet-contracts.ts'
import type { AboutPaneProps } from '../panes/AboutPane.tsx'

export function useAboutPane() {
  const [loading, setLoading] = useState(true)
  const [checking, setChecking] = useState(false)
  const [aboutInfo, setAboutInfo] = useState<AboutInfoViewState>(defaultAboutInfo)
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckViewState>(defaultUpdateCheck)
  const [status, setStatus] = useState('')
  const [updateJobId, setUpdateJobId] = useState<string | null>(null)
  const { job: updateJob } = useJob(updateJobId)
  const mountedRef = useRef(true)
  const checkingRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const applyUpdateResult = useCallback((raw: UpdateCheckViewState) => {
    if (!mountedRef.current) return
    const result = cloneUpdateCheck(raw)
    setUpdateCheck(result)
    if (result.status === 'ok') {
      setStatus(result.updateAvailable ? '发现新版本' : '当前已是最新版本')
    } else {
      setStatus(result.message || '更新检查不可用')
    }
  }, [])

  useEffect(() => {
    let mounted = true
    aboutApi.info().then((info) => {
      if (!mounted || !mountedRef.current) return
      setAboutInfo(cloneAboutInfo(info))
      setLoading(false)
    }).catch((error: unknown) => {
      if (!mounted || !mountedRef.current) return
      setStatus(messageFromError(error, 'About 信息加载失败'))
      setLoading(false)
    })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (!checking || !updateJobId || !updateJob || updateJob.jobId !== updateJobId) return
    const resolved = resolveAboutUpdateJob(updateJob)
    if (resolved.kind === 'pending') return
    checkingRef.current = false
    if (!mountedRef.current) return
    if (resolved.kind === 'succeeded') applyUpdateResult(resolved.result)
    else setStatus(resolved.message)
    setChecking(false)
    setUpdateJobId(null)
  }, [applyUpdateResult, checking, updateJob, updateJobId])

  const onCheckUpdates = async () => {
    if (checkingRef.current) return
    checkingRef.current = true
    let handedOffToJob = false
    if (mountedRef.current) {
      setChecking(true)
      setStatus('')
      setUpdateJobId(null)
    }
    try {
      const started = await aboutApi.checkUpdates()
      if (!mountedRef.current) return
      if ('result' in started) {
        applyUpdateResult(started.result)
        setChecking(false)
      } else {
        handedOffToJob = true
        setUpdateJobId(started.jobId)
      }
    } catch (error) {
      if (!mountedRef.current) return
      setStatus(messageFromError(error, '更新检查失败'))
      setChecking(false)
    } finally {
      if (!handedOffToJob) {
        checkingRef.current = false
      }
    }
  }

  const paneProps = {
    aboutInfo,
    updateCheck,
    status,
    checking,
    onCheckUpdates
  } satisfies AboutPaneProps

  return { loading, paneProps }
}
