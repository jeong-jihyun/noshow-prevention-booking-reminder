import { useCallback, useEffect, useState } from 'react'
import { api, ApiErr, dayLabel, VISITOR_BASE, WSTATUS, type Summary, type WEntry, type WGroup } from '../api'
import { Icon } from '../icons'
import { ErrorBox, fmt, nav, Sheet, Skeleton, toast, useRemain } from '../ui'
import { Chips, useShop } from '../shop'
import qrcode from 'qrcode-generator'

/* UI-04 대기자 관리 (+보완): 대기 현황 요약, 날짜별 대기 순번, 시간대·담당자·항목, 원하는 자리로 직접 제안 */
export default function Waitlist() {
  const { shop } = useShop()
  const [st, setSt] = useState<{ kind: 'loading' } | { kind: 'ok'; groups: WGroup[]; sum: Summary } | { kind: 'err'; msg: string }>({ kind: 'loading' })
  const [pick, setPick] = useState<WEntry | null>(null)
  const [share, setShare] = useState(false)
  const load = useCallback(() => {
    if (!shop) return
    Promise.all([api.waitList(shop.id), api.waitSummary(shop.id)])
      .then(([l, s]) => setSt({ kind: 'ok', groups: l.data, sum: s.data }))
      .catch(e => setSt({ kind: 'err', msg: (e as Error).message }))
  }, [shop])
  useEffect(() => { setSt({ kind: 'loading' }); load(); const t = setInterval(load, 30000); return () => clearInterval(t) }, [load])
  const close = useCallback(() => setPick(null), [])
  const closeShare = useCallback(() => setShare(false), [])

  return (
    <>
      {st.kind === 'ok' && (
        <section className="sumcard" aria-label="대기 현황">
          <div><b>{st.sum.waitingToday}</b><span>오늘 대기</span></div>
          <div><b className="w">{st.sum.offering}</b><span>제안 중</span></div>
          <div><b className="o">{st.sum.openSlots}</b><span>비어 있는 자리</span></div>
          <div><b className="g">{st.sum.filledToday}</b><span>오늘 채움</span></div>
          <p>앞으로 대기 전체 {st.sum.waitingAll}명 · 30초마다 새로 고침</p>
        </section>
      )}
      <button className="card linkcard tap" onClick={() => setShare(true)}>
        <span className="si"><Icon name="qr" /></span>
        <span><b>손님용 대기 현황판 링크·QR</b><small>손님은 숫자만 봐요 · 등록은 매장에서만</small></span><Icon name="chev" />
      </button>
      <div className="infobox"><Icon name="wait" /><p>예약이 취소되면 그 시간대·{shop?.staffLabel ?? '담당자'}에 맞는 분 중 <b>먼저 등록한 분부터</b> 제안해요. 15분 안에 답이 없으면 다음 분께 넘어갑니다.</p></div>
      {st.kind === 'loading' && <Skeleton n={2} />}
      {st.kind === 'err' && <ErrorBox msg={st.msg} onRetry={load} />}
      {st.kind === 'ok' && st.groups.length === 0 && (
        <div className="card empty"><div className="ico"><Icon name="wait" /></div><h2>대기 중인 손님이 없어요</h2><p>예약이 꽉 찬 날 손님이 원하면 + 버튼으로 대기 등록하세요</p></div>
      )}
      {st.kind === 'ok' && st.groups.map(g => {
        const l = dayLabel(g.date)
        const live = g.entries.filter(e => e.status === 'waiting' || e.status === 'offered').length
        return (
          <section key={g.date} className="card wgroup">
            <div className="whead"><div><b>{l.md}({l.wd})</b><small>대기 {live}명</small></div></div>
            {g.entries.map(e => <WRow key={e.id} e={e} staffLabel={shop?.staffLabel ?? ''} onPick={() => setPick(e)} onLeave={async () => {
              try { await api.waitLeave(e.id); toast(`${e.customerName}님을 대기에서 뺐어요`); load() } catch (er) { toast((er as Error).message) }
            }} />)}
          </section>
        )
      })}
      <button className="fab" onClick={() => nav('wait/new')} aria-label="대기자 등록"><Icon name="plus" /></button>
      <Sheet open={!!pick} onClose={close} label="자리 제안">{pick && <OfferPick e={pick} onDone={close} />}</Sheet>
      <Sheet open={share} onClose={closeShare} label="대기 현황판 링크">{share && shop && <ShareLink shopId={shop.id} name={shop.name} />}</Sheet>
    </>
  )
}

function WRow({ e, staffLabel, onPick, onLeave }: { e: WEntry; staffLabel: string; onPick: () => void; onLeave: () => void }) {
  const remain = useRemain(e.status === 'offered' ? e.offerExpiresAt : null)
  const range = e.timeFrom === e.timeTo ? e.timeFrom : `${e.timeFrom}~${e.timeTo}`
  const who = (e.status === 'offered' ? `${e.offeredSlot?.slice(11)} ${e.offeredStaff || ''} 자리` : `${range} · ${e.staff || `${staffLabel} 아무나`}`) + (e.accessCode && (e.status === 'waiting' || e.status === 'offered') ? ` · 코드 ${e.accessCode}` : '')
  const inner = (
    <>
      <span className={`no ${e.order ? '' : 'off'}`}>{e.order ?? '·'}</span>
      <div className="nm"><b>{e.customerName}{e.service && <em className="svc">{e.service}</em>}</b>
        <p>{who}{e.status === 'offered' && remain !== null ? ` · 남은 ${fmt(remain)}` : ''}</p></div>
      <span className={`badge ${WSTATUS[e.status].cls}`}>{WSTATUS[e.status].label}</span>
    </>
  )
  if (e.status === 'offered') return <button className="wrow tap" onClick={() => nav(`wait/offer/${e.id}`)}>{inner}<Icon name="chev" /></button>
  return (
    <div className="wrow">{inner}
      {e.status === 'waiting' && <>
        <button className="go sm" onClick={onPick}>제안</button>
        <button className="ibtn sm" aria-label={`${e.customerName}님 대기 빼기`} onClick={onLeave}><Icon name="x" /></button>
      </>}
    </div>
  )
}

/** 대기자 한 명에게 원하는 범위 안의 빈 자리를 골라 바로 제안 */
function OfferPick({ e, onDone }: { e: WEntry; onDone: () => void }) {
  const { shop } = useShop()
  const [time, setTime] = useState(e.timeFrom)
  const [staff, setStaff] = useState(e.staff || shop?.staff[0] || '')
  const [taken, setTaken] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!shop) return
    api.list({ shopId: shop.id, dateFrom: e.date, dateTo: e.date, status: 'booked,confirmed,offered', staff: shop.staff.length ? staff : '', pageSize: 100 })
      .then(r => setTaken(r.data.map(a => a.slotAt.slice(11)))).catch(() => setTaken([]))
  }, [shop, e.date, staff])
  const busySlot = taken.includes(time)
  const outRange = time < e.timeFrom || time > e.timeTo
  async function go() {
    if (!shop) return
    setBusy(true); setErr('')
    try {
      const r = await api.offerNow({ shopId: shop.id, slotAt: `${e.date} ${time}`, staff: shop.staff.length ? staff : '', waitlistId: e.id })
      toast(`${r.data.customerName}님에게 자리를 제안했어요`); onDone(); nav(`wait/offer/${r.data.id}`)
    } catch (x) { setErr((x as ApiErr).fieldErrors?.slotAt || (x as ApiErr).message) } finally { setBusy(false) }
  }
  return (
    <>
      <h3>{e.customerName}님에게 자리 제안</h3>
      <p>원하는 시간대 {e.timeFrom}~{e.timeTo}{e.staff ? ` · ${e.staff}` : ''} 안에서 비어 있는 자리를 골라 주세요.</p>
      {shop && shop.staff.length > 0 && !e.staff && <Chips items={shop.staff} value={staff} onChange={setStaff} label={shop.staffLabel} />}
      <input aria-label="제안할 시간" type="time" step={600} className={`inp ${busySlot || outRange ? 'err' : ''}`} value={time} min={e.timeFrom} max={e.timeTo} onChange={ev => setTime(ev.target.value)} />
      <p className="msg">{busySlot ? '이미 예약이 있는 시간이에요' : outRange ? '손님이 원하는 시간대 밖이에요' : err}</p>
      {taken.length > 0 && <div className="taken" style={{ margin: '4px 0 10px' }}><b><Icon name="clock" />이미 잡힌 시간</b><div>{[...taken].sort().map(t => <span key={t} className={t === time ? 'hit' : ''}>{t}</span>)}</div></div>}
      <div className="btns">
        <button className="btn pri" disabled={busy || busySlot || outRange} onClick={go}>{busy ? '제안 중…' : `${time} 자리 제안하기`}</button>
        <button className="btn ghost" onClick={onDone}>닫기</button>
      </div>
    </>
  )
}

/** 손님용 대기 현황판 링크 + QR (손님은 보기만, 개인정보 없음) */
function ShareLink({ shopId, name }: { shopId: number; name: string }) {
  const url = `${VISITOR_BASE}/#status/${shopId}`  // 방문자용 앱의 현황판
  const qr = qrcode(0, 'M'); qr.addData(url); qr.make()
  const svg = qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true })
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요') } catch { toast('복사가 안 되면 링크를 길게 눌러 복사해 주세요') }
  }
  return (
    <>
      <h3>{name} 대기 현황판</h3>
      <p>손님이 이 QR을 찍거나 링크를 열면 오늘·날짜별 대기 인원을 볼 수 있어요. 이름·번호는 보이지 않고, 대기 등록은 매장에서만 할 수 있어요.</p>
      <div className="qr" aria-label="대기 등록 QR 코드" dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="urlbox"><span>{url}</span></div>
      <div className="btns">
        <button className="btn pri" onClick={copy}><Icon name="copy" />링크 복사</button>
        <a className="btn ghost" href={url} target="_blank" rel="noreferrer">현황판 열어 보기</a>
      </div>
    </>
  )
}
