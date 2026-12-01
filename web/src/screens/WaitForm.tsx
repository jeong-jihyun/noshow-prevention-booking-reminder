import { useState } from 'react'
import { api, ApiErr, hyphen, PHONE_RE, todayKst } from '../api'
import { back, nav, SubBar, toast } from '../ui'

/* 대기 등록 폼 (docs UI 설계서 5장: 고객명, 휴대폰, 희망 예약일시) */
export default function WaitForm({ preset }: { preset: URLSearchParams }) {
  const [f, setF] = useState({ customerName: preset.get('name') || '', phone: preset.get('phone') || '', date: preset.get('date') || todayKst(), time: preset.get('time') || '' })
  const [touched, setTouched] = useState(false)
  const [server, setServer] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const e = {
    customerName: !f.customerName.trim() ? '이름을 입력해 주세요' : '',
    phone: !PHONE_RE.test(f.phone) ? '010-0000-0000 형식으로 입력해 주세요' : '',
    time: !f.time ? '시간을 골라 주세요' : '',
  }
  const set = (k: keyof typeof f, v: string) => { setF(p => ({ ...p, [k]: v })); setServer({}) }
  const msg = (k: 'customerName' | 'phone' | 'time') => (touched && e[k]) || server[k] || (k === 'time' ? server.slotAt : '') || ''

  async function save() {
    setTouched(true)
    if (e.customerName || e.phone || e.time) return
    setBusy(true)
    try {
      const r = await api.waitJoin({ customerName: f.customerName.trim(), phone: f.phone, slotAt: `${f.date} ${f.time}` })
      toast(r.meta.slotFree ? `대기 ${r.data.order}번 등록 · 지금 빈 시간이라 대기자 화면에서 바로 제안할 수 있어요` : `대기 ${r.data.order}번으로 등록했어요`)
      nav('wait')
    } catch (er) { const x = er as ApiErr; setServer(x.fieldErrors); toast(x.message) } finally { setBusy(false) }
  }

  return (
    <form className="form" noValidate onSubmit={ev => { ev.preventDefault(); save() }}>
      <SubBar title="대기자 등록" onBack={() => back('wait')} />
      <div className="field"><label htmlFor="wn">고객명 <em>*</em></label>
        <input id="wn" className={`inp ${msg('customerName') ? 'err' : ''}`} value={f.customerName} placeholder="홍길동" autoComplete="off" onChange={ev => set('customerName', ev.target.value)} />
        <p className="msg">{msg('customerName')}</p></div>
      <div className="field"><label htmlFor="wp">휴대폰 <em>*</em></label>
        <input id="wp" className={`inp ${msg('phone') ? 'err' : ''}`} value={f.phone} inputMode="tel" placeholder="010-0000-0000" autoComplete="off" onChange={ev => set('phone', hyphen(ev.target.value))} />
        <p className="msg">{msg('phone')}</p></div>
      <div className="grid2">
        <div className="field"><label htmlFor="wd">희망 날짜 <em>*</em></label>
          <input id="wd" type="date" className="inp" value={f.date} min={todayKst()} onChange={ev => set('date', ev.target.value)} /><p className="msg" /></div>
        <div className="field"><label htmlFor="wt">희망 시간 <em>*</em></label>
          <input id="wt" type="time" step={600} className={`inp ${msg('time') ? 'err' : ''}`} value={f.time} onChange={ev => set('time', ev.target.value)} />
          <p className="msg">{msg('time')}</p></div>
      </div>
      <div className="infobox"><p>이 시간에 빈자리가 나면 순서대로 <b>"1(예약)/2(거절)"</b> 문자가 가요. (지금은 실제 발송 없이 화면에만 보여요)</p></div>
      <div className="dock"><button type="submit" className="btn pri wide" disabled={busy}>{busy ? '등록 중…' : '대기자 등록'}</button></div>
    </form>
  )
}
