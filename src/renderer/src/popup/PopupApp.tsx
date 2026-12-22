import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DueReminder, PopupPayload } from '@shared/reminder'
import './popup.css'

/** 稍后提醒的档位，和旧工具一致（固定几档，不让自由输入） */
const SNOOZE_OPTIONS = [
  { minutes: 5, label: '5 分钟' },
  { minutes: 10, label: '10 分钟' },
  { minutes: 30, label: '30 分钟' },
  { minutes: 60, label: '1 小时' }
]

/**
 * 提示音。
 *
 * 用 Web Audio 现场合成一个上行双音，不引任何音频文件或依赖——
 * 运行时要完全离线，也不该为了"叮"一声多带一个资源文件。
 */
function playChime(): void {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctor) return
    const ctx = new Ctor()
    const now = ctx.currentTime
    // G5 → C6，和旧工具的提示音一致（短促上行，不刺耳）
    const tones = [
      { freq: 784.0, start: 0, dur: 0.11 },
      { freq: 1046.5, start: 0.12, dur: 0.2 }
    ]
    for (const t of tones) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = t.freq
      // 两端淡入淡出，否则起止会有"啪"的爆音
      const peak = 0.16
      gain.gain.setValueAtTime(0, now + t.start)
      gain.gain.linearRampToValueAtTime(peak, now + t.start + 0.012)
      gain.gain.setValueAtTime(peak, now + t.start + t.dur - 0.02)
      gain.gain.linearRampToValueAtTime(0, now + t.start + t.dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + t.start)
      osc.stop(now + t.start + t.dur + 0.02)
    }
    setTimeout(() => void ctx.close(), 800)
  } catch {
    /* 播放失败不该影响弹窗显示 */
  }
}

function parseHash(): { id: string; kind: string } {
  const h = window.location.hash.replace(/^#/, '')
  const q = h.includes('?') ? h.slice(h.indexOf('?') + 1) : ''
  const params = new URLSearchParams(q)
  return { id: params.get('id') ?? '', kind: params.get('kind') ?? 'single' }
}

function timeText(iso: string): string {
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 距整改期限的说法 */
function dueText(days: number): string {
  if (days === 0) return '今天到期'
  if (days > 0) return `还有 ${days} 天到期`
  return `已过期 ${-days} 天`
}

export default function PopupApp(): ReactNode {
  const { id, kind } = useMemo(parseHash, [])
  const [payload, setPayload] = useState<PopupPayload | null>(null)
  const [snoozeOpen, setSnoozeOpen] = useState(false)

  useEffect(() => {
    void window.api.popup.data(id).then(setPayload)
  }, [id])

  // 有内容了再响，避免空白的时候先响一声
  useEffect(() => {
    if (!payload) return
    if (kind === 'summary') return
    playChime()
  }, [payload, kind])

  const act = (action: string, value?: unknown): void => {
    void window.api.popup.action(id, action, value)
  }

  if (!payload) return <div className="pop p5" />

  const reminders = payload.reminders ?? []

  // ---------------------------------------------------------------- 汇总弹窗
  if (payload.kind === 'summary' && payload.summary) {
    const s = payload.summary
    return (
      <div className="pop p5">
        <div className="pop-head">
          <span className="pop-badge pop-badge-info">今日提醒</span>
        </div>
        <div className="pop-title">
          今天 {s.todayCount} 条 · 未来 7 天 {s.weekCount} 条
        </div>
        <div className="pop-body scroll-thin">
          {s.empty ? (
            <div className="pop-empty">今天没有安排。</div>
          ) : (
            <ul className="pop-list">
              {s.todayItems.slice(0, 6).map((t, i) => (
                <li key={i} className="pop-list-item">
                  <span className="pop-time">{t.time}</span>
                  <span className="pop-item-title">{t.title}</span>
                </li>
              ))}
            </ul>
          )}
          {s.todayItems.length > 6 ? (
            <div className="pop-more">…… 另有 {s.todayItems.length - 6} 条，详见主窗口</div>
          ) : null}
        </div>
        <div className="pop-foot">
          <button type="button" className="pop-btn pop-btn-primary" onClick={() => act('close')}>
            知道了
          </button>
        </div>
      </div>
    )
  }

  // ---------------------------------------------------------------- 折叠弹窗
  if (payload.kind === 'batch') {
    return (
      <div className="pop p5">
        <div className="pop-head">
          <span className="pop-badge pop-badge-warn">{reminders.length} 条提醒已到点</span>
        </div>
        <div className="pop-hint">
          可能是电脑休眠或关机期间积压的提醒。超过两分钟的不会重复弹，已记在「提醒中心」里。
        </div>
        <div className="pop-body scroll-thin">
          <ul className="pop-list">
            {reminders.slice(0, 8).map((r, i) => (
              <li key={i} className="pop-list-item">
                <span className="pop-time">{timeText(r.anchor)}</span>
                <span className="pop-item-title">{r.title}</span>
              </li>
            ))}
          </ul>
          {reminders.length > 8 ? (
            <div className="pop-more">…… 另有 {reminders.length - 8} 条，详见主窗口</div>
          ) : null}
        </div>
        <div className="pop-foot">
          <button type="button" className="pop-btn pop-btn-primary" onClick={() => act('close')}>
            知道了
          </button>
        </div>
      </div>
    )
  }

  // ---------------------------------------------------------------- 单条弹窗
  const r: DueReminder | undefined = reminders[0]
  if (!r) return <div className="pop p5" />

  return (
    <div className="pop p5">
      <div className="pop-head">
        <span className="pop-badge pop-badge-info">{r.advanceLabel}</span>
        <span className="pop-due">{dueText(r.daysLeft)}</span>
      </div>

      <div className="pop-title">{r.title}</div>

      <div className="pop-meta">
        <span>整改期限 {timeText(r.anchor)}</span>
        {r.note ? <span>整改人 {r.note}</span> : null}
      </div>

      {r.extra.length > 0 ? (
        <div className="pop-extra scroll-thin">
          {r.extra.slice(0, 4).map((e) => (
            <span key={e.label} className="pop-chip">
              {e.label}：{e.value}
            </span>
          ))}
        </div>
      ) : null}

      <div className="pop-foot">
        <div className="pop-snooze">
          <button
            type="button"
            className="pop-btn"
            onClick={() => setSnoozeOpen((v) => !v)}
          >
            稍后提醒 ▾
          </button>
          {snoozeOpen ? (
            <div className="pop-snooze-menu">
              {SNOOZE_OPTIONS.map((o) => (
                <button
                  key={o.minutes}
                  type="button"
                  className="pop-snooze-item"
                  onClick={() => act('snooze', o.minutes)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        <button type="button" className="pop-btn" onClick={() => act('close')}>
          知道了
        </button>
        <button type="button" className="pop-btn pop-btn-primary" onClick={() => act('done')}>
          标记已处理
        </button>
      </div>
    </div>
  )
}
