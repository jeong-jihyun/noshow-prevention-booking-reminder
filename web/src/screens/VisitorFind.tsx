import { useEffect, useState } from 'react'
import qrcode from 'qrcode-generator'
import { ApiErr, dayLabel, hyphen, myPhone, papi, PHONE_RE, todayKst, type PShop } from '../api'
import { Icon } from '../icons'
import { indIcon } from '../shop'
import { toast } from '../ui'

/* 방문자 앱 첫 화면: 매장 찾기 → [순번 받기] [예약 신청]
   예약 신청은 '확인 대기'로 들어가고 매장이 확정한다. 본인 확인은 전화번호만. */
const go = (h: string) => { location.hash = h }

export function ShopFind() {
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<PShop[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const t = setTimeout(() => papi.shops(q.trim()).then(r => { setRows(r.data); setErr(null) }).catch(e => setErr((e as Error).message)), q ? 250 : 0)
    return () => clearTimeout(t)
  }, [q])
  return (
    <>
      <div className="search"><Icon name="search" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="매장 이름으로 찾기" aria-label="매장 찾기" />
        {q && <button className="ibtn sm" onClick={() => setQ('')} aria-label="지우기"><Icon name="x" /></button>}</div>
      {err && <div className="card errbox"><b>불러오지 못했어요</b><p>{err}</p></div>}
      {!rows && !err && <div className="card skel" />}
      {rows && rows.length === 0 && <div className="card empty"><div className="ico"><Icon name="store" /></div><h2>찾는 매장이 없어요</h2></div>}
      {rows?.map(s => (
        <div key={s.id} className="card shopcard">
          <div className="sh"><span className="si"><Icon name={indIcon(s.industry)} /></span>
            <div><b>{s.name}</b><small>{s.industryLabel}{s.apptEnabled ? ` · ${s.openTime}~${s.closeTime}` : ''}{s.queueEnabled ? ` · 지금 대기 ${s.waiting}팀` : ''}</small></div></div>
          <div className="row2">
            {s.queueEnabled && <button className="btn sec2" onClick={() => go(`q/${s.id}`)}><Icon name="ticket" />순번 받기</button>}
            {s.apptEnabled && <button className="btn pri" onClick={() => go(`book/${s.id}`)}><Icon name="cal" />예약 신청</button>}
          </div>
        </div>))}
    </>
  )
}

export function BookForm({ shopId }: { shopId: number }) {
  const [s, setS] = useState<PShop | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const days = Array.from({ length: 14 }, (_, i) => todayKst(i))
  const [f, setF] = useState(() => ({ customerName: (() => { try { return localStorage.getItem('noshow.myName') || '' } catch { return '' } })(), phone: myPhone.get(), date: days[0], time: '', service: '', staff: '', party: 2, note: '' }))
  const [slots, setSlots] = useState<{ time: string; available: boolean }[] | null>(null)
  const [consent, setConsent] = useState(false)
  const [fe, setFe] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ slotAt: string; staff: string; staffLabel: string; service: string; checkinToken: string } | null>(null)
  useEffect(() => { papi.shop(shopId).then(r => { setS(r.data); document.title = `${r.data.name} · 예약 신청` }).catch(e => setErr((e as Error).message)) }, [shopId])
  useEffect(() => {
    if (!s) return
    setSlots(null)
    papi.slots(shopId, f.date, f.staff).then(r => { setSlots(r.data); setF(x => (r.data.find(t => t.time === x.time)?.available ? x : { ...x, time: '' })) }).catch(() => setSlots([]))
  }, [s, shopId, f.date, f.staff])
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => { setF(x => ({ ...x, [k]: v })); setFe(e => ({ ...e, [k]: '' })) }

  async function submit() {
    const e: Record<string, string> = {}
    if (!f.customerName.trim()) e.customerName = '이름을 넣어 주세요'
    if (!PHONE_RE.test(f.phone)) e.phone = '010-0000-0000 형식으로 넣어 주세요'
    if (!f.time) e.time = '시간을 골라 주세요'
    if (!consent) e.consent = '예약 안내 문자 받기에 동의해 주세요'
    setFe(e)
    if (Object.keys(e).length) { toast('빠진 칸을 확인해 주세요'); return }
    setBusy(true)
    try {
      const r = await papi.book(shopId, { ...f, customerName: f.customerName.trim(), consent })
      myPhone.set(f.phone); try { localStorage.setItem('noshow.myName', f.customerName.trim()) } catch { /* 무시 */ }
      setDone(r.data)
    } catch (x) { const er = x as ApiErr; setFe(er.fieldErrors || {}); toast(er.message); if (er.code === 'SLOT_ALREADY_BOOKED') set('time', '') } finally { setBusy(false) }
  }

  if (err) return <div className="card errbox"><b>열지 못했어요</b><p>{err}</p></div>
  if (!s) return <div className="card skel" />
  if (!s.apptEnabled) return <div className="card empty"><h2>{s.name}</h2><p>이 매장은 시간 예약을 받지 않아요.</p>{s.queueEnabled && <button className="btn pri" onClick={() => go(`q/${s.id}`)}>순번 받기</button>}</div>
  if (done) {
    const url = `${location.origin}${location.pathname}#ticket/${done.checkinToken}`
    const q = qrcode(0, 'M'); q.addData(url); q.make()
    const l = dayLabel(done.slotAt.slice(0, 10))
    return (
      <div className="card qdone">
        <small>{s.name}</small>
        <h2 style={{ fontSize: 22, margin: '8px 0 4px' }}>예약 신청을 보냈어요</h2>
        <p className="qmsg" style={{ fontSize: 16 }}>{l.md}({l.wd}) {done.slotAt.slice(11)}{done.staff ? ` · ${done.staff}` : ''}{done.service ? ` · ${done.service}` : ''}</p>
        <span className="badge s-booked">매장 확인 대기</span>
        <div className="qrbox" dangerouslySetInnerHTML={{ __html: q.createSvgTag({ cellSize: 6, margin: 2, scalable: true }) }} />
        <p className="muted">매장이 확정하면 '내 예약'에서 바뀐 상태를 볼 수 있어요. 방문할 때 이 QR을 보여 주세요.</p>
        <div className="row2" style={{ marginTop: 12 }}><button className="btn ghost" onClick={() => go('')}>매장 찾기</button><button className="btn pri" onClick={() => go('me')}>내 예약 보기</button></div>
      </div>
    )
  }
  return (
    <form className="form" noValidate onSubmit={e => { e.preventDefault(); submit() }}>
      <header className="khead"><b>{s.name}</b><span>{s.industryLabel} · {s.openTime}~{s.closeTime}</span></header>
      <div className="infobox"><Icon name="bell" /><p>신청하면 매장이 확인 후 <b>확정</b>해요. 확정 전에는 '확인 대기'로 보여요.</p></div>
      <div className="field"><label htmlFor="bn">이름 <em>*</em></label>
        <input id="bn" className={`inp ${fe.customerName ? 'err' : ''}`} value={f.customerName} maxLength={20} autoComplete="name" placeholder="홍길동" onChange={e => set('customerName', e.target.value)} /><p className="msg">{fe.customerName}</p></div>
      <div className="field"><label htmlFor="bp">휴대폰 <em>*</em></label>
        <input id="bp" className={`inp ${fe.phone ? 'err' : ''}`} value={f.phone} inputMode="tel" autoComplete="tel" placeholder="010-0000-0000" onChange={e => set('phone', hyphen(e.target.value))} /><p className="msg">{fe.phone}</p></div>
      {s.services.length > 0 && <div className="field"><label>{s.serviceLabel} <span className="opt">선택</span></label>
        <div className="pick">{s.services.map(x => <button key={x} type="button" className={`fchip ${f.service === x ? 'on' : ''}`} aria-pressed={f.service === x} onClick={() => set('service', f.service === x ? '' : x)}>{x}</button>)}</div></div>}
      {s.staff.length > 0 && <div className="field"><label>{s.staffLabel}</label>
        <div className="pick">{['', ...s.staff].map(x => <button key={x || '_'} type="button" className={`fchip ${f.staff === x ? 'on' : ''}`} aria-pressed={f.staff === x} onClick={() => set('staff', x)}>{x || '아무나'}</button>)}</div></div>}
      {s.partyEnabled && <div className="field"><label>인원</label>
        <div className="pick">{[1, 2, 3, 4, 5, 6].map(n => <button key={n} type="button" className={`fchip ${f.party === n ? 'on' : ''}`} aria-pressed={f.party === n} onClick={() => set('party', n)}>{n === 6 ? '6명+' : `${n}명`}</button>)}</div></div>}
      <div className="field"><label>날짜</label>
        <div className="chips-row">{days.map(d => { const l = dayLabel(d); return <button key={d} type="button" className={`fchip ${f.date === d ? 'on' : ''}`} aria-pressed={f.date === d} onClick={() => set('date', d)}>{l.md}({l.wd})</button> })}</div></div>
      <div className="field"><label>시간 <em>*</em></label>
        {!slots ? <div className="card skel" style={{ height: 60 }} /> : slots.every(t => !t.available) ? <p className="muted">이 날은 고를 수 있는 시간이 없어요. 다른 날을 골라 주세요.</p>
          : <div className="pick">{slots.map(t => <button key={t.time} type="button" disabled={!t.available} className={`fchip ${f.time === t.time ? 'on' : ''}`} aria-pressed={f.time === t.time} onClick={() => set('time', t.time)}>{t.time}</button>)}</div>}
        <p className="msg">{fe.time}</p></div>
      <div className="field"><label htmlFor="bnote">요청 사항 <span className="opt">선택</span></label>
        <textarea id="bnote" className="inp" rows={2} maxLength={200} value={f.note} onChange={e => set('note', e.target.value)} /></div>
      <label className={`consent ${fe.consent ? 'err' : ''}`}><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setFe(x => ({ ...x, consent: '' })) }} />
        <span><b>예약 안내 문자 받기 동의</b> 예약 확인·알림에만 이름과 번호를 써요.</span></label>
      <p className="msg">{fe.consent}</p>
      <div className="dock solo"><button className="btn pri" type="submit" disabled={busy}>{busy ? '보내는 중…' : '예약 신청'}</button></div>
    </form>
  )
}
