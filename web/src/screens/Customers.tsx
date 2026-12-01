import { useCallback, useEffect, useState } from 'react'
import { api, dayLabel, WSTATUS, type Customer, type CustomerDetail } from '../api'
import { Icon } from '../icons'
import { back, Badge, ErrorBox, nav, Skeleton, SubBar } from '../ui'
import { useShop } from '../shop'

/* 손님 명부: 예약 손님 + 대기 손님을 번호로 묶어 매장별로 본다 */
export function Customers() {
  const { shop } = useShop()
  const [q, setQ] = useState('')
  const [st, setSt] = useState<{ kind: 'loading' } | { kind: 'ok'; rows: Customer[]; total: number } | { kind: 'err'; msg: string }>({ kind: 'loading' })
  const load = useCallback(() => {
    if (!shop) return
    api.customers(shop.id, q.trim()).then(r => setSt({ kind: 'ok', rows: r.data, total: r.meta.total ?? 0 })).catch(e => setSt({ kind: 'err', msg: (e as Error).message }))
  }, [shop, q])
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load, q])

  return (
    <>
      <SubBar title="손님 명부" onBack={() => back('appts')} />
      <div className="search">
        <Icon name="search" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름이나 번호 뒷자리" aria-label="손님 검색" />
        {q && <button className="ibtn sm" onClick={() => setQ('')} aria-label="검색어 지우기"><Icon name="x" /></button>}
      </div>
      <p className="caption">예약하거나 대기 등록한 손님이 모두 모여요{st.kind === 'ok' ? ` · ${st.total}명` : ''}</p>
      {st.kind === 'loading' && <Skeleton n={3} />}
      {st.kind === 'err' && <ErrorBox msg={st.msg} onRetry={load} />}
      {st.kind === 'ok' && st.rows.length === 0 && <div className="card empty"><div className="ico"><Icon name="users" /></div><h2>{q ? '찾는 손님이 없어요' : '아직 손님이 없어요'}</h2><p>예약이나 대기 등록을 하면 자동으로 명부에 들어와요</p></div>}
      {st.kind === 'ok' && st.rows.map(c => (
        <button key={c.key} className="card cust tap" onClick={() => nav(`appts/customers/${c.key}`)}>
          <span className="av">{c.name.slice(0, 1)}</span>
          <div className="bd"><b>{c.name}</b>{c.warn && <span className="badge b-err warnb">주의</span>}<p>{c.phoneMasked}{c.lastVisit ? ` · 최근 방문 ${dayLabel(c.lastVisit.slice(0, 10)).md}` : ''}</p>
            <div className="ctags"><span>예약 {c.appointments}</span><span>대기 {c.waits}</span><span>QR 방문 {c.qrVisits}</span>{c.noshow > 0 && <span className="bad">노쇼 {c.noshow}</span>}</div>
          </div>
          <Icon name="chev" />
        </button>
      ))}
    </>
  )
}

export function CustomerDetailView({ k }: { k: string }) {
  const { shop } = useShop()
  const [d, setD] = useState<CustomerDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => { if (shop) api.customer(shop.id, k).then(r => setD(r.data)).catch(e => setErr((e as Error).message)) }, [shop, k])
  useEffect(load, [load])
  const bar = <SubBar title="손님 정보" onBack={() => back('appts/customers')} />
  if (err) return <>{bar}<ErrorBox msg={err} onRetry={load} /></>
  if (!d) return <>{bar}<Skeleton n={3} /></>
  const tel = d.phone.replace(/-/g, '')

  return (
    <>
      {bar}
      <div className="card">
        <div className="dhead"><div><b>{d.name}{d.warn && <span className="badge b-err warnb">주의</span>}</b><a href={`tel:${tel}`} className="tel"><Icon name="phone" />{d.phone}</a></div></div>
        <div className="stat4">
          <div><b>{d.appointments}</b><span>예약</span></div><div><b>{d.qrVisits}</b><span>QR 방문</span></div>
          <div><b className={d.noshow ? 'bad' : ''}>{d.noshow}</b><span>노쇼</span></div><div><b>{d.noshowRate === null ? '–' : `${d.noshowRate}%`}</b><span>노쇼율</span></div>
        </div>
        {d.warn && <div className="done-note warn"><Icon name="alert" />노쇼가 {d.noshow}번 있었던 손님이에요. 예약 전 한 번 더 확인해 주세요.</div>}
      </div>
      <div className="row2" style={{ margin: '4px 0 6px' }}>
        <button className="btn ghost" onClick={() => nav(`wait/new?${new URLSearchParams({ name: d.name, phone: d.phone })}`)}>대기 등록</button>
        <button className="btn pri" onClick={() => nav(`appts/new?${new URLSearchParams({ name: d.name, phone: d.phone })}`)}>새 예약</button>
      </div>

      <h2 className="sec">예약 이력 <small>{d.appointmentsList.length}건</small></h2>
      {d.appointmentsList.length === 0 ? <div className="card"><p className="muted">예약 이력이 없어요</p></div> :
        <div className="card list">{d.appointmentsList.map(a => {
          const l = dayLabel(a.slotAt.slice(0, 10))
          return <button key={a.id} className="hrow tap" onClick={() => nav(`appts/${a.id}`)}><div><b>{l.md}({l.wd}) {a.slotAt.slice(11)}</b><p>{[a.service, a.staff].filter(Boolean).join(' · ') || '항목 없음'}</p></div><Badge s={a.status} /></button>
        })}</div>}

      <h2 className="sec">대기 이력 <small>{d.waitlistList.length}건</small></h2>
      {d.waitlistList.length === 0 ? <div className="card"><p className="muted">대기 이력이 없어요</p></div> :
        <div className="card list">{d.waitlistList.map(w => {
          const l = dayLabel(w.date)
          return <div key={w.id} className="hrow"><div><b>{l.md}({l.wd}) {w.timeFrom}~{w.timeTo}</b><p>{w.staff || '아무나'}{w.service ? ` · ${w.service}` : ''}</p></div><span className={`badge ${WSTATUS[w.status].cls}`}>{WSTATUS[w.status].label}</span></div>
        })}</div>}
    </>
  )
}
