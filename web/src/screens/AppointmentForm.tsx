import { useEffect, useState } from 'react'
import { api, ApiErr, hyphen, PHONE_RE, todayKst, type Appt } from '../api'
import { Icon } from '../icons'
import { back, ErrorBox, nav, Skeleton, SubBar, toast } from '../ui'
import { Chips, useShop } from '../shop'
import { CustSuggest } from '../cust'

/* UI-03 예약 등록/수정 폼 — 폰 기본 날짜·시간 선택기 사용 (docs 디자인 시스템 4장) */
type F = { customerName: string; phone: string; date: string; time: string; service: string; staff: string; note: string }
type Touched = Partial<Record<keyof F, boolean>>

function check(f: F, needStaff: boolean, staffLabel: string) {
  const e: Partial<Record<keyof F | 'slotAt', string>> = {}
  if (needStaff && !f.staff) e.staff = `${staffLabel}를 골라 주세요`
  if (!f.customerName.trim()) e.customerName = '이름을 입력해 주세요'
  if (!PHONE_RE.test(f.phone)) e.phone = '010-0000-0000 형식으로 입력해 주세요'
  if (!f.date) e.date = '날짜를 골라 주세요'
  if (!f.time) e.time = '시간을 골라 주세요'
  return e
}

export default function AppointmentForm({ id, presetDate, preset }: { id?: number; presetDate?: string; preset?: URLSearchParams }) {
  const edit = id !== undefined
  const { shop } = useShop()
  const [f, setF] = useState<F>({ customerName: preset?.get('name') || '', phone: preset?.get('phone') || '', date: presetDate || todayKst(), time: '', service: '', staff: '', note: '' })
  const [orig, setOrig] = useState<Appt | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [touched, setTouched] = useState<Touched>({})
  const [serverErr, setServerErr] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [consent, setConsent] = useState(false)
  const [consentTouched, setConsentTouched] = useState(false)
  const [cq, setCq] = useState('')
  const [taken, setTaken] = useState<{ time: string; name: string; id: number; staff: string }[]>([])
  const shopId = orig?.shopId ?? shop?.id
  const sh = useShop().shops.find(x => x.id === shopId) ?? shop

  useEffect(() => {
    if (!edit) return
    api.get(id).then(r => {
      const a = r.data
      setOrig(a)
      setF({ customerName: a.customerName, phone: a.phone || '', date: a.slotAt.slice(0, 10), time: a.slotAt.slice(11), service: a.service, staff: a.staff, note: a.note })
    }).catch(e => setLoadErr((e as Error).message))
  }, [edit, id])

  // 고른 날짜에 이미 잡힌 시간 (활성 예약만) — 저장 전에 미리 보여 준다
  useEffect(() => {
    if (!f.date || !shopId) return
    let alive = true
    api.list({ shopId, dateFrom: f.date, dateTo: f.date, status: 'booked,confirmed,offered', pageSize: 100 })
      .then(r => alive && setTaken(r.data.filter(a => a.id !== id).map(a => ({ time: a.slotAt.slice(11), name: a.customerName, id: a.id, staff: a.staff }))))
      .catch(() => alive && setTaken([]))
    return () => { alive = false }
  }, [f.date, id, shopId])

  const needStaff = !!sh && sh.staff.length > 0
  const errs = check(f, needStaff, sh?.staffLabel ?? '담당자')
  const mine = needStaff ? taken.filter(t => t.staff === f.staff) : taken  // 담당자별 1건
  const clash = (!needStaff || f.staff) ? mine.find(t => t.time === f.time) : undefined
  const set = (k: keyof F, v: string) => { setF(p => ({ ...p, [k]: v })); setServerErr(p => { const n = { ...p }; delete n[k]; if (k === 'date' || k === 'time') delete n.slotAt; return n }) }
  const show = (k: keyof F) => (touched[k] && errs[k]) || serverErr[k] || ((k === 'time') && serverErr.slotAt) || ''
  const consentErr = !edit && !consent ? '손님 동의를 받고 체크해 주세요' : ''
  const valid = Object.keys(errs).length === 0 && !clash && !consentErr

  async function save() {
    setTouched({ customerName: true, phone: true, date: true, time: true, staff: true }); setConsentTouched(true)
    if (!valid) return
    setBusy(true)
    const body = { customerName: f.customerName.trim(), phone: f.phone, slotAt: `${f.date} ${f.time}`, service: f.service, staff: f.staff, note: f.note.trim() }
    try {
      const r = edit ? await api.update(id, body) : await api.create({ ...body, shopId: shopId!, consent })
      try { sessionStorage.setItem('appts.date', f.date) } catch { /* 무시 */ }
      toast(edit ? '예약을 고쳤어요' : '예약을 저장했어요 · 24시간·2시간 전 알림 대상이 됩니다')
      nav(`appts/${r.data.id}`)
    } catch (e) {
      const er = e as ApiErr
      setServerErr(er.fieldErrors || {})
      toast(er.message)
    } finally { setBusy(false) }
  }

  if (edit && loadErr) return <><SubBar title="예약 수정" onBack={() => back('appts')} /><ErrorBox msg={loadErr} /></>
  if (edit && !orig) return <><SubBar title="예약 수정" onBack={() => back('appts')} /><Skeleton n={4} /></>
  if (orig && !['booked', 'confirmed'].includes(orig.status))
    return <><SubBar title="예약 수정" onBack={() => back('appts')} /><div className="card empty"><h2>고칠 수 없는 예약이에요</h2><p>확인대기·예약확정 상태만 고칠 수 있어요</p><button className="btn sec2" style={{ marginTop: 12 }} onClick={() => nav(`appts/${id}`)}>상세로 돌아가기</button></div></>

  return (
    <form className="form" onSubmit={e => { e.preventDefault(); save() }} noValidate>
      <SubBar title={edit ? '예약 수정' : '예약 등록'} onBack={() => back('appts')} />

      <div className="field">
        <label htmlFor="nm">고객명 <em>*</em></label>
        <input id="nm" className={`inp ${show('customerName') ? 'err' : ''}`} value={f.customerName} autoComplete="off" placeholder="홍길동"
          onChange={e => { set('customerName', e.target.value); setCq(e.target.value) }} onBlur={() => setTouched(t => ({ ...t, customerName: true }))} />
        <p className="msg">{show('customerName')}</p>
      </div>

      <div className="field">
        <label htmlFor="ph">휴대폰 <em>*</em></label>
        <input id="ph" className={`inp ${show('phone') ? 'err' : ''}`} value={f.phone} inputMode="tel" autoComplete="off" placeholder="010-0000-0000"
          onChange={e => { set('phone', hyphen(e.target.value)); setCq(e.target.value) }} onBlur={() => setTouched(t => ({ ...t, phone: true }))} />
        {!edit && <CustSuggest shopId={shopId} q={cq} onPick={c => { set('customerName', c.name || f.customerName); set('phone', c.phone); setCq('') }} />}
        <p className={`msg ${!show('phone') && PHONE_RE.test(f.phone) ? 'ok' : ''}`}>{show('phone') || (PHONE_RE.test(f.phone) ? '이 번호로 예약 알림이 가요' : '')}</p>
      </div>

      <div className="grid2">
        <div className="field">
          <label htmlFor="dt">예약일 <em>*</em></label>
          <input id="dt" type="date" className={`inp ${show('date') ? 'err' : ''}`} value={f.date} min={edit ? undefined : todayKst()}
            onChange={e => set('date', e.target.value)} onBlur={() => setTouched(t => ({ ...t, date: true }))} />
          <p className="msg">{show('date')}</p>
        </div>
        <div className="field">
          <label htmlFor="tm">예약시간 <em>*</em></label>
          <input id="tm" type="time" className={`inp ${show('time') || clash ? 'err' : ''}`} value={f.time} step={600}
            onChange={e => set('time', e.target.value)} onBlur={() => setTouched(t => ({ ...t, time: true }))} />
          <p className="msg">{clash ? `${clash.time}은 ${clash.name}님 예약이 있어요` : show('time')}</p>
        </div>
      </div>

      {sh && sh.services.length > 0 && (
        <div className="field"><label>{sh.serviceLabel} <span className="opt">선택</span></label>
          <Chips items={sh.services} value={f.service} onChange={v => set('service', f.service === v ? '' : v)} label={sh.serviceLabel} /></div>
      )}
      {needStaff && (
        <div className="field"><label>{sh!.staffLabel} <em>*</em></label>
          <Chips items={sh!.staff} value={f.staff} onChange={v => set('staff', v)} label={sh!.staffLabel} error={show('staff')} /></div>
      )}

      {mine.length > 0 && (!needStaff || f.staff) && (
        <div className="taken" aria-live="polite">
          <b><Icon name="clock" />{needStaff ? `${f.staff} ${sh!.staffLabel}의 ` : '이 날 '}이미 잡힌 시간</b>
          <div>{[...mine].sort((a, b) => a.time.localeCompare(b.time)).map(t => <span key={t.id} className={t.time === f.time ? 'hit' : ''}>{t.time}</span>)}</div>
        </div>
      )}

      <div className="field">
        <label htmlFor="nt">메모 <span className="opt">선택</span></label>
        <textarea id="nt" className="inp" rows={3} maxLength={200} value={f.note} placeholder="요청 사항이나 시술·진료 내용"
          onChange={e => set('note', e.target.value)} />
        <p className="msg hint">{f.note.length}/200</p>
      </div>

      {!edit && <>
        <label className={`consent ${consentTouched && consentErr ? 'err' : ''}`}>
          <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />
          <span><b>[필수] 손님에게 개인정보 수집·문자 수신 동의를 받았어요</b><br />
            이름·휴대폰·예약 일시를 예약 알림과 빈자리 안내 문자에만 써요. 동의한 시각이 함께 저장돼요.<br />
            <em>※ 법적 문구는 매장이 검토해 확정해야 해요 (설계 단계 안내문)</em></span>
        </label>
        <p className="msg">{consentTouched ? consentErr : ''}</p>
      </>}
      {edit && orig?.consentAt && <p className="msg hint" style={{ textAlign: 'left' }}>동의 받음 · {orig.consentAt.replace('T', ' ').slice(0, 16)}</p>}

      <div className="dock">
        {clash
          ? <button type="button" className="btn ghost wide" onClick={() => nav(`wait/new?${new URLSearchParams({ name: f.customerName, phone: f.phone, date: f.date, time: f.time, staff: f.staff, service: f.service })}`)}>이 시간 대기자로 등록</button>
          : <button type="submit" className="btn pri wide" disabled={busy}>{busy ? '저장 중…' : edit ? '수정 저장' : '예약 저장'}</button>}
      </div>
    </form>
  )
}
