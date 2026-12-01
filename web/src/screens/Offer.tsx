import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiErr, dayLabel, WSTATUS, type Offer as O } from '../api'
import { Icon } from '../icons'
import { back, ErrorBox, fmt, nav, Skeleton, SubBar, toast, useRemain } from '../ui'

/* 빈자리 제안 진행: 남은 시간 링 + 보낸 문구 + 손님 답(직원이 대신 누름) + 다음 대기자 */
export default function Offer({ id }: { id: number }) {
  const [o, setO] = useState<O | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { setErr(null); api.offer(id).then(r => setO(r.data)).catch(e => setErr((e as Error).message)) }, [id])
  useEffect(load, [load])
  const remain = useRemain(o?.status === 'offered' ? o.offerExpiresAt : null)
  const reloaded = useRef(false)
  useEffect(() => { if (remain === 0 && !reloaded.current) { reloaded.current = true; setTimeout(load, 1500) } }, [remain, load])

  async function answer(kind: 'accept' | 'decline') {
    setBusy(true)
    try {
      if (kind === 'accept') {
        const r = await api.accept(id)
        toast(`${r.data.customerName}님 예약 확정! 빈자리를 채웠어요`)
        if (r.meta.appointmentId) { nav(`appts/${r.meta.appointmentId}`); return }
      } else {
        const r = await api.decline(id)
        if (r.meta.offer) { toast(`거절 → ${r.meta.offer.customerName}님에게 제안했어요`); nav(`wait/offer/${r.meta.offer.id}`); return }
        toast('거절 · 남은 대기자가 없어 빈 시간으로 남아요')
      }
      load()
    } catch (e) { toast((e as ApiErr).message); load() } finally { setBusy(false) }
  }

  const bar = <SubBar title="빈자리 제안" onBack={() => back('wait')} />
  if (err) return <>{bar}<ErrorBox msg={err} onRetry={load} /></>
  if (!o) return <>{bar}<Skeleton n={2} /></>
  const slot = o.offeredSlot || o.slotAt
  const l = dayLabel(slot.slice(0, 10))
  const total = o.offerValidMinutes * 60
  const C = 2 * Math.PI * 70
  const live = o.status === 'offered' && remain !== 0

  return (
    <>
      {bar}
      <div className="card center">
        <p className="muted">{l.md}({l.wd}) {slot.slice(11)}{o.offeredStaff ? ` · ${o.offeredStaff} ${o.staffLabel}` : ''} 자리</p>
        {o.status === 'offered' ? (
          <div className="ring" role="timer" aria-label={`남은 시간 ${fmt(remain ?? 0)}`}>
            <svg viewBox="0 0 160 160" width="160" height="160" aria-hidden="true">
              <circle cx="80" cy="80" r="70" stroke="var(--canvas)" strokeWidth="10" fill="none" />
              <circle cx="80" cy="80" r="70" stroke={remain !== null && remain < 60 ? 'var(--danger)' : 'var(--warning)'} strokeWidth="10" fill="none" strokeLinecap="round"
                strokeDasharray={C} strokeDashoffset={C * (1 - (remain ?? 0) / total)} transform="rotate(-90 80 80)" />
            </svg>
            <div className="rc"><b>{fmt(remain ?? 0)}</b><span>남음 · {o.offerExpiresAt?.slice(11, 16)}까지</span></div>
          </div>
        ) : <div style={{ margin: '18px 0' }}><span className={`badge ${WSTATUS[o.status].cls}`}>{WSTATUS[o.status].label}</span></div>}
        <b className="who">{o.customerName}</b><p className="muted">{o.phoneMasked}{o.service ? ` · ${o.service}` : ''} · 원하는 시간 {o.timeFrom}~{o.timeTo}</p>
      </div>

      {o.message && <>
        <h2 className="sec">보낼 문자 <small>(실제 발송 없음)</small></h2>
        <div className="bubble">{o.message}</div>
      </>}

      {live && <>
        <p className="caption">손님이 전화·문자로 답하면 대신 눌러 주세요</p>
        <div className="row2">
          <button className="btn dan" disabled={busy} onClick={() => answer('decline')}>거절 (2)</button>
          <button className="btn pri" disabled={busy} onClick={() => answer('accept')}><Icon name="check" />수락 (1)</button>
        </div>
      </>}

      <h2 className="sec">다음 대기자</h2>
      <div className="card">
        {o.next.length === 0 ? <p className="muted">이 자리에 맞는 다음 대기자가 없어요</p> : o.next.map(n => (
          <div key={n.id} className="wrow"><span className="no">{n.order}</span><div className="nm"><b>{n.customerName}</b><p>{n.timeFrom}~{n.timeTo} · {n.staff || '아무나'}</p></div><span className="badge s-booked">대기</span></div>
        ))}
      </div>
    </>
  )
}
