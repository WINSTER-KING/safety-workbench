import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import type { AppConfig } from '@shared/types'
import { createDefaultConfig } from '@shared/types'

interface ConfigContextValue {
  config: AppConfig
  /** 配置是否已从磁盘读出来 */
  ready: boolean
  /** 改配置。传函数做增量修改，改完会自动落盘。 */
  update: (updater: (prev: AppConfig) => AppConfig) => void
  /** 立刻落盘（离开设置页、点保存按钮时用） */
  flush: () => Promise<void>
  /** 丢弃本地状态，重新从磁盘读一遍（恢复预置数据之后用） */
  reload: () => Promise<void>
}

const ConfigContext = createContext<ConfigContextValue | null>(null)

/** 连续修改时合并写入，避免每敲一个字就写一次磁盘 */
const SAVE_DEBOUNCE_MS = 400

export function ConfigProvider({ children }: { children: ReactNode }): ReactNode {
  const [config, setConfig] = useState<AppConfig>(createDefaultConfig)
  const [ready, setReady] = useState(false)
  const pending = useRef<AppConfig | null>(null)
  const timer = useRef<number | null>(null)

  useEffect(() => {
    let alive = true
    void window.api.config.get().then((loaded) => {
      if (!alive) return
      setConfig(loaded)
      setReady(true)
    })
    return () => {
      alive = false
    }
  }, [])

  // 主进程发现磁盘上的配置被外部改过（脚本写入了新数据、或者在别的窗口改过）
  // 会推过来。这时候把界面刷新跟上，免得显示的还是旧内容。
  useEffect(() => {
    return window.api.config.onChanged((loaded) => {
      // 本地还有没落盘的改动时不要覆盖——那会把用户刚敲进去的东西冲掉
      if (pending.current) return
      setConfig(loaded)
    })
  }, [])

  const flush = useCallback(async (): Promise<void> => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    const next = pending.current
    if (!next) return
    pending.current = null
    await window.api.config.save(next)
  }, [])

  const update = useCallback(
    (updater: (prev: AppConfig) => AppConfig): void => {
      setConfig((prev) => {
        const next = updater(prev)
        pending.current = next
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          timer.current = null
          const queued = pending.current
          if (!queued) return
          pending.current = null
          void window.api.config.save(queued)
        }, SAVE_DEBOUNCE_MS)
        return next
      })
    },
    []
  )

  // 关窗前把还没落盘的改动写掉
  useEffect(() => {
    const onBeforeUnload = (): void => {
      const queued = pending.current
      if (!queued) return
      pending.current = null
      void window.api.config.save(queued)
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  /** 丢弃本地状态，重新从磁盘读一遍 */
  const reload = useCallback(async (): Promise<void> => {
    pending.current = null
    const loaded = await window.api.config.get()
    setConfig(loaded)
    setReady(true)
  }, [])

  const value = useMemo<ConfigContextValue>(
    () => ({ config, ready, update, flush, reload }),
    [config, ready, update, flush, reload]
  )

  return <ConfigContext.Provider value={value}>{children}</ConfigContext.Provider>
}

export function useConfig(): ConfigContextValue {
  const ctx = useContext(ConfigContext)
  if (!ctx) throw new Error('useConfig 必须在 ConfigProvider 内使用')
  return ctx
}
