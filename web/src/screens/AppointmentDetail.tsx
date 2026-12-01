import { useCallback, useEffect, useState } from 'react'
import { api, ApiErr, dayLabel, nowSlot, VISITOR_BASE, type Appt } from '../api'

const addMin = (slot: string, m: number) => { const t = new Date(slot.replace(' ', 'T') + ':00+09:00').getTime() + m * 60000; return new Date(t + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') }
import { Icon } from '../icons'
import { back, Badge, ErrorBox, nav, Sheet, Skeleton, SubBar, toast } from '../ui'
import { useShop } from '../shop'

/* UI-03 예약 상세 + 상태 처리
   방문완료는 손님 QR을 찍어야만 된다 (예약 30분 전 ~ 30분 후).
   확인대기: 취소 · 확인 / 예약확정: 취소 / 인정 시간 중: QR 찍기 / 30분 지남: 노쇼 */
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
  const now = nowSlot()
  const winFrom = addMin(a.slotAt, -30), winTo = addMin(a.slotAt, 30)
  const inWindow = now >= winFrom && now <= winTo
  const past = now > winTo   // QR 인정 시간이 끝남
  const active = a.status === 'booked' || a.status === 'confirmed'
  const ticketUrl = a.checkinToken ? `${VISITOR_BASE}/#ticket/${a.checkinToken}` : ''
  async function shareTicket() {
    const text = `[${a!.customerName}님 예약] 방문하면 카운터에서 QR을 보여 주세요\n${ticketUrl}\n\n내 예약 전체 보기: ${VISITOR_BASE}\n휴대폰 번호 + 예약 코드 ${a!.accessCode}`
    try {
      if (navigator.share) { await navigator.share({ title: '예약 안내', text }); return }
      await navigator.clipboard.writeText(text); toast('손님 안내 글(QR 링크·예약 코드)을 복사했어요 · 카톡·문자로 보내 주세요')
    } catch { /* 공유 취소 */ }
  }

  return (
    <>
      {bar}
      <div className="card">
        <div className="dhead"><div><button className="namelink" onClick={() => a.phone && nav(`appts/customers/${a.phone.replace(/-/g, '')}`)}>{a.customerName}<Icon name="chev" /></button>{a.phone && <a href={`tel:${tel}`} className="tel"><Icon name="phone" />{a.phone}</a>}</div><Badge s={a.status} /></div>
        <div className="row"><span>예약일시</span><b>{l.md}({l.wd}) {a.slotAt.slice(11)}</b></div>
        {a.accessCode && <div className="row"><span>방문자 앱 코드</span><b className="code">{a.accessCode}</b></div>}
        <div className="row"><span>QR 방문 확인</span><b>{a.checkedInAt ? `${a.checkedInAt.slice(11, 16)} 확인됨` : `${winFrom.slice(11)} ~ ${winTo.slice(11)} 가능`}</b></div>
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

      {active && !past && ticketUrl && (
        <button className="card linkcard tap" onClick={shareTicket}>
          <span className="si"><Icon name="share" /></span>
          <span><b>손님에게 예약 안내 보내기</b><small>예약 QR 링크 + 방문자 앱 코드를 카톡·문자로 보내요</small></span><Icon name="chev" />
        </button>
      )}
      {active && !past && (
        <div className="dock">
          <button className="btn dan" disabled={busy} onClick={() => { setReason(''); setSheet('cancel') }}>취소</button>
          {a.status === 'booked' && !inWindow && <button className="btn ghost" disabled={busy} onClick={() => run(() => api.confirm(id), '예약확정으로 바꿨어요')}>확인</button>}
          {inWindow
            ? <button className="btn pri" onClick={() => nav('appts/scan')}><Icon name="scan" />QR 찍어 방문 확인</button>
            : a.status === 'confirmed' && <button className="btn ghost" disabled>QR은 {winFrom.slice(11)}부터</button>}
        </div>
      )}
      {active && past && (
        <div className="dock">
          <button className="btn dan wide" disabled={busy} onClick={() => setSheet('noshow')}>QR 확인 없이 30분 지남 · 노쇼로 표시</button>
        </div>
      )}
      {a.status === 'noshow' && (
        <div className="done-note"><Icon name="alert" />예약 30분이 지나도록 QR 방문 확인이 없어 노쇼가 되었어요.</div>
      )}
      {a.status === 'offered' && (
        <>
          <div className="done-note"><Icon name="clock" />대기자에게 빈자리를 제안하고 답을 기다리는 중이에요.</div>
          <div className="dock"><button className="btn pri wide" onClick={() => nav('wait')}>대기자 화면에서 진행하기</button></div>
        </>
      )}
      {(a.status === 'done' || a.status === 'cancelled') && (
        <div className="done-note"><Icon name="check" />{a.status === 'done' ? `QR로 방문 확인된 예약이에요${a.checkedInAt ? ` (${a.checkedInAt.slice(11, 16)})` : ''}.` : '취소된 예약이에요. 같은 시간에 새 예약을 받을 수 있어요.'}</div>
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
        <p>QR 방문 확인 없이 예약 30분이 지났어요. 노쇼율 계산에 들어가요. (10분마다 자동으로도 처리돼요)</p>
        <div className="btns">
          <button className="btn danf" disabled={busy} onClick={() => run(() => api.noshow(id), '노쇼로 표시했어요')}>{busy ? '처리 중…' : '노쇼로 표시'}</button>
          <button className="btn ghost" onClick={close}>닫기</button>
        </div>
      </Sheet>
    </>
  )
}
