import { useCallback, useEffect, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { api, hyphen, myPhone, type QInfo, type QItem, type QTicket } from '../api'
import { Icon } from '../icons'
import { toast } from '../ui'

/* 손님 셀프 순번 등록 (로그인 없음)
   - 입구 QR: 손님 폰에서 #q/매장 → 번호 입력 → 내 순번표(#qt/표)로 이동, 이 폰에 기억
   - 입구 태블릿: #q/매장?kiosk=1 → 등록 후 큰 번호 + '폰으로 찍어 가기' QR을 잠깐 보여 주고 처음 화면으로 */
const MINE = 'noshow.myQueue'
const kioskMode = () => new URLSearchParams(location.hash.split('?')[1] || '').get('kiosk') === '1'

export function QueueJoin({ shopId }: { shopId: number }) {
  const kiosk = kioskMode()
  const [info, setInfo] = useState<QInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [d, setD] = useState(() => (kiosk ? '010' : (myPhone.get().replace(/\D/g, '') || '010')))
  const [party, setParty] = useState(2)
  const [consent, setConsent] = useState(false)
  const [warn, setWarn] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<QItem | null>(null)
  const timer = useRef<number>()

  const load = useCallback(() => { api.pubQueue(shopId).then(r => { setInfo(r.data); document.title = `${r.data.shop.name} · 순번 받기` }).catch(e => setErr((e as Error).message)) }, [shopId])
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t) }, [load])
  // 폰(QR)으로 이미 받은 순번이 있으면 그 순번표로
  useEffect(() => {
    if (kiosk) return
    try { const m = JSON.parse(localStorage.getItem(MINE) || 'null'); if (m && m.shopId === shopId && m.date === new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)) location.hash = `qt/${m.token}` } catch { /* 무시 */ }
  }, [kiosk, shopId])

  const ok = /^01[016789]\d{7,8}$/.test(d)
  const press = (k: string) => { setWarn(''); setD(v => (k === 'back' ? v.slice(0, -1) : k === 'clear' ? '010' : v.length < 11 ? v + k : v)) }
  const reset = useCallback(() => { setDone(null); setD('010'); setConsent(false); setWarn(''); setParty(2); load() }, [load])

  async function submit() {
    if (busy) return
    if (!ok) { setWarn('휴대폰 번호를 끝까지 눌러 주세요'); return }
    if (!consent) { setWarn('순번 안내 문자 받기에 동의해 주세요'); return }
    setBusy(true)
    try {
      const r = await api.pubQueueJoin(shopId, { phone: d, party, consent: true, via: kiosk ? 'kiosk' : 'qr' })
      if (kiosk) { setDone(r.data); window.clearTimeout(timer.current); timer.current = window.setTimeout(reset, 12000) }
      else {
        try { localStorage.setItem(MINE, JSON.stringify({ shopId, token: r.data.token, date: r.data.date })) } catch { /* 무시 */ }
        myPhone.set(hyphen(d))
        location.hash = `qt/${r.data.token}`
      }
    } catch (e) { setWarn((e as Error).message) } finally { setBusy(false) }
  }
  useEffect(() => () => window.clearTimeout(timer.current), [])

  if (err) return <div className="card errbox"><b>열지 못했어요</b><p>{err}</p></div>
  if (!info) return <div className="card skel" />
  if (!info.queueEnabled) return <div className="card empty"><div className="ico"><Icon name="ticket" /></div><h2>{info.shop.name}</h2><p>지금은 현장 순번을 받지 않아요. 매장에 문의해 주세요.</p></div>

  if (done) {
    const url = `${location.origin}${location.pathname}#qt/${done.token}`
    const q = qrcode(0, 'M'); q.addData(url); q.make()
    return (
      <div className={`kiosk ${kiosk ? 'big' : ''}`}>
        <div className="card qdone">
          <small>{info.shop.name}</small>
          <div className="qbig">{done.number}<span>번</span></div>
          <p>{done.ahead ? `내 앞에 ${done.ahead}팀 있어요` : '바로 다음 차례예요'} · 번호 뒤 {done.label}</p>
          <div className="qrbox" dangerouslySetInnerHTML={{ __html: q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) }} />
          <p className="muted">폰 카메라로 찍으면 순번표를 폰으로 볼 수 있어요. 차례가 되면 매장에서 불러 드려요.</p>
          <button className="btn pri wide" onClick={reset}>확인</button>
        </div>
      </div>
    )
  }

  return (
    <div className={`kiosk ${kiosk ? 'big' : ''}`}>
      <header className="khead"><b>{info.shop.name}</b><span>지금 대기 {info.waiting}팀{info.lastCalled ? ` · ${info.lastCalled}번까지 호출` : ''}</span></header>
      <div className="card keypad">
        <p className="kq">휴대폰 번호만 누르면 순번이 나와요</p>
        <div className={`kdisp ${warn ? 'err' : ''}`} aria-live="polite"><b>{hyphen(d)}</b><small>{warn || (ok ? '아래 순번 받기를 눌러 주세요' : `${Math.max(0, 11 - d.length)}자리 더 누르세요`)}</small></div>
        {info.partyEnabled && <div className="pick kopts" role="radiogroup" aria-label="인원">
          {[1, 2, 3, 4, 5, 6].map(n => <button key={n} type="button" role="radio" aria-checked={party === n} className={`fchip ${party === n ? 'on' : ''}`} onClick={() => setParty(n)}>{n === 6 ? '6명+' : `${n}명`}</button>)}
        </div>}
        <div className="keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map(k =>
            <button key={k} type="button" className={`key ${k.length > 1 ? 'fn' : ''}`} onClick={() => press(k)} aria-label={k === 'back' ? '한 자리 지우기' : k === 'clear' ? '처음부터' : k}>{k === 'back' ? <Icon name="del" /> : k === 'clear' ? '처음' : k}</button>)}
        </div>
        <label className={`consent sm ${warn && !consent ? 'err' : ''}`}>
          <input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setWarn('') }} />
          <span><b>순번 안내 문자 받기 동의</b> 차례 알림에만 번호를 써요.</span>
        </label>
        <button className="btn pri wide kgo" disabled={busy} onClick={submit}><Icon name="ticket" />{busy ? '등록 중…' : '순번 받기'}</button>
      </div>
    </div>
  )
}

export function QueueTicketView({ token }: { token: string }) {
  const [t, setT] = useState<QTicket | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [ask, setAsk] = useState(false)
  const prev = useRef<string>()
  const load = useCallback(() => {
    api.pubQueueTicket(token).then(r => {
      setT(r.data); setErr(null); document.title = `${r.data.number}번 · ${r.data.shop.name}`
      if (prev.current === 'waiting' && r.data.status === 'called') { try { navigator.vibrate?.([300, 150, 300]) } catch { /* 무시 */ } }
      prev.current = r.data.status
    }).catch(e => setErr((e as Error).message))
  }, [token])
  useEffect(() => { load(); const i = setInterval(load, 10000); return () => clearInterval(i) }, [load])

  async function cancel() {
    try { const r = await api.pubQueueCancel(token); setT(r.data); setAsk(false); try { localStorage.removeItem(MINE) } catch { /* 무시 */ } toast('순번을 취소했어요') }
    catch (e) { toast((e as Error).message) }
  }
  if (err) return <div className="card errbox"><b>순번표를 열지 못했어요</b><p>{err}</p></div>
  if (!t) return <div className="card skel" />
  const msg = { waiting: t.ahead ? `내 앞에 ${t.ahead}팀 있어요` : '바로 다음 차례예요', called: '차례예요! 지금 와 주세요', seated: '입장했어요', noshow: '호출에 응답이 없어 순번이 끝났어요', cancelled: '취소한 순번이에요' }[t.status]
  return (
    <div className="kiosk">
      <div className={`card qdone ${t.status}`}>
        <small>{t.shop.name} · {t.date.slice(5).replace('-', '.')}</small>
        <div className="qbig">{t.number}<span>번</span></div>
        <p className="qmsg" aria-live="assertive">{msg}</p>
        <p className="muted">번호 뒤 {t.last4}{t.party > 1 ? ` · ${t.party}명` : ''}{t.service ? ` · ${t.service}` : ''} · 10초마다 새로 고쳐요</p>
        {t.status === 'waiting' && (ask
          ? <div className="row2" style={{ marginTop: 12 }}><button className="btn ghost" onClick={() => setAsk(false)}>아니요</button><button className="btn dan" onClick={cancel}>순번 취소</button></div>
          : <button className="btn ghost wide" style={{ marginTop: 12 }} onClick={() => setAsk(true)}>못 가게 됐어요 (취소)</button>)}
        {(t.status === 'cancelled' || t.status === 'noshow' || t.status === 'seated') && <button className="btn sec2 wide" style={{ marginTop: 12 }} onClick={() => { try { localStorage.removeItem(MINE) } catch { /* 무시 */ } location.hash = `q/${t.shop.id}` }}>새로 순번 받기</button>}
      </div>
    </div>
  )
}
