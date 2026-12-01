import { useEffect, useState } from 'react'
import { api, dayLabel, type Appt } from '../api'
import { Icon } from '../icons'
import { back, Badge, ErrorBox, nav, Skeleton, SubBar, toast } from '../ui'

/* UI-03 예약 상세 — 상태 변경 버튼은 4단계에서 연결 */
export default function AppointmentDetail({ id }: { id: number }) {
  const [a, setA] = useState<Appt | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = () => { setErr(null); api.get(id).then(r => setA(r.data)).catch(e => setErr((e as Error).message)) }
  useEffect(load, [id])

  const bar = <SubBar title="예약 상세" onBack={() => back('appts')}
    right={a && ['booked', 'confirmed'].includes(a.status) ? <button className="ibtn" onClick={() => nav(`appts/${id}/edit`)} aria-label="수정"><Icon name="edit" /></button> : undefined} />
  if (err) return <>{bar}<ErrorBox msg={err} onRetry={load} /></>
  if (!a) return <>{bar}<Skeleton n={2} /></>

  const l = dayLabel(a.slotAt.slice(0, 10))
  const tel = a.phone?.replace(/-/g, '')
  return (
    <>
      {bar}
      <div className="card">
        <div className="dhead"><div><b>{a.customerName}</b>{a.phone && <a href={`tel:${tel}`} className="tel"><Icon name="phone" />{a.phone}</a>}</div><Badge s={a.status} /></div>
        <div className="row"><span>예약일시</span><b>{l.md}({l.wd}) {a.slotAt.slice(11)}</b></div>
        <div className="row"><span>메모</span><b>{a.note || '없음'}</b></div>
        <div className="row"><span>등록</span><b>{a.createdAt.replace('T', ' ').slice(0, 16)}</b></div>
        <div className="row"><span>수정</span><b>{a.updatedAt.replace('T', ' ').slice(0, 16)}</b></div>
      </div>

      <h2 className="sec">알림 기록</h2>
      <div className="card">
        {(a.reminders?.length ?? 0) === 0
          ? <p className="muted">아직 보낸 알림이 없어요. 예약 24시간·2시간 전에 알림 대상이 됩니다 (6단계 알림 센터).</p>
          : a.reminders!.map(r => <div key={r.hours} className="row"><span>{r.hours}시간 전 알림</span><b>{r.sentAt.replace('T', ' ').slice(0, 16)}</b></div>)}
      </div>

      {['booked', 'confirmed'].includes(a.status) && (
        <div className="dock">
          <button className="btn dan" onClick={() => toast('취소는 4단계에서 연결돼요')}>취소</button>
          <button className="btn ghost" onClick={() => toast('예약 확인은 4단계에서 연결돼요')}>확인</button>
          <button className="btn pri" onClick={() => toast('방문완료는 4단계에서 연결돼요')}>방문완료</button>
        </div>
      )}
      <p className="note">상태 변경(확인·취소·방문완료)은 4단계에서 동작합니다</p>
    </>
  )
}
