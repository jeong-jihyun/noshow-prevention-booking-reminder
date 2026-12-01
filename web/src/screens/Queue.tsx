import { useCallback, useEffect, useRef, useState } from 'react'
import qrcode from 'qrcode-generator'
import { api, hyphen, QSTATUS, VISITOR_BASE, type Customer, type QItem } from '../api'
import { Icon } from '../icons'
import { ErrorBox, Sheet, Skeleton, toast } from '../ui'
import { useShop } from '../shop'

/* 현장 순번 — 1초 등록 키패드.
   010은 미리 들어가 있어 뒤 8자리만 누르면 된다(키보드 숫자·Enter도 됨). 이름은 선택, 단골이면 서버가 채운다.
   같은 날 이미 줄 선 번호면 새 순번을 만들지 않고 기존 순번을 알려 준다. 입구 태블릿·입구 QR 등록도 이 목록에 들어온다. */
const CONSENT_KEY = 'noshow.queueConsent'
type Seg = 'wait' | 'called' | 'done'

function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000))
  return m < 1 ? '방금' : `${m}분 전`
}

export default function Queue() {
  const { shop } = useShop()
  const [d, setD] = useState('010')
  const [party, setParty] = useState(2)
  const [service, setService] = useState('')
  const [name, setName] = useState('')
  const [showName, setShowName] = useState(false)
  const [consent, setConsent] = useState(() => { try { return localStorage.getItem(CONSENT_KEY) === '1' } catch { return false } })
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<QItem[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [seg, setSeg] = useState<Seg>('wait')
  const [qrOpen, setQrOpen] = useState(false)
  const [warn, setWarn] = useState('')
  const busyRef = useRef(false)
  const [sug, setSug] = useState<(Customer & { phone: string })[]>([])
  // 단골 자동완성: 010 뒤로 3자리 이상 누르면 이 매장 손님 중 맞는 번호를 보여 준다 → 누르면 번호 완성
  useEffect(() => {
    if (!shop || d.length < 6 || d.length >= 11) { setSug([]); return }
    let alive = true
    const h = setTimeout(() => api.custSearch(shop.id, d).then(r => alive && setSug(r.data.filter(c => c.phone.replace(/\D/g, '').startsWith(d)).slice(0, 3))).catch(() => {}), 120)
    return () => { alive = false; clearTimeout(h) }
  }, [shop, d])

  const load = useCallback(() => {
    if (!shop) return
    api.queue(shop.id).then(r => { setList(r.data); setErr(null) }).catch(e => setErr((e as Error).message))
  }, [shop])
  useEffect(() => { setList(null); load(); const t = setInterval(load, 15000); return () => clearInterval(t) }, [load])

  const press = useCallback((k: string) => {
    setWarn('')
    if (k === 'back') setD(v => (v.length > 0 ? v.slice(0, -1) : v))
    else if (k === 'clear') setD('010')
    else setD(v => (v.length < 11 ? v + k : v))
  }, [])
  const ok = /^01[016789]\d{7,8}$/.test(d)

  const submit = useCallback(async () => {
    if (!shop || busyRef.current) return
    if (!ok) { setWarn('휴대폰 번호를 끝까지 눌러 주세요'); return }
    if (!consent) { setWarn('손님에게 순번 문자 동의를 받고 체크해 주세요'); return }
    busyRef.current = true; setBusy(true)
    try {
      const r = await api.queueAdd({ shopId: shop.id, phone: d, name: name.trim(), party, service, consent: true })
      const x = r.data
      toast(r.meta.existing ? `이미 줄 선 번호예요 · ${x.number}번 ${x.label}` : `${x.number}번 등록 · ${x.label}${x.ahead ? ` (앞 ${x.ahead}팀)` : ''}`)
      setD('010'); setName(''); setShowName(false); setService(''); setSeg('wait'); load()
    } catch (e) { setWarn((e as Error).message) } finally { busyRef.current = false; setBusy(false) }
  }, [shop, ok, consent, d, name, party, service, load])

  // PC 키보드: 숫자·Backspace·Enter (이름 칸에 쓰는 중에는 Enter만)
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLInputElement
      const typing = (el?.tagName === 'INPUT' && el.type !== 'checkbox') || el?.tagName === 'TEXTAREA'  // 동의 체크 뒤에도 숫자 키가 먹게
      if (e.key === 'Enter') { e.preventDefault(); submit(); return }
      if (typing) return
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('back')
      else if (e.key === 'Escape') press('clear')
    }
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on)
  }, [press, submit])

  async function move(q: QItem, act: 'call' | 'seat' | 'noshow' | 'cancel') {
    try {
      const r = await api.queueMove(q.id, act)
      toast(act === 'call' ? `${q.number}번 호출 문자를 남겼어요 (기록만)` : `${q.number}번 ${QSTATUS[r.data.status].label} 처리`)
      load()
    } catch (e) { toast((e as Error).message) }
  }

  if (!shop) return null
  if (!shop.queueEnabled) return <div className="card empty"><div className="ico"><Icon name="ticket" /></div><h2>현장 순번이 꺼져 있어요</h2><p>설정에서 '현장 순번'을 켜면 쓸 수 있어요</p></div>

  const rows = list || []
  const by = { wait: rows.filter(q => q.status === 'waiting'), called: rows.filter(q => q.status === 'called'), done: rows.filter(q => ['seated', 'noshow', 'cancelled'].includes(q.status)) }
  const shown = seg === 'wait' ? by.wait : seg === 'called' ? by.called : [...by.done].reverse()
  const selfUrl = `${VISITOR_BASE}/#q/${shop.id}`
  const qrSvg = qrOpen ? (() => { const q = qrcode(0, 'M'); q.addData(selfUrl); q.make(); return q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) })() : ''
  const pretty = hyphen(d)

  return (
    <div className="qwrap">
      <div className="qleft">
      <div className="card keypad">
        <div className={`kdisp ${warn ? 'err' : ''}`} aria-live="polite">
          <b>{pretty || '010'}</b>
          <small>{warn || (ok ? 'Enter 또는 등록 버튼' : `${Math.max(0, 11 - d.length)}자리 더 누르세요`)}</small>
        </div>
        {sug.length > 0 && <div className="ksug">{sug.map(c => <button key={c.key} type="button" className="fchip" onClick={() => { setD(c.phone.replace(/\D/g, '')); setName(''); setSug([]) }}><Icon name="users" />{c.name || '이름 없음'} {c.phone.slice(-9)}</button>)}</div>}
        {shop.partyEnabled && <div className="pick kopts" role="radiogroup" aria-label="인원">
          {[1, 2, 3, 4, 5, 6].map(n => <button key={n} type="button" role="radio" aria-checked={party === n} className={`fchip ${party === n ? 'on' : ''}`} onClick={() => setParty(n)}>{n === 6 ? '6명+' : `${n}명`}</button>)}
        </div>}
        {shop.services.length > 0 && !shop.partyEnabled && <div className="pick kopts" role="radiogroup" aria-label={shop.serviceLabel}>
          {shop.services.map(s => <button key={s} type="button" role="radio" aria-checked={service === s} className={`fchip ${service === s ? 'on' : ''}`} onClick={() => setService(v => (v === s ? '' : s))}>{s}</button>)}
        </div>}
        <div className="keys">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'back'].map(k =>
            <button key={k} type="button" className={`key ${k.length > 1 ? 'fn' : ''}`} onClick={() => press(k)} aria-label={k === 'back' ? '한 자리 지우기' : k === 'clear' ? '처음부터' : k}>
              {k === 'back' ? <Icon name="del" /> : k === 'clear' ? '처음' : k}
            </button>)}
        </div>
        {showName ? <input className="inp" style={{ marginTop: 10 }} value={name} maxLength={20} placeholder="이름 (선택)" onChange={e => setName(e.target.value)} aria-label="이름" autoFocus />
          : <button type="button" className="linkbtn" style={{ marginTop: 8 }} onClick={() => setShowName(true)}>+ 이름도 넣기 (선택 · 단골은 자동)</button>}
        <label className="consent sm">
          <input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setWarn(''); try { localStorage.setItem(CONSENT_KEY, e.target.checked ? '1' : '0') } catch { /* 무시 */ } }} />
          <span>손님에게 <b>순번 안내 문자</b> 동의를 받았어요 <small>(이 기기에서 계속 체크됨)</small></span>
        </label>
        <button className="btn pri wide kgo" disabled={busy} onClick={submit}><Icon name="ticket" />{busy ? '등록 중…' : '순번 등록'}</button>
      </div>

      <div className="row2">
        <button className="btn ghost" onClick={() => setQrOpen(true)}><Icon name="qr" />입구 QR</button>
        <a className="btn ghost" href={`${selfUrl}?kiosk=1`} target="_blank" rel="noreferrer"><Icon name="store" />입구 태블릿 화면</a>
      </div>
      </div>
      <section className="qright" aria-label="오늘 순번 목록">

      <div className="seg" role="tablist" style={{ marginTop: 8 }}>
        {([['wait', `대기 ${by.wait.length}`], ['called', `호출 ${by.called.length}`], ['done', `끝남 ${by.done.length}`]] as [Seg, string][]).map(([k, t]) =>
          <button key={k} role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{t}</button>)}
      </div>
      {err && <ErrorBox msg={err} onRetry={load} />}
      {!list && !err && <Skeleton n={2} />}
      {list && shown.length === 0 && <div className="card"><p className="muted">{seg === 'wait' ? '기다리는 손님이 없어요' : seg === 'called' ? '호출한 손님이 없어요' : '오늘 끝난 순번이 없어요'}</p></div>}
      {shown.map(q => (
        <div key={q.id} className={`card qrow ${q.status}`}>
          <span className="qn">{q.number}</span>
          <div className="qb">
            <b>{q.label}</b>
            <p>{[shop.partyEnabled ? `${q.party}명` : '', q.service, ago(q.calledAt || q.createdAt), q.source !== 'staff' ? (q.source === 'kiosk' ? '입구 태블릿' : '입구 QR') : ''].filter(Boolean).join(' · ')}</p>
          </div>
          {q.status === 'waiting' && <div className="qa"><button className="btn sec2" onClick={() => move(q, 'call')}>호출</button><button className="btn pri" onClick={() => move(q, 'seat')}>입장</button></div>}
          {q.status === 'called' && <div className="qa"><button className="btn ghost" onClick={() => move(q, 'noshow')}>불참</button><button className="btn pri" onClick={() => move(q, 'seat')}>입장</button></div>}
          {['seated', 'noshow', 'cancelled'].includes(q.status) && <span className={`badge ${QSTATUS[q.status].cls}`}>{QSTATUS[q.status].label}</span>}
          {q.status === 'waiting' && <button className="ibtn sm" aria-label={`${q.number}번 취소`} onClick={() => move(q, 'cancel')}><Icon name="x" /></button>}
        </div>
      ))}

      </section>
      <Sheet open={qrOpen} onClose={() => setQrOpen(false)} label="입구 QR">
        <h3>입구에 붙일 QR</h3>
        <p>손님이 폰으로 찍으면 번호만 넣고 바로 줄을 서요. 순번표와 남은 팀 수도 폰으로 봐요.</p>
        <div className="qrbox" dangerouslySetInnerHTML={{ __html: qrSvg }} />
        <p className="muted" style={{ wordBreak: 'break-all', fontSize: 12 }}>{selfUrl}</p>
        <div className="btns"><button className="btn pri" onClick={() => window.print()}>인쇄하기</button></div>
      </Sheet>
    </div>
  )
}
