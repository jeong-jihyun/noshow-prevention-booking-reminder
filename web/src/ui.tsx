import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { STATUS, type Status } from './api'

/* 화면 이동: #탭/하위경로 (예: #appts/new, #appts/12, #appts/12/edit) */
export const nav = (path: string) => { location.hash = path }
export const back = (fallback: string) => { if (history.length > 1) history.back(); else nav(fallback) }

/* 토스트: 어디서든 toast('메시지') */
export function toast(msg: string) { window.dispatchEvent(new CustomEvent('toast', { detail: msg })) }
export function Toaster() {
  const [m, setM] = useState<string | null>(null)
  useEffect(() => {
    let t: number | undefined
    const on = (e: Event) => { setM((e as CustomEvent).detail); clearTimeout(t); t = window.setTimeout(() => setM(null), 2600) }
    window.addEventListener('toast', on)
    return () => window.removeEventListener('toast', on)
  }, [])
  return <div className={`toast ${m ? 'on' : ''}`} role="status" aria-live="polite">{m}</div>
}

export function Badge({ s }: { s: Status }) { return <span className={`badge ${STATUS[s].cls}`}>{STATUS[s].label}</span> }

export function SubBar({ title, onBack, right }: { title: string; onBack: () => void; right?: ReactNode }) {
  return (
    <header className="topbar sub">
      <button className="ibtn" onClick={onBack} aria-label="뒤로">{Icon({ name: 'back' })}</button>
      <h1>{title}</h1>{right}
    </header>
  )
}

export function Skeleton({ n = 3 }: { n?: number }) {
  return <>{Array.from({ length: n }, (_, i) => <div key={i} className="card skel" aria-hidden="true" />)}</>
}

export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="card errbox" role="alert">
      <b>불러오지 못했어요</b><p>{msg}</p>
      {onRetry && <button className="btn sec2" onClick={onRetry}><Icon name="refresh" />다시 시도</button>}
    </div>
  )
}

/* 바텀시트: 되돌리기 어려운 동작(취소·노쇼)만 한 번 더 확인 (docs 디자인 시스템 6장) */
export function Sheet({ open, onClose, children, label }: { open: boolean; onClose: () => void; children: ReactNode; label: string }) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  // 화면 전환 애니메이션 안에 갇히지 않게 body 바로 아래에 그린다 (+ 버튼 위로 올라오게)
  return createPortal(
    <>
      <div className={`dim ${open ? 'on' : ''}`} onClick={onClose} aria-hidden="true" />
      <div className={`sheet ${open ? 'on' : ''}`} role="dialog" aria-modal="true" aria-label={label} aria-hidden={!open}>
        <div className="handle" />{open && children}
      </div>
    </>, document.body)
}

/** 만료 시각(한국 시간 'YYYY-MM-DD HH:MM:SS')까지 남은 초. 1초마다 갱신 */
export function useRemain(expires: string | null) {
  const calc = useCallback(() => {
    if (!expires) return null
    const t = Date.parse(expires.replace(' ', 'T') + '+09:00')
    return Math.max(0, Math.round((t - Date.now()) / 1000))
  }, [expires])
  const [r, setR] = useState(calc)
  useEffect(() => { setR(calc()); if (!expires) return; const t = setInterval(() => setR(calc()), 1000); return () => clearInterval(t) }, [calc, expires])
  return r
}

/** 남은 시간 표시: '14분 05초' (시계 시각 14:05 와 헷갈리지 않게) */
export const fmt = (s: number) => `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초`
