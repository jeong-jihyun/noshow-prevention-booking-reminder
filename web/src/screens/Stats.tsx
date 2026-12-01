import { useCallback, useEffect, useState } from 'react'
import { api, dayLabel, todayKst, type NoshowStats, type StatCount } from '../api'
import { Icon } from '../icons'
import { ErrorBox, nav, Skeleton } from '../ui'
import { useShop } from '../shop'

/* UI-06 노쇼 분석: 기간(버튼 + 직접 선택) → 합계, 요일·시간대별, 담당자별·대기자 채움, 고객별 노쇼율.
   노쇼율 = 노쇼 ÷ (방문 완료 + 노쇼). 노쇼 누적 2회 이상 손님은 '주의' 배지만 붙인다(예약은 막지 않음). */
type Preset = 'week' | 'month' | '30' | 'custom'

function range(p: Exclude<Preset, 'custom'>): [string, string] {
  const t = todayKst()
  if (p === '30') return [todayKst(-29), t]
  if (p === 'month') return [`${t.slice(0, 8)}01`, t]
  const [y, m, d] = t.split('-').map(Number)
  const wd = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7  // 월=0
  return [todayKst(-wd), t]
}

const pct = (c: StatCount) => (c.noshowRate === null ? '–' : `${c.noshowRate}%`)

/** 막대 한 줄: 방문(초록) + 노쇼(빨강), 길이는 가장 많은 줄 기준 */
function Bar({ label, c, max }: { label: string; c: StatCount; max: number }) {
  const n = c.done + c.noshow
  return (
    <div className="brow">
      <span className="bl">{label}</span>
      <span className="bt" aria-hidden="true">
        {n > 0 && <><i className="ok" style={{ width: `${(c.done / max) * 100}%` }} /><i className="no" style={{ width: `${(c.noshow / max) * 100}%` }} /></>}
      </span>
      <span className="bv">{n === 0 ? <em>없음</em> : <><b className={c.noshow ? 'bad' : ''}>{pct(c)}</b><small>노쇼 {c.noshow}/{n}</small></>}</span>
    </div>
  )
}

export default function Stats() {
  const { shop } = useShop()
  const [preset, setPreset] = useState<Preset>('30')
  const [[from, to], setRange] = useState<[string, string]>(range('30'))
  const [d, setD] = useState<NoshowStats | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(() => {
    if (!shop || !from || !to || from > to) return
    setErr(null)
    api.noshowStats(shop.id, from, to).then(r => setD(r.data)).catch(e => setErr((e as Error).message))
  }, [shop, from, to])
  useEffect(() => { setD(null); load() }, [load])
  useEffect(() => { window.addEventListener('ticked', load); return () => window.removeEventListener('ticked', load) }, [load])

  const pick = (p: Preset) => { setPreset(p); if (p !== 'custom') setRange(range(p)) }
  const bad = from > to
  const t = d?.totals
  const fmt = (s: string) => { const l = dayLabel(s); return `${l.md}(${l.wd})` }
  const maxOf = (xs: StatCount[]) => Math.max(1, ...xs.map(x => x.done + x.noshow))
  const busyHours = d ? d.byHour.filter(h => h.done + h.noshow > 0) : []

  return (
    <>
      <div className="pick" role="radiogroup" aria-label="기간" style={{ marginBottom: 10 }}>
        {([['week', '이번 주'], ['month', '이번 달'], ['30', '지난 30일'], ['custom', '직접 선택']] as [Preset, string][]).map(([k, l]) =>
          <button key={k} type="button" role="radio" aria-checked={preset === k} className={`fchip ${preset === k ? 'on' : ''}`} onClick={() => pick(k)}>{l}</button>)}
      </div>
      {preset === 'custom' && <div className="row2 dates">
        <label className="field"><span>시작일</span><input type="date" className={`inp ${bad ? 'err' : ''}`} value={from} max={todayKst(365)} onChange={e => setRange([e.target.value, to])} /></label>
        <label className="field"><span>종료일</span><input type="date" className={`inp ${bad ? 'err' : ''}`} value={to} onChange={e => setRange([from, e.target.value])} /></label>
      </div>}
      {bad ? <p className="caption" style={{ color: 'var(--danger)' }}>시작일이 종료일보다 늦어요</p>
        : <p className="caption">{fmt(from)} ~ {fmt(to)} · 예약 시간 기준</p>}

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!err && !d && !bad && <Skeleton n={3} />}
      {d && t && shop && !shop.apptEnabled && <p className="caption">이 매장은 시간 예약을 쓰지 않아서 현장 순번만 보여요.</p>}
      {d && t && <>
        {shop?.apptEnabled !== false && <>
        <section className="hero stat-hero">
          <div className="lbl">노쇼율</div>
          <div className="big">{t.noshowRate === null ? '–' : `${t.noshowRate}%`}</div>
          <p>{t.done + t.noshow === 0 ? '이 기간에 끝난 예약(방문·노쇼)이 아직 없어요' : `끝난 예약 ${t.done + t.noshow}건 중 노쇼 ${t.noshow}건`}</p>
        </section>
        <div className="card">
          <div className="stat4" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
            <div><b>{t.appointments}</b><span>전체 예약</span></div>
            <div><b>{t.done}</b><span>방문 완료</span></div>
            <div><b className={t.noshow ? 'bad' : ''}>{t.noshow}</b><span>노쇼</span></div>
            <div><b>{t.cancelled}</b><span>취소</span></div>
          </div>
          {t.upcoming > 0 && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>아직 안 끝난 예약 {t.upcoming}건은 노쇼율에 들어가지 않아요</p>}
        </div>

        <h2 className="sec">요일별 <small>노쇼율</small></h2>
        <div className="card bars">{d.byWeekday.map(w => <Bar key={w.weekday} label={w.label} c={w} max={maxOf(d.byWeekday)} />)}</div>

        <h2 className="sec">시간대별 <small>예약 시작 시각</small></h2>
        <div className="card bars">{busyHours.length === 0 ? <p className="muted">끝난 예약이 없어요</p>
          : busyHours.map(h => <Bar key={h.hour} label={`${h.hour}시`} c={h} max={maxOf(busyHours)} />)}</div>
        <p className="legend"><i className="ok" />방문 완료 <i className="no" />노쇼</p>

        <h2 className="sec">{d.staffLabel}별</h2>
        <div className="card list">{d.byStaff.length === 0 ? <p className="muted" style={{ padding: '12px 0' }}>예약이 없어요</p>
          : d.byStaff.map(s => <div key={s.staff} className="hrow"><div><b>{s.staff}</b><p>예약 {s.appointments} · 방문 {s.done} · 노쇼 {s.noshow}</p></div><b className={s.noshow ? 'bad' : ''}>{pct(s)}</b></div>)}</div>

        </>}
        {(d.queue.enabled || d.queue.total > 0) && <>
          <h2 className="sec">현장 순번 <small>입장 대비 불참</small></h2>
          <div className="card">
            <div className="stat4" style={{ borderTop: 0, paddingTop: 0, marginTop: 0 }}>
              <div><b>{d.queue.total}</b><span>받은 순번</span></div>
              <div><b>{d.queue.seated}</b><span>입장</span></div>
              <div><b className={d.queue.noshow ? 'bad' : ''}>{d.queue.noshow}</b><span>불참</span></div>
              <div><b>{d.queue.noshowRate === null ? '–' : `${d.queue.noshowRate}%`}</b><span>불참률</span></div>
            </div>
            {d.queue.cancelled > 0 && <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>손님이 스스로 취소한 {d.queue.cancelled}건은 불참률에 넣지 않아요</p>}
          </div>
        </>}

        {shop?.apptEnabled !== false && <>
        <div className="card fill">
          <span className="si"><Icon name="wait" /></span>
          <div><b>대기자로 빈자리 채움</b><p>제안 {d.waitFill.offers}건 중 <b>{d.waitFill.accepted}건 수락</b>{d.waitFill.offers ? ` (${Math.round(100 * d.waitFill.accepted / d.waitFill.offers)}%)` : ''}</p></div>
        </div>

        <h2 className="sec">손님별 노쇼 <small>노쇼 많은 순 · {d.customers.length}명</small></h2>
        {d.customers.length === 0 ? <div className="card empty"><div className="ico"><Icon name="users" /></div><h2>이 기간엔 끝난 예약이 없어요</h2><p>방문 완료나 노쇼가 생기면 여기에 손님별로 나와요</p></div>
          : d.customers.map(c => (
            <button key={c.key} className="card cust tap" onClick={() => nav(`appts/customers/${c.key}`)}>
              <span className="av">{c.name.slice(0, 1)}</span>
              <div className="bd"><b>{c.name}</b>{c.warn && <span className="badge b-err warnb">주의</span>}<p>{c.phoneMasked}</p>
                <div className="ctags"><span>방문 {c.done}</span>{c.noshow > 0 && <span className="bad">노쇼 {c.noshow}</span>}<span>노쇼율 {pct(c)}</span>{c.warn && c.noshowAll > c.noshow && <span className="bad">누적 노쇼 {c.noshowAll}</span>}</div>
              </div>
              <Icon name="chev" />
            </button>))}
        <p className="caption">'주의'는 이 매장에서 노쇼가 {d.warnThreshold}번 이상인 손님이에요. 예약은 그대로 받을 수 있어요.</p>
        </>}
      </>}
    </>
  )
}
