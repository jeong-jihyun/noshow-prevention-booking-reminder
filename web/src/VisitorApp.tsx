import { useCallback, useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { ApiErr, dayLabel, hyphen, PHONE_RE, STATUS, vapi, vtoken, type VAppt, type VMe, type VOffer } from './api'
import { Icon } from './icons'
import { fmt, Sheet, toast, Toaster, useRemain } from './ui'
import Board from './screens/Board'
import Ticket from './screens/Ticket'
import { QueueJoin, QueueTicketView } from './screens/QueueSelf'

/* 방문자용 앱 (손님). 매장용 앱과 주소가 다르다.
   - 로그인: 휴대폰 번호 + 매장이 알려 준 예약 코드 4자리
   - 내 예약(모든 매장) · 확인(1)/취소(2) · 예약 QR · 대기 현황판
   - 매장이 보낸 링크(#ticket/코드, #status/매장)는 로그인 없이 바로 열린다 */
type R = { kind: 'qjoin'; shop: number } | { kind: 'qticket'; token: string } | { kind: 'home' } | { kind: 'appt'; id: number } | { kind: 'boards' } | { kind: 'ticket'; token: string } | { kind: 'status'; shop: number }
const parse = (): R => {
  const [a, b] = location.hash.replace(/^#\/?/, '').split('?')[0].split('/')
  if (a === 'q' && b) return { kind: 'qjoin', shop: Number(b) || 1 }
  if (a === 'qt' && b) return { kind: 'qticket', token: b }
  if (a === 'ticket' && b) return { kind: 'ticket', token: b }
  if ((a === 'status' || a === 'join') && b) return { kind: 'status', shop: Number(b) || 1 }
  if (a === 'a' && b) return { kind: 'appt', id: Number(b) }
  if (a === 'boards') return { kind: 'boards' }
  return { kind: 'home' }
}
const go = (h: string) => { location.hash = h }

export default function VisitorApp() {
  const [r, setR] = useState<R>(parse)
  const [logged, setLogged] = useState(() => !!vtoken.get())
  const [me, setMe] = useState<VMe | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { const on = () => { setR(parse()); window.scrollTo(0, 0) }; window.addEventListener('hashchange', on); return () => window.removeEventListener('hashchange', on) }, [])
  const load = useCallback(() => {
    if (!vtoken.get()) return
    vapi.me().then(x => { setMe(x.data); setErr(null) }).catch(e => {
      if ((e as ApiErr).status === 401) { vtoken.set(''); setLogged(false); setMe(null) } else setErr((e as Error).message)
    })
  }, [])
  useEffect(() => { if (logged) load() }, [logged, load])
  useEffect(() => { if (r.kind !== 'ticket' && r.kind !== 'status' && r.kind !== 'boards' && r.kind !== 'qjoin' && r.kind !== 'qticket') document.title = '노쇼제로 · 내 예약' }, [r])

  // 매장이 보낸 링크·입구 QR·입구 태블릿은 로그인 없이
  if (r.kind === 'qjoin') return <main className="main solo"><QueueJoin key={r.shop} shopId={r.shop} /><Toaster /></main>
  if (r.kind === 'qticket') return <main className="main solo"><QueueTicketView key={r.token} token={r.token} /><Toaster /></main>
  if (r.kind === 'ticket') return <main className="main solo"><Ticket token={r.token} /><Toaster /></main>
  if (r.kind === 'status') return <main className="main solo"><Board shopId={r.shop} />{logged && <button className="btn ghost wide" onClick={() => go('boards')}>내 예약으로</button>}<Toaster /></main>
  if (!logged) return <main className="main solo"><Login onDone={() => { setLogged(true) }} /><Toaster /></main>

  const logout = async () => { try { await vapi.logout() } catch { /* 무시 */ } vtoken.set(''); setLogged(false); setMe(null); go('') }
  const tab = r.kind === 'boards' ? 'boards' : 'home'
  return (
    <div className="app">
      <main className="main">
        <header className="topbar">
          <h1><span className="shopbtn" style={{ pointerEvents: 'none' }}>노쇼제로 · 방문자</span>{tab === 'home' ? (r.kind === 'appt' ? '예약 상세' : `${me?.name ?? ''}님 예약`) : '대기 현황'}</h1>
          <button className="ibtn labeled" onClick={logout} aria-label="로그아웃"><Icon name="x" /><span>나가기</span></button>
        </header>
        {err && <div className="card errbox"><b>불러오지 못했어요</b><p>{err}</p><button className="btn sec2" onClick={load}>다시 시도</button></div>}
        {!me && !err && <div className="card skel" />}
        {me && r.kind === 'home' && <MyList me={me} reload={load} />}
        {me && r.kind === 'appt' && <MyAppt a={[...me.upcoming, ...me.past].find(x => x.id === r.id)} reload={load} />}
        {me && r.kind === 'boards' && <Boards me={me} />}
        <Toaster />
      </main>
      <nav className="tabbar" aria-label="방문자 메뉴">
        <button className="tab" aria-current={tab === 'home' ? 'page' : undefined} onClick={() => go('')}><Icon name="cal" /><span>내 예약</span></button>
        <button className="tab" aria-current={tab === 'boards' ? 'page' : undefined} onClick={() => go('boards')}><Icon name="wait" /><span>대기 현황</span></button>
      </nav>
    </div>
  )
}

function Login({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [fe, setFe] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit() {
    const e: Record<string, string> = {}
    if (!PHONE_RE.test(phone)) e.phone = '010-0000-0000 형식으로 입력해 주세요'
    if (!/^\d{4}$/.test(code)) e.code = '숫자 4자리를 입력해 주세요'
    setFe(e); setMsg('')
    if (Object.keys(e).length) return
    setBusy(true)
    try { const r = await vapi.login(phone, code); vtoken.set(r.data.token); toast(`${r.data.name}님 반가워요`); onDone() }
    catch (x) { const er = x as ApiErr; setFe(er.fieldErrors || {}); setMsg(er.message) } finally { setBusy(false) }
  }
  return (
    <div className="join">
      <header className="jhead"><span className="jlogo"><Icon name="check" /></span><div><small>방문자용</small><h1>내 예약 보기</h1></div></header>
      <form className="card form" noValidate onSubmit={e => { e.preventDefault(); submit() }}>
        <div className="field"><label htmlFor="vp">휴대폰 번호</label>
          <input id="vp" className={`inp ${fe.phone ? 'err' : ''}`} value={phone} inputMode="tel" autoComplete="tel" placeholder="010-0000-0000" onChange={e => setPhone(hyphen(e.target.value))} />
          <p className="msg">{fe.phone}</p></div>
        <div className="field"><label htmlFor="vc">예약 코드 4자리</label>
          <input id="vc" className={`inp code ${fe.code ? 'err' : ''}`} value={code} inputMode="numeric" maxLength={4} autoComplete="one-time-code" placeholder="••••" onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} />
          <p className="msg">{msg || fe.code}</p></div>
        <button className="btn pri wide" type="submit" disabled={busy}>{busy ? '확인 중…' : '내 예약 보기'}</button>
        <p className="muted" style={{ marginTop: 12, fontSize: 13 }}>예약 코드는 예약할 때 매장에서 알려 드려요. 모르면 매장에 문의해 주세요.</p>
      </form>
    </div>
  )
}

function ApptCard({ a }: { a: VAppt }) {
  const l = dayLabel(a.slotAt.slice(0, 10))
  return (
    <button className="card appt tap" onClick={() => go(`a/${a.id}`)}>
      <div className="tm"><b>{a.slotAt.slice(11)}</b><span>{l.md}({l.wd})</span></div>
      <i className="vl" style={{ background: a.status === 'confirmed' ? 'var(--primary)' : 'var(--border)' }} />
      <div className="bd"><b>{a.shop.name}</b><p>{[a.service, a.staff].filter(Boolean).join(' · ') || '예약'}</p></div>
      <span className={`badge ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span>
    </button>
  )
}

function MyList({ me, reload }: { me: VMe; reload: () => void }) {
  const need = me.upcoming.filter(a => a.canConfirm)
  useEffect(() => { if (!me.offers.length) return; const t = setInterval(reload, 15000); return () => clearInterval(t) }, [me.offers.length, reload])
  return (
    <>
      {me.offers.map(o => <OfferCard key={o.id} o={o} reload={reload} />)}
      {need.length > 0 && <div className="infobox"><Icon name="bell" /><p>확인이 필요한 예약이 <b>{need.length}건</b> 있어요. 눌러서 오시는지 알려 주세요.</p></div>}
      <h2 className="sec">다가오는 예약</h2>
      {me.upcoming.length === 0 ? <div className="card empty"><div className="ico"><Icon name="cal" /></div><h2>다가오는 예약이 없어요</h2></div> : me.upcoming.map(a => <ApptCard key={a.id} a={a} />)}
      {me.waits.length > 0 && <><h2 className="sec">빈자리 기다리는 중</h2>
        <div className="card list">{me.waits.map(w => { const l = dayLabel(w.date); return <div key={w.id} className="hrow"><div><b>{w.shop.name}</b><p>{l.md}({l.wd}) {w.timeFrom}~{w.timeTo}{w.staff ? ` · ${w.staff}` : ''}</p></div><span className="badge s-booked">대기</span></div> })}</div>
        <p className="caption">자리가 나면 여기에 제안이 떠요. 정해진 시간 안에 답해 주세요.</p></>}
      {me.past.length > 0 && <><h2 className="sec">지난·취소 예약</h2>{me.past.slice(0, 10).map(a => <ApptCard key={a.id} a={a} />)}</>}
    </>
  )
}

function MyAppt({ a, reload }: { a?: VAppt; reload: () => void }) {
  const [sheet, setSheet] = useState(false)
  const [busy, setBusy] = useState(false)
  const close = useCallback(() => setSheet(false), [])
  if (!a) return <div className="card empty"><h2>예약을 찾을 수 없어요</h2><button className="btn sec2" onClick={() => go('')}>목록으로</button></div>
  const l = dayLabel(a.slotAt.slice(0, 10))
  async function act(kind: 'confirm' | 'cancel') {
    setBusy(true)
    try { await (kind === 'confirm' ? vapi.confirm(a!.id) : vapi.cancel(a!.id)); toast(kind === 'confirm' ? '방문 예정으로 알렸어요' : '예약을 취소했어요'); setSheet(false); reload() }
    catch (x) { toast((x as Error).message) } finally { setBusy(false) }
  }
  const showQr = a.checkinToken && (a.status === 'booked' || a.status === 'confirmed')
  const qr = showQr ? (() => { const q = qrcode(0, 'M'); q.addData(`${location.origin}${location.pathname}#ticket/${a.checkinToken}`); q.make(); return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) })() : ''
  return (
    <>
      <button className="namelink" style={{ fontSize: 15, marginBottom: 6 }} onClick={() => go('')}><Icon name="back" />내 예약</button>
      <div className="card ticket">
        <p className="tname">{a.shop.name}</p>
        <b className="twhen">{l.md}({l.wd}) {a.slotAt.slice(11)}</b>
        <p className="muted">{[a.service && `${a.shop.serviceLabel} ${a.service}`, a.staff && `${a.shop.staffLabel} ${a.staff}`].filter(Boolean).join(' · ')}</p>
        <div style={{ margin: '10px 0' }}><span className={`badge ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span></div>
        {showQr && <>
          <div className="qr big" aria-label="방문 확인 QR 코드" dangerouslySetInnerHTML={{ __html: qr }} />
          <p className="tguide">방문하면 카운터에서 이 QR을 보여 주세요</p>
          <p className="muted">방문 확인 가능 시간 <b>{a.windowFrom} ~ {a.windowTo}</b></p>
        </>}
        {a.status === 'done' && <div className="tdone"><span className="big-ok"><Icon name="check" /></span><h2>방문 확인됐어요</h2></div>}
      </div>
      {(a.canConfirm || a.canCancel) && (
        <div className="row2">
          {a.canCancel && <button className="btn dan" disabled={busy} onClick={() => setSheet(true)}>못 가요 · 취소 (2)</button>}
          {a.canConfirm && <button className="btn pri" disabled={busy} onClick={() => act('confirm')}><Icon name="check" />갈게요 · 확인 (1)</button>}
        </div>
      )}
      <Sheet open={sheet} onClose={close} label="예약 취소 확인">
        <h3>예약을 취소할까요?</h3>
        <p>{a.shop.name} · {l.md}({l.wd}) {a.slotAt.slice(11)}<br />취소하면 기다리는 다른 손님에게 자리가 안내돼요. 되돌릴 수 없어요.</p>
        <div className="btns"><button className="btn danf" disabled={busy} onClick={() => act('cancel')}>{busy ? '처리 중…' : '예약 취소'}</button><button className="btn ghost" onClick={close}>닫기</button></div>
      </Sheet>
    </>
  )
}

function Boards({ me }: { me: VMe }) {
  const [shop, setShop] = useState(me.shops[0]?.id ?? 0)
  if (!me.shops.length) return <div className="card empty"><h2>볼 수 있는 매장이 없어요</h2></div>
  return (
    <>
      {me.shops.length > 1 && <div className="pick" style={{ marginBottom: 12 }}>{me.shops.map(s => <button key={s.id} className={`fchip ${shop === s.id ? 'on' : ''}`} onClick={() => setShop(s.id)}>{s.name}</button>)}</div>}
      <Board key={shop} shopId={shop} />
    </>
  )
}

/** 빈자리 제안: 남은 시간 안에 수락(1)·거절(2) */
function OfferCard({ o, reload }: { o: VOffer; reload: () => void }) {
  const remain = useRemain(o.expiresAt)
  const [busy, setBusy] = useState(false)
  const l = dayLabel(o.slotAt.slice(0, 10))
  async function act(yes: boolean) {
    setBusy(true)
    try {
      if (yes) { const r = await vapi.acceptOffer(o.id); toast('예약이 확정됐어요!'); reload(); if (r.data.appointmentId) go(`a/${r.data.appointmentId}`) }
      else { await vapi.declineOffer(o.id); toast('다음 분께 넘겼어요'); reload() }
    } catch (e) { toast((e as Error).message); reload() } finally { setBusy(false) }
  }
  return (
    <section className="card offercard" aria-live="polite">
      <div className="ohead"><span className="badge s-offered">빈자리 제안</span><b>{remain !== null ? `남은 ${fmt(remain)}` : ''}</b></div>
      <h2>{o.shop.name}</h2>
      <p className="when">{l.md}({l.wd}) {o.slotAt.slice(11)}{o.staff ? ` · ${o.staff} ${o.staffLabel}` : ''}</p>
      <p className="muted">기다리시던 시간에 자리가 났어요. 시간이 지나면 다음 분께 넘어가요.</p>
      <div className="row2">
        <button className="btn dan" disabled={busy || remain === 0} onClick={() => act(false)}>거절 (2)</button>
        <button className="btn pri" disabled={busy || remain === 0} onClick={() => act(true)}><Icon name="check" />예약할게요 (1)</button>
      </div>
    </section>
  )
}
