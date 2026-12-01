import { useCallback, useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { api, dayLabel, STATUS, type Ticket as T } from '../api'
import { Icon } from '../icons'

/* 손님용 예약 QR 화면 (로그인 없음). 주소: /#ticket/{체크인 코드}
   매장 카운터에서 이 QR을 보여 주면 직원이 찍어 방문완료가 된다. 이름은 가려서 보여 준다. */
export default function Ticket({ token }: { token: string }) {
  const [t, setT] = useState<T | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => api.pubTicket(token).then(r => { setT(r.data); setErr(null) }).catch(e => setErr((e as Error).message)), [token])
  useEffect(() => { load(); const i = setInterval(load, 10000); return () => clearInterval(i) }, [load])   // 찍히면 10초 안에 '방문 확인' 으로 바뀜
  useEffect(() => { document.title = t ? `${t.shop.name} 예약 QR` : '예약 QR' }, [t])

  if (err && !t) return <div className="join"><div className="card empty"><h2>예약을 찾을 수 없어요</h2><p>{err}</p></div></div>
  if (!t) return <div className="join"><div className="card skel" style={{ height: 320 }} /></div>
  const l = dayLabel(t.slotAt.slice(0, 10))
  const url = `${location.origin}${location.pathname}#ticket/${t.token}`
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make()
  const done = t.status === 'done'
  const live = t.status === 'booked' || t.status === 'confirmed'

  return (
    <div className="join">
      <header className="jhead">
        <span className="jlogo"><Icon name={t.shop.industry === 'clinic' ? 'cross' : t.shop.industry === 'salon' ? 'scissor' : 'store'} /></span>
        <div><small>예약 QR</small><h1>{t.shop.name}</h1></div>
      </header>
      <div className={`card ticket ${done ? 'done' : ''}`}>
        <p className="tname">{t.customerName}님</p>
        <b className="twhen">{l.md}({l.wd}) {t.slotAt.slice(11)}</b>
        <p className="muted">{[t.service && `${t.serviceLabel} ${t.service}`, t.staff && `${t.staffLabel} ${t.staff}`].filter(Boolean).join(' · ')}</p>
        {done ? (
          <div className="tdone"><span className="big-ok"><Icon name="check" /></span><h2>방문 확인됐어요</h2><p>{t.checkedInAt?.slice(11, 16)}에 확인</p></div>
        ) : live ? (
          <>
            <div className="qr big" aria-label="방문 확인 QR 코드" dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) }} />
            <p className="tguide">카운터에서 이 화면을 직원에게 보여 주세요</p>
            <p className="muted">방문 확인 가능 시간 <b>{t.windowFrom} ~ {t.windowTo}</b><br />이 시간이 지나면 노쇼로 처리돼요.</p>
          </>
        ) : (
          <div className="tdone"><span className={`badge ${STATUS[t.status].cls}`}>{STATUS[t.status].label}</span><p className="muted" style={{ marginTop: 8 }}>방문 확인을 할 수 없는 예약이에요. 매장에 문의해 주세요.</p></div>
        )}
      </div>
      <p className="note">노쇼제로 · 화면 밝기를 높이면 더 잘 찍혀요</p>
    </div>
  )
}
