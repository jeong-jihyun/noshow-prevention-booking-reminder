import { useCallback, useEffect, useState } from 'react'
import { api, ApiErr, dayLabel, nowSlot, type Appt } from '../api'
import { Icon } from '../icons'
import { back, Badge, ErrorBox, nav, Sheet, Skeleton, SubBar, toast } from '../ui'
import { useShop } from '../shop'

/* UI-03 예약 상세 + 4단계 상태 처리
   확인대기: 취소 · 확인 · 방문완료 / 예약확정: 취소 · 방문완료
   시간이 지난 예약: 노쇼 · 방문완료 / 노쇼: 방문완료로 되돌리기 */
const REASONS = ['손님 요청', '연락 안 됨', '매장 사정', '중복 예약']

export default function AppointmentDetail({ id }: { id: number }) {
  const { shops } = useShop()
  const [a, setA] = useState<Appt | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [sheet, setSheet] = useState<null | 'cancel' | 'noshow'>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => { setErr(null); api.get(id).then(r => setA(r.data)).catch(e => setErr((e as Error).message)) }, [id])
  useEffect(load, [load])
  const close = useCallback(() => setSheet(null), [])

  async function run(fn: () => Promise<{ data: Appt; meta?: { offer?: { id: number; customerName: string } | null } }>, ok: string) {
    setBusy(true)
    try {
      const r = await fn()
      if (r.meta?.offer) { setSheet(null); toast(`${ok} · ${r.meta.offer.customerName}님에게 빈자리를 제안했어요`); nav(`wait/offer/${r.meta.offer.id}`); return }
      setA(prev => ({ ...r.data, reminders: prev?.reminders }))
      setSheet(null); toast(ok)
    } catch (e) {
      toast((e as ApiErr).message); load()
    } finally { setBusy(false) }
  }

  const bar = <SubBar title="예약 상세" onBack={() => back('appts')}
    right={a && ['booked', 'confirmed'].includes(a.status) ? <button className="ibtn" onClick={() => nav(`appts/${id}/edit`)} aria-label="수정"><Icon name="edit" /></button> : undefined} />
  if (err) return <>{bar}<ErrorBox msg={err} onRetry={load} /></>
  if (!a) return <>{bar}<Skeleton n={2} /></>

  const l = dayLabel(a.slotAt.slice(0, 10))
  const tel = a.phone?.replace(/-/g, '')
  const past = a.slotAt <= nowSlot()
  const active = a.status === 'booked' || a.status === 'confirmed'

  return (
    <>
      {bar}
      <div className="card">
        <div className="dhead"><div><button className="namelink" onClick={() => a.phone && nav(`appts/customers/${a.phone.replace(/-/g, '')}`)}>{a.customerName}<Icon name="chev" /></button>{a.phone && <a href={`tel:${tel}`} className="tel"><Icon name="phone" />{a.phone}</a>}</div><Badge s={a.status} /></div>
        <div className="row"><span>예약일시</span><b>{l.md}({l.wd}) {a.slotAt.slice(11)}{past && active ? ' · 시간 지남' : ''}</b></div>
        {(() => { const sh = shops.find(x => x.id === a.shopId); return <>
          <div className="row"><span>매장</span><b>{sh?.name ?? '-'}</b></div>
          {a.service && <div className="row"><span>{sh?.serviceLabel ?? '항목'}</span><b>{a.service}</b></div>}
          {a.staff && <div className="row"><span>{sh?.staffLabel ?? '담당'}</span><b>{a.staff}</b></div>}
        </> })()}
        <div className="row"><span>메모</span><b>{a.note || '없음'}</b></div>
        {a.status === 'cancelled' && <div className="row"><span>취소 사유</span><b>{a.cancelReason || '사유 없음'}</b></div>}
        <div className="row"><span>등록</span><b>{a.createdAt.replace('T', ' ').slice(0, 16)}</b></div>
        <div className="row"><span>최근 변경</span><b>{a.updatedAt.replace('T', ' ').slice(0, 16)}</b></div>
      </div>

      <h2 className="sec">알림 기록</h2>
      <div className="card">
        {(a.reminders?.length ?? 0) === 0
          ? <p className="muted">아직 보낸 알림이 없어요. 예약 24시간·2시간 전에 알림 대상이 됩니다 (6단계 알림 센터).</p>
          : a.reminders!.map(r => <div key={r.hours} className="row"><span>{r.hours}시간 전 알림</span><b>{r.sentAt.replace('T', ' ').slice(0, 16)}</b></div>)}
      </div>

      {active && !past && (
        <div className="dock">
          <button className="btn dan" disabled={busy} onClick={() => { setReason(''); setSheet('cancel') }}>취소</button>
          {a.status === 'booked' && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.confirm(id), '예약확정으로 바꿨어요')}>확인</button>}
          <button className="btn pri" disabled={busy} onClick={() => run(() => api.complete(id), '방문완료로 표시했어요')}>방문완료</button>
        </div>
      )}
      {active && past && (
        <div className="dock">
          <button className="btn dan" disabled={busy} onClick={() => setSheet('noshow')}>노쇼</button>
          <button className="btn pri" disabled={busy} onClick={() => run(() => api.complete(id), '방문완료로 표시했어요')}>방문완료</button>
        </div>
      )}
      {a.status === 'noshow' && (
        <>
          <div className="done-note"><Icon name="alert" />예약 시간이 지나도 방문완료 처리가 없어 노쇼가 되었어요.</div>
          <div className="dock"><button className="btn ghost wide" disabled={busy} onClick={() => run(() => api.complete(id), '방문완료로 되돌렸어요')}>실제로 왔어요 · 방문완료로 되돌리기</button></div>
        </>
      )}
      {a.status === 'offered' && (
        <>
          <div className="done-note"><Icon name="clock" />대기자에게 빈자리를 제안하고 답을 기다리는 중이에요.</div>
          <div className="dock"><button className="btn pri wide" onClick={() => nav('wait')}>대기자 화면에서 진행하기</button></div>
        </>
      )}
      {(a.status === 'done' || a.status === 'cancelled') && (
        <div className="done-note"><Icon name="check" />{a.status === 'done' ? '방문완료된 예약이에요.' : '취소된 예약이에요. 같은 시간에 새 예약을 받을 수 있어요.'}</div>
      )}

      <Sheet open={sheet === 'cancel'} onClose={close} label="예약 취소 확인">
        <h3>{a.customerName}님 예약을 취소할까요?</h3>
        <p>{l.md}({l.wd}) {a.slotAt.slice(11)} 시간이 비면, 이 시간 대기자가 있을 경우 <b>첫 번째 분께 자동으로 제안</b>해요.</p>
        <div className="reasons" role="group" aria-label="취소 사유">
          {REASONS.map(r => <button key={r} className={`fchip ${reason === r ? 'on' : ''}`} aria-pressed={reason === r} onClick={() => setReason(reason === r ? '' : r)}>{r}</button>)}
        </div>
        <div className="btns">
          <button className="btn danf" disabled={busy} onClick={() => run(() => api.cancel(id, reason), '예약을 취소했어요')}>{busy ? '처리 중…' : '예약 취소'}</button>
          <button className="btn ghost" onClick={close}>닫기</button>
        </div>
      </Sheet>

      <Sheet open={sheet === 'noshow'} onClose={close} label="노쇼 확인">
        <h3>노쇼로 표시할까요?</h3>
        <p>예약 시간이 지나도 오지 않은 손님만 표시하세요. 노쇼율 계산에 들어가며, 잘못 눌렀으면 방문완료로 되돌릴 수 있어요.</p>
        <div className="btns">
          <button className="btn danf" disabled={busy} onClick={() => run(() => api.noshow(id), '노쇼로 표시했어요')}>{busy ? '처리 중…' : '노쇼로 표시'}</button>
          <button className="btn ghost" onClick={close}>닫기</button>
        </div>
      </Sheet>
    </>
  )
}
