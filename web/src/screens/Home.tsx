import { useCallback, useEffect, useState } from 'react'
import { api, API, dayLabel, STATUS, todayKst, type Appt, type QItem, type Summary } from '../api'
import { Icon } from '../icons'
import { Badge, ErrorBox, nav, Skeleton } from '../ui'
import { useShop } from '../shop'

/* UI-01 홈: 오늘 한눈에 — 예약(확인 필요·확정·끝남), 현장 순번, 빈자리 대기, 다음 일정 타임라인.
   매장이 쓰는 방식(예약/현장 순번)에 맞춰 보이는 칸이 달라진다. */
type Data = { appts: Appt[]; wait: Summary | null; queue: QItem[] | null }

export default function Home() {
  const { shop } = useShop()
  const [d, setD] = useState<Data | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ver, setVer] = useState('')
  const today = todayKst()

  const load = useCallback(() => {
    if (!shop) return
    setErr(null)
    Promise.all([
      shop.apptEnabled ? api.list({ shopId: shop.id, dateFrom: today, dateTo: today, pageSize: 100 }).then(r => r.data) : Promise.resolve([] as Appt[]),
      shop.apptEnabled ? api.waitSummary(shop.id).then(r => r.data) : Promise.resolve(null),
      shop.queueEnabled ? api.queue(shop.id).then(r => r.data) : Promise.resolve(null),
    ]).then(([appts, wait, queue]) => setD({ appts, wait, queue })).catch(e => setErr((e as Error).message))
  }, [shop, today])
  useEffect(() => { setD(null); load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  useEffect(() => { window.addEventListener('ticked', load); return () => window.removeEventListener('ticked', load) }, [load])
  useEffect(() => { fetch(`${API}/api/v1/health`).then(r => r.json()).then(j => setVer(j.data?.version ?? '')).catch(() => setVer('연결 안 됨')) }, [])

  if (!shop) return <Skeleton n={3} />
  const l = dayLabel(today)
  const live = (d?.appts || []).filter(a => a.status !== 'cancelled' && a.status !== 'offered')
  const need = live.filter(a => a.status === 'booked')
  const now = new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16)
  const next = live.filter(a => (a.status === 'booked' || a.status === 'confirmed') && a.slotAt.slice(11) >= now).sort((a, b) => a.slotAt.localeCompare(b.slotAt))
  const q = d?.queue || []
  const qWait = q.filter(x => x.status === 'waiting').length
  const qCalled = q.filter(x => x.status === 'called').length

  return (
    <>
      <section className="hero">
        <div className="lbl">{l.md}({l.wd}) 오늘</div>
        <div className="big">{shop.apptEnabled && shop.queueEnabled ? `예약 ${live.length}건 · 대기 ${qWait}팀` : shop.apptEnabled ? `예약 ${live.length}건` : `대기 ${qWait}팀`}</div>
        <p>{shop.apptEnabled ? (need.length ? `확인 안 된 예약 ${need.length}건이 있어요` : '확인 안 된 예약이 없어요') : `호출 중 ${qCalled}팀 · 오늘 받은 순번 ${q.length}번까지`}</p>
      </section>

      <div className="qact">
        {shop.queueEnabled && <button className="card tap" onClick={() => nav('queue')}><span className="si"><Icon name="ticket" /></span><b>순번 등록</b><small>번호만 누르면 끝</small></button>}
        {shop.apptEnabled && <button className="card tap" onClick={() => nav('appts/new')}><span className="si"><Icon name="plus" /></span><b>새 예약</b><small>{shop.serviceLabel}·{shop.staffLabel}</small></button>}
        {shop.apptEnabled && <button className="card tap" onClick={() => nav('appts/scan')}><span className="si"><Icon name="scan" /></span><b>QR 방문 확인</b><small>손님 QR 찍기</small></button>}
      </div>

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!d && !err && <Skeleton n={2} />}
      {d && <>
        <div className="card">
          <div className="stat4" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
            {shop.apptEnabled && <>
              <button className="tap" onClick={() => nav('appts')}><b className={need.length ? 'warnc' : ''}>{need.length}</b><span>확인 필요</span></button>
              <button className="tap" onClick={() => nav('appts')}><b>{live.filter(a => a.status === 'confirmed').length}</b><span>확정</span></button>
              <button className="tap" onClick={() => nav('appts')}><b>{live.filter(a => a.status === 'done').length}</b><span>방문</span></button>
              <button className="tap" onClick={() => nav('appts')}><b className={live.some(a => a.status === 'noshow') ? 'bad' : ''}>{live.filter(a => a.status === 'noshow').length}</b><span>노쇼</span></button>
            </>}
            {!shop.apptEnabled && <>
              <button className="tap" onClick={() => nav('queue')}><b>{qWait}</b><span>대기</span></button>
              <button className="tap" onClick={() => nav('queue')}><b>{qCalled}</b><span>호출</span></button>
              <button className="tap" onClick={() => nav('queue')}><b>{q.filter(x => x.status === 'seated').length}</b><span>처리 완료</span></button>
              <button className="tap" onClick={() => nav('queue')}><b className={q.some(x => x.status === 'noshow') ? 'bad' : ''}>{q.filter(x => x.status === 'noshow').length}</b><span>불참</span></button>
            </>}
          </div>
        </div>

        {shop.apptEnabled && shop.queueEnabled && <button className="card linkcard tap" onClick={() => nav('queue')}>
          <span className="si"><Icon name="ticket" /></span>
          <span><b>현장 순번 {qWait}팀 대기</b><small>호출 중 {qCalled}팀 · 오늘 {q.length}번까지 받음</small></span><Icon name="chev" />
        </button>}
        {d.wait && (d.wait.offering > 0 || d.wait.waitingToday > 0) && <button className="card linkcard tap" onClick={() => nav('wait')}>
          <span className="si"><Icon name="wait" /></span>
          <span><b>빈자리 대기 {d.wait.waitingToday}명</b><small>제안 중 {d.wait.offering}건 · 오늘 채움 {d.wait.filledToday}건</small></span><Icon name="chev" />
        </button>}

        {shop.apptEnabled && <>
          <h2 className="sec">다음 예약 <small>{next.length}건 남음</small></h2>
          {next.length === 0 ? <div className="card"><p className="muted">오늘 남은 예약이 없어요</p></div>
            : <div className="card list">{next.slice(0, 6).map(a => (
              <button key={a.id} className="hrow tap" onClick={() => nav(`appts/${a.id}`)}>
                <div><b>{a.slotAt.slice(11)} {a.customerName}</b><p>{[a.service, a.staff].filter(Boolean).join(' · ') || STATUS[a.status].label}</p></div><Badge s={a.status} />
              </button>))}</div>}
        </>}
      </>}
      <p className="note">서버 {ver || '확인 중'} · 실제 문자는 보내지 않아요(기록만)</p>
    </>
  )
}
