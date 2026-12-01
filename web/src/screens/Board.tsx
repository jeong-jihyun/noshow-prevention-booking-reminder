import { useCallback, useEffect, useState } from 'react'
import { api, dayLabel, type PublicBoard } from '../api'
import { Icon } from '../icons'

/* 손님용 대기 현황판 (로그인 없음, 하단 탭 없음). 주소: /#status/{매장번호}
   손님은 등록할 수 없고 숫자만 본다. 이름·번호 같은 개인정보는 나오지 않는다. */
export default function Board({ shopId }: { shopId: number }) {
  const [b, setB] = useState<PublicBoard | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const load = useCallback(() => api.pubBoard(shopId).then(r => { setB(r.data); setErr(null) }).catch(e => setErr((e as Error).message)), [shopId])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  useEffect(() => { document.title = b ? `${b.shop.name} · 대기 현황` : '대기 현황' }, [b])

  if (err && !b) return <div className="join"><div className="card empty"><h2>현황을 불러오지 못했어요</h2><p>{err}</p><button className="btn sec2" style={{ marginTop: 12 }} onClick={load}>다시 시도</button></div></div>
  if (!b) return <div className="join"><div className="card skel" style={{ height: 200 }} /></div>
  const max = Math.max(1, ...b.days.map(d => d.waiting + d.offering))

  return (
    <div className="join">
      <header className="jhead">
        <span className="jlogo"><Icon name={b.shop.industry === 'clinic' ? 'cross' : b.shop.industry === 'salon' ? 'scissor' : 'store'} /></span>
        <div><small>실시간 대기 현황</small><h1>{b.shop.name}</h1></div>
      </header>

      <section className="boardhero">
        <span>오늘 대기</span>
        <b>{b.waitingToday}<small>명</small></b>
        <div className="bh2"><div><em>{b.offeringToday}</em>자리 안내 중</div><div><em>{b.filledToday}</em>오늘 채워진 자리</div></div>
      </section>

      <h2 className="sec">날짜별 대기</h2>
      <div className="card">
        {b.days.length === 0 ? <p className="muted">대기 중인 손님이 없어요</p> : b.days.map(d => {
          const l = dayLabel(d.date)
          const n = d.waiting + d.offering
          return (
            <div key={d.date} className="dayrow">
              <span className="dl">{d.date === b.today ? '오늘' : `${l.md}(${l.wd})`}</span>
              <span className="dbar"><i style={{ width: `${(n / max) * 100}%` }} /></span>
              <span className="dn">{n}명</span>
            </div>
          )
        })}
      </div>

      <div className="infobox"><Icon name="wait" /><p>대기 등록은 매장에 직접 말씀해 주세요. 자리가 나면 등록한 순서대로 매장에서 문자로 안내해 드려요.</p></div>
      <p className="note">{b.updatedAt.slice(11, 16)} 기준 · 30초마다 새로 고침 · 노쇼제로</p>
    </div>
  )
}
