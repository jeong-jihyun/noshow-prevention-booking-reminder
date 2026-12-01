import { useCallback, useEffect, useState } from 'react'
import { api, dayLabel, WSTATUS, type WGroup } from '../api'
import { Icon } from '../icons'
import { ErrorBox, fmt, nav, Skeleton, toast, useRemain } from '../ui'

/* UI-04 대기자 관리: 시간별 대기 순번, 제안중이면 남은 시간, 빈 시간이면 '지금 제안' */
export default function Waitlist() {
  const [st, setSt] = useState<{ kind: 'loading' } | { kind: 'ok'; groups: WGroup[] } | { kind: 'err'; msg: string }>({ kind: 'loading' })
  const [busy, setBusy] = useState<string | null>(null)
  const load = useCallback(() => api.waitList().then(r => setSt({ kind: 'ok', groups: r.data })).catch(e => setSt({ kind: 'err', msg: (e as Error).message })), [])
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])

  async function offerNow(slot: string) {
    setBusy(slot)
    try { const r = await api.offerNow(slot); toast(`${r.data.customerName}님에게 자리를 제안했어요`); nav(`wait/offer/${r.data.id}`) }
    catch (e) { toast((e as Error).message); load() } finally { setBusy(null) }
  }

  return (
    <>
      <div className="infobox"><Icon name="wait" /><p>예약이 취소되면 <b>먼저 등록한 분부터</b> 자리를 제안해요. 15분 안에 답이 없으면 다음 분께 넘어갑니다.</p></div>
      {st.kind === 'loading' && <Skeleton n={2} />}
      {st.kind === 'err' && <ErrorBox msg={st.msg} onRetry={load} />}
      {st.kind === 'ok' && st.groups.length === 0 && (
        <div className="card empty"><div className="ico"><Icon name="wait" /></div><h2>대기 중인 손님이 없어요</h2><p>예약이 꽉 찬 시간에 손님이 원하면 + 버튼으로 대기 등록하세요</p></div>
      )}
      {st.kind === 'ok' && st.groups.map(g => {
        const l = dayLabel(g.slotAt.slice(0, 10))
        const waiting = g.entries.filter(e => e.status === 'waiting').length
        const offering = g.entries.find(e => e.status === 'offered')
        return (
          <section key={g.slotAt} className="card wgroup">
            <div className="whead">
              <div><b>{l.md}({l.wd}) {g.slotAt.slice(11)}</b>
                <small>대기 {waiting}명{g.slotFree && waiting > 0 && !offering ? ' · ' : ''}{g.slotFree && waiting > 0 && !offering && <em>빈자리 있음</em>}</small></div>
              {g.slotFree && waiting > 0 && !offering &&
                <button className="go" disabled={busy === g.slotAt} onClick={() => offerNow(g.slotAt)}>{busy === g.slotAt ? '제안 중…' : '지금 제안'}</button>}
            </div>
            {g.entries.map(e => (
              <WRow key={e.id} e={e} onLeave={async () => {
                try { await api.waitLeave(e.id); toast(`${e.customerName}님을 대기에서 뺐어요`); load() } catch (er) { toast((er as Error).message) }
              }} />
            ))}
          </section>
        )
      })}
      <button className="fab" onClick={() => nav('wait/new')} aria-label="대기자 등록"><Icon name="plus" /></button>
    </>
  )
}

function WRow({ e, onLeave }: { e: WGroup['entries'][number]; onLeave: () => void }) {
  const remain = useRemain(e.status === 'offered' ? e.offerExpiresAt : null)
  const inner = (
    <>
      <span className={`no ${e.status === 'waiting' || e.status === 'offered' ? '' : 'off'}`}>{e.order}</span>
      <div className="nm"><b>{e.customerName}</b><p>{e.phoneMasked}{e.status === 'offered' && remain !== null ? ` · 남은 ${fmt(remain)}` : ''}</p></div>
      <span className={`badge ${WSTATUS[e.status].cls}`}>{WSTATUS[e.status].label}</span>
    </>
  )
  if (e.status === 'offered') return <button className="wrow tap" onClick={() => nav(`wait/offer/${e.id}`)}>{inner}<Icon name="chev" /></button>
  return (
    <div className="wrow">{inner}
      {e.status === 'waiting' && <button className="ibtn sm" aria-label={`${e.customerName}님 대기 빼기`} onClick={onLeave}><Icon name="x" /></button>}
    </div>
  )
}
