import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, dayLabel, todayKst, STATUS, type Appt, type Status } from '../api'
import { Icon } from '../icons'
import { Badge, ErrorBox, nav, Skeleton } from '../ui'
import { useShop } from '../shop'

/* UI-02 예약 목록: 날짜 스트립 + 상태 필터 + 검색 + 카드 */
const FILTERS: (['all', string] | [Status, string])[] = [['all', '전체'], ...(Object.keys(STATUS) as Status[]).map(s => [s, STATUS[s].label] as [Status, string])]
const LINE: Record<Status, string> = { booked: 'var(--border)', confirmed: 'var(--primary)', offered: 'var(--warning)', done: 'var(--success)', noshow: 'var(--danger)', cancelled: 'var(--border)' }

export default function Appointments() {
  const { shop } = useShop()
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => todayKst(i - 1)), [])
  const [date, setDate] = useState(() => sessionStorage.getItem('appts.date') || todayKst())
  const [filter, setFilter] = useState<'all' | Status>('all')
  const [q, setQ] = useState('')
  const [st, setSt] = useState<{ kind: 'loading' } | { kind: 'ok'; rows: Appt[] } | { kind: 'err'; msg: string }>({ kind: 'loading' })

  const load = useCallback(async () => {
    if (!shop) return
    setSt({ kind: 'loading' })
    try {
      const base = { shopId: shop.id, pageSize: 100 }
      const r = await api.list(q.trim() ? { ...base, q: q.trim() } : { ...base, dateFrom: date, dateTo: date })
      setSt({ kind: 'ok', rows: r.data })
    } catch (e) { setSt({ kind: 'err', msg: (e as Error).message }) }
  }, [date, q, shop])

  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t) }, [load, q])
  useEffect(() => { try { sessionStorage.setItem('appts.date', date) } catch { /* 저장 안 돼도 동작 */ } }, [date])

  const rows = st.kind === 'ok' ? st.rows.filter(a => filter === 'all' || a.status === filter) : []
  const count = (s: 'all' | Status) => st.kind === 'ok' ? (s === 'all' ? st.rows.length : st.rows.filter(a => a.status === s).length) : 0

  return (
    <>
      <div className="search">
        <Icon name="search" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="이름이나 번호 뒷자리로 찾기" aria-label="예약 검색" inputMode="search" />
        {q && <button className="ibtn sm" onClick={() => setQ('')} aria-label="검색어 지우기"><Icon name="x" /></button>}
      </div>

      {!q && <div className="days" role="tablist" aria-label="날짜 선택">
        {days.map(d => {
          const l = dayLabel(d)
          return (
            <button key={d} role="tab" aria-selected={d === date} className={`day ${d === date ? 'on' : ''} ${d === todayKst() ? 'today' : ''}`} onClick={() => setDate(d)}>
              <span>{d === todayKst() ? '오늘' : l.wd}</span><b>{l.d}</b>
            </button>
          )
        })}
      </div>}

      <div className="chips-row" role="group" aria-label="상태 필터">
        {FILTERS.map(([k, label]) => (
          <button key={k} className={`fchip ${filter === k ? 'on' : ''}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label}{st.kind === 'ok' && <em>{count(k)}</em>}
          </button>
        ))}
      </div>

      <p className="caption">{q ? `"${q}" 검색 결과 (전체 날짜)` : `${dayLabel(date).md}(${dayLabel(date).wd}) 예약`}</p>

      {st.kind === 'loading' && <Skeleton />}
      {st.kind === 'err' && <ErrorBox msg={st.msg} onRetry={load} />}
      {st.kind === 'ok' && rows.length === 0 && (
        <div className="card empty">
          <div className="ico"><Icon name="cal" /></div>
          <h2>{q ? '찾는 예약이 없어요' : filter === 'all' ? '이 날 예약이 없어요' : `${STATUS[filter as Status].label} 예약이 없어요`}</h2>
          <p>오른쪽 아래 + 버튼으로 예약을 등록하세요</p>
        </div>
      )}
      {rows.map(a => (
        <button key={a.id} className="card appt tap" onClick={() => nav(`appts/${a.id}`)}>
          <div className="tm"><b>{a.slotAt.slice(11)}</b><span>{dayLabel(a.slotAt.slice(0, 10)).md}</span></div>
          <i className="vl" style={{ background: LINE[a.status] }} />
          <div className="bd"><b>{a.customerName}{a.source === 'visitor' && <span className="srcb">손님 신청</span>}</b><p>{[a.service, a.staff && `${a.staff}`, a.phoneMasked].filter(Boolean).join(' · ')}</p></div>
          <Badge s={a.status} />
        </button>
      ))}

      <button className="fab" onClick={() => nav(`appts/new?date=${date}`)} aria-label="예약 등록"><Icon name="plus" /></button>
    </>
  )
}
