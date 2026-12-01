import { useEffect, useState } from 'react'
import { api, type Customer } from './api'
import { Icon } from './icons'

/* 이 매장 고객 DB 자동완성. 이름 일부(1자~)나 번호 일부(3자리~, 뒤 4자리 등)를 넣으면 이 매장 손님만 보여 준다.
   누르면 이름·번호가 한 번에 채워진다. */
export function CustSuggest({ shopId, q, onPick }: { shopId?: number; q: string; onPick: (c: Customer & { phone: string }) => void }) {
  const [rows, setRows] = useState<(Customer & { phone: string })[]>([])
  useEffect(() => {
    const t = q.trim(); const dg = t.replace(/\D/g, '')
    if (!shopId || !t || (dg && dg.length < 3) || dg === '010') { setRows([]); return }
    let alive = true
    const h = setTimeout(() => api.custSearch(shopId, dg && /^[\d-\s]+$/.test(t) ? dg : t).then(r => alive && setRows(r.data)).catch(() => alive && setRows([])), 200)
    return () => { alive = false; clearTimeout(h) }
  }, [shopId, q])
  if (!rows.length) return null
  return (
    <div className="csug" role="listbox" aria-label="이 매장 손님">
      <small><Icon name="users" />이 매장 손님 · 누르면 채워져요</small>
      {rows.slice(0, 5).map(c => (
        <button type="button" key={c.key} role="option" aria-selected={false} className="crow tap" onClick={() => onPick(c)}>
          <b>{c.name || '이름 없음'}</b><span>{c.phone}</span>
          <em>{[c.done ? `방문 ${c.done}` : '', c.queues ? `순번 ${c.queues}` : '', c.noshow ? `노쇼 ${c.noshow}` : ''].filter(Boolean).join(' · ') || (c.appointments ? `예약 ${c.appointments}` : '처음 온 손님')}</em>
          {c.warn && <span className="badge s-noshow warnb">주의</span>}
        </button>))}
    </div>
  )
}
