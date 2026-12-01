import { useState } from 'react'
import { api, ApiErr, hyphen, nowSlot, PHONE_RE, todayKst } from '../api'
import { back, nav, SubBar, toast } from '../ui'
import { Chips, useShop } from '../shop'
import { CustSuggest } from '../cust'

/* 대기 등록 폼 — 희망 날짜 + 시간 범위(시작~끝) + 담당자(아무나 가능) + 항목 */
export default function WaitForm({ preset }: { preset: URLSearchParams }) {
  const { shop } = useShop()
  const t0 = preset.get('time') || ''
  const [f, setF] = useState({
    customerName: preset.get('name') || '', phone: preset.get('phone') || '', date: preset.get('date') || todayKst(),
    timeFrom: t0, timeTo: t0, staff: preset.get('staff') || '', service: preset.get('service') || '',
  })
  const [touched, setTouched] = useState(false)
  const [consent, setConsent] = useState(false)
  const [server, setServer] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [cq, setCq] = useState('')
  const e: Record<string, string> = {
    customerName: !f.customerName.trim() ? '이름을 입력해 주세요' : '',
    phone: !PHONE_RE.test(f.phone) ? '010-0000-0000 형식으로 입력해 주세요' : '',
    timeFrom: !f.timeFrom ? '시작 시간을 골라 주세요' : '',
    timeTo: !f.timeTo ? '끝 시간을 골라 주세요' : f.timeFrom && f.timeTo < f.timeFrom ? '끝 시간이 시작보다 빨라요' : `${f.date} ${f.timeTo}` <= nowSlot() ? '이미 지난 시간대예요. 날짜나 시간을 바꿔 주세요' : '',
    consent: !consent ? '손님 동의를 받고 체크해 주세요' : '',
  }
  const set = (k: keyof typeof f, v: string) => { setF(p => ({ ...p, [k]: v })); setServer({}) }
  const msg = (k: string) => (touched && e[k]) || server[k] || (k === 'timeTo' && f.timeTo && e.timeTo.startsWith('이미') ? e.timeTo : '')
  const quick = (from: string, to: string) => setF(p => ({ ...p, timeFrom: from, timeTo: to }))

  async function save() {
    setTouched(true)
    if (Object.values(e).some(Boolean) || !shop) return
    setBusy(true)
    try {
      const r = await api.waitJoin({ shopId: shop.id, customerName: f.customerName.trim(), phone: f.phone, date: f.date, timeFrom: f.timeFrom, timeTo: f.timeTo, staff: f.staff, service: f.service, consent })
      toast(`${r.data.date.slice(5).replace('-', '/')} 대기 ${r.data.order}번 · 손님에게 방문자 앱 코드 ${r.data.accessCode}를 알려 주세요`)
      nav('wait')
    } catch (er) { const x = er as ApiErr; setServer(x.fieldErrors); toast(x.message) } finally { setBusy(false) }
  }

  return (
    <form className="form" noValidate onSubmit={ev => { ev.preventDefault(); save() }}>
      <SubBar title="대기자 등록" onBack={() => back('wait')} />
      <div className="field"><label htmlFor="wn">고객명 <em>*</em></label>
        <input id="wn" className={`inp ${msg('customerName') ? 'err' : ''}`} value={f.customerName} placeholder="홍길동" autoComplete="off" onChange={ev => { set('customerName', ev.target.value); setCq(ev.target.value) }} />
        <p className="msg">{msg('customerName')}</p></div>
      <div className="field"><label htmlFor="wp">휴대폰 <em>*</em></label>
        <input id="wp" className={`inp ${msg('phone') ? 'err' : ''}`} value={f.phone} inputMode="tel" placeholder="010-0000-0000" autoComplete="off" onChange={ev => { set('phone', hyphen(ev.target.value)); setCq(ev.target.value) }} />
        <CustSuggest shopId={shop?.id} q={cq} onPick={c => { set('customerName', c.name || f.customerName); set('phone', c.phone); setCq('') }} />
        <p className="msg">{msg('phone')}</p></div>
      <div className="field"><label htmlFor="wd">희망 날짜 <em>*</em></label>
        <input id="wd" type="date" className="inp" value={f.date} min={todayKst()} onChange={ev => set('date', ev.target.value)} /></div>

      <div className="field" style={{ marginTop: 14 }}><label>가능한 시간대 <em>*</em> <span className="opt">이 사이에 빈자리가 나면 제안</span></label>
        <div className="pick" style={{ marginBottom: 8 }}>
          {[['오전', '09:00', '12:00'], ['오후', '12:00', '18:00'], ['저녁', '18:00', '21:00'], ['하루 종일', '09:00', '21:00']].map(([t, a, b]) => {
            const past = `${f.date} ${b}` <= nowSlot()  // 오늘 이미 지난 시간대는 고를 수 없게
            return <button type="button" key={t} disabled={past} className={`fchip ${f.timeFrom === a && f.timeTo === b ? 'on' : ''}`} onClick={() => quick(a, b)}>{t}{past ? ' (지남)' : ''}</button>
          })}
        </div>
        <div className="grid2">
          <div><input aria-label="시작 시간" type="time" step={600} className={`inp ${msg('timeFrom') ? 'err' : ''}`} value={f.timeFrom} onChange={ev => set('timeFrom', ev.target.value)} /><p className="msg">{msg('timeFrom')}</p></div>
          <div><input aria-label="끝 시간" type="time" step={600} className={`inp ${msg('timeTo') ? 'err' : ''}`} value={f.timeTo} onChange={ev => set('timeTo', ev.target.value)} /><p className="msg">{msg('timeTo')}</p></div>
        </div>
      </div>

      {shop && shop.staff.length > 0 && (
        <div className="field"><label>{shop.staffLabel}</label>
          <Chips items={shop.staff} value={f.staff} onChange={v => set('staff', v)} anyLabel="아무나" label={shop.staffLabel} error={server.staff} /></div>
      )}
      {shop && shop.services.length > 0 && (
        <div className="field"><label>{shop.serviceLabel} <span className="opt">선택</span></label>
          <Chips items={shop.services} value={f.service} onChange={v => set('service', f.service === v ? '' : v)} label={shop.serviceLabel} /></div>
      )}
      <label className={`consent ${msg('consent') ? 'err' : ''}`}>
        <input type="checkbox" checked={consent} onChange={ev => setConsent(ev.target.checked)} />
        <span><b>[필수] 손님에게 개인정보 수집·문자 수신 동의를 받았어요</b><br />빈자리가 나면 안내 문자를 보내는 데만 써요. 동의한 시각이 함께 저장돼요.<br /><em>※ 법적 문구는 매장이 검토해 확정해야 해요</em></span>
      </label>
      <p className="msg">{msg('consent')}</p>
      <div className="infobox"><p>이 시간대에 빈자리가 나면 먼저 등록한 순서대로 <b>"1(예약)/2(거절)"</b> 문자가 가요. (지금은 실제 발송 없이 화면에만 보여요)</p></div>
      <div className="dock"><button type="submit" className="btn pri wide" disabled={busy}>{busy ? '등록 중…' : '대기자 등록'}</button></div>
    </form>
  )
}
