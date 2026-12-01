import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, ApiErr, type Industry, type Preset, type Shop, type ShopEdit } from '../api'
import { Icon } from '../icons'
import { nav, Sheet, toast } from '../ui'
import { IND, indIcon, useShop } from '../shop'

/* UI-07 설정 (9단계): 매장 이름·업종, 쓰는 방식(예약/현장 순번/인원), 항목·담당자 목록,
   알림 시점·제안 유효시간·문구(미리보기), 발송 실패 시험, 새 매장 만들기 */
const HOURS = [72, 48, 24, 12, 6, 3, 2, 1]
const MINUTES = [10, 15, 20, 30, 60]
const INDS: Industry[] = ['salon', 'clinic', 'restaurant', 'bank', 'public', 'etc']
type Draft = Required<Pick<Shop, 'name' | 'industry' | 'serviceLabel' | 'staffLabel' | 'services' | 'staff' | 'template' | 'remindHoursBefore' | 'offerValidMinutes' | 'apptEnabled' | 'queueEnabled' | 'partyEnabled' | 'openTime' | 'closeTime' | 'slotMinutes'>>
const pick = (s: Shop): Draft => ({ name: s.name, industry: s.industry, serviceLabel: s.serviceLabel, staffLabel: s.staffLabel, services: s.services, staff: s.staff, template: s.template,
  remindHoursBefore: s.remindHoursBefore, offerValidMinutes: s.offerValidMinutes, apptEnabled: s.apptEnabled, queueEnabled: s.queueEnabled, partyEnabled: s.partyEnabled, openTime: s.openTime, closeTime: s.closeTime, slotMinutes: s.slotMinutes })

function ListEdit({ label, items, onChange }: { label: string; items: string[]; onChange: (v: string[]) => void }) {
  const [v, setV] = useState('')
  const add = () => { const t = v.trim(); if (t && !items.includes(t)) onChange([...items, t]); setV('') }
  return (
    <>
      <div className="pick" style={{ marginBottom: 8 }}>
        {items.length === 0 && <span className="muted" style={{ fontSize: 13 }}>없음 (나누지 않음)</span>}
        {items.map(i => <span key={i} className="fchip on">{i}<button type="button" className="chipx" aria-label={`${i} 빼기`} onClick={() => onChange(items.filter(x => x !== i))}><Icon name="x" /></button></span>)}
      </div>
      <div className="addrow">
        <input className="inp" value={v} maxLength={20} placeholder={`${label} 추가`} onChange={e => setV(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} aria-label={`${label} 추가`} />
        <button type="button" className="btn sec2" onClick={add} disabled={!v.trim()}>추가</button>
      </div>
    </>
  )
}

function Switch({ on, label, sub, onClick, disabled }: { on: boolean; label: string; sub: string; onClick: () => void; disabled?: boolean }) {
  return (
    <div className="setrow">
      <div><b>{label}</b><small>{sub}</small></div>
      <button type="button" className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick} />
    </div>
  )
}

export default function Settings() {
  const { shop, reload, choose } = useShop()
  const [f, setF] = useState<Draft | null>(null)
  const [fe, setFe] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [presets, setPresets] = useState<Preset[]>([])
  const [preview, setPreview] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [nn, setNn] = useState({ name: '', industry: '' as Industry | '' })
  const [nfe, setNfe] = useState<Record<string, string>>({})
  const [indAsk, setIndAsk] = useState<Industry | 'again' | null>(null)

  useEffect(() => { if (shop) { setF(pick(shop)); setFe({}) } }, [shop])
  useEffect(() => { api.presets().then(r => setPresets(r.data)).catch(() => {}) }, [])
  useEffect(() => {
    if (!shop || !f) return
    const t = setTimeout(() => api.preview(shop.id, f.template).then(r => setPreview(r.data.text)).catch(() => setPreview('')), 300)
    return () => clearTimeout(t)
  }, [shop, f?.template])  // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback(<K extends keyof Draft>(k: K, v: Draft[K]) => { setF(x => (x ? { ...x, [k]: v } : x)); setFe(e => ({ ...e, [k]: '' })) }, [])
  const changed = useMemo(() => {
    if (!shop || !f) return {} as ShopEdit
    const base = pick(shop); const out: ShopEdit = {}
    for (const k of Object.keys(f) as (keyof Draft)[]) if (JSON.stringify(f[k]) !== JSON.stringify(base[k])) (out as Record<string, unknown>)[k] = f[k]
    return out
  }, [shop, f])
  const dirty = Object.keys(changed).length > 0

  if (!shop || !f) return null

  // 업종 바꾸기 = 그 업종 기본값으로 통째 교체 (바로 저장). 고치던 다른 설정은 먼저 저장하게 한다
  async function applyIndustry() {
    if (!indAsk) return
    try {
      const r = indAsk === 'again' ? await api.reapplyPreset(shop!.id) : await api.patchShop(shop!.id, { industry: indAsk })
      setIndAsk(null); reload(); toast(`${IND[r.data.industry]} 기본값으로 바꿨어요 · 필요하면 아래에서 고치세요`)
    } catch (e) { toast((e as Error).message) }
  }

  async function save() {
    setBusy(true)
    try {
      await api.patchShop(shop!.id, changed)
      toast('설정을 저장했어요'); reload()
    } catch (e) {
      const x = e as ApiErr; setFe(x.fieldErrors || {}); toast(x.message)
    } finally { setBusy(false) }
  }
  async function toggleFail() {
    try { const r = await api.patchShop(shop!.id, { sendFailTest: !shop!.sendFailTest }); toast(r.data.sendFailTest ? '발송 실패 시험을 켰어요' : '발송 실패 시험을 껐어요'); reload() }
    catch (e) { toast((e as Error).message) }
  }
  async function createShop() {
    try {
      const r = await api.createShop({ name: nn.name, industry: nn.industry })
      setNewOpen(false); setNn({ name: '', industry: '' }); setNfe({})
      choose(r.data.id); reload(); toast(`'${r.data.name}' 매장을 만들었어요`)
    } catch (e) { setNfe((e as ApiErr).fieldErrors || {}) }
  }
  const toggleHour = (h: number) => set('remindHoursBefore', f.remindHoursBefore.includes(h) ? f.remindHoursBefore.filter(x => x !== h) : [...f.remindHoursBefore, h].sort((a, b) => b - a))

  return (
    <>
      <h2 className="sec">매장</h2>
      <div className="card">
        <div className="field"><label htmlFor="sn">매장 이름</label>
          <input id="sn" className={`inp ${fe.name ? 'err' : ''}`} value={f.name} maxLength={40} onChange={e => set('name', e.target.value)} /><p className="msg">{fe.name}</p></div>
        <div className="field"><label>업종</label>
          <div className="pick">{INDS.map(i => <button key={i} type="button" className={`fchip ${shop.industry === i ? 'on' : ''}`} aria-pressed={shop.industry === i} onClick={() => i !== shop.industry && setIndAsk(i)}><Icon name={indIcon(i)} />{IND[i]}</button>)}</div>
          <p className="caption" style={{ marginTop: 8 }}>업종을 바꾸면 호칭·항목·담당·쓰는 방식·영업시간이 그 업종 기본값으로 한꺼번에 바뀌어요. <button type="button" className="linkbtn" onClick={() => setIndAsk('again')}>지금 업종 기본값 다시 채우기</button></p>
        </div>
      </div>

      <h2 className="sec">쓰는 방식</h2>
      <div className="card setlist">
        <Switch on={f.apptEnabled} label="시간 예약" sub="날짜·시간을 정해 받는 예약 (알림·빈자리 대기 포함)" onClick={() => set('apptEnabled', !f.apptEnabled)} />
        <Switch on={f.queueEnabled} label="현장 순번" sub="오면 번호만 받고 순서대로 호출 (식당·은행·관공서)" onClick={() => set('queueEnabled', !f.queueEnabled)} />
        {f.queueEnabled && <Switch on={f.partyEnabled} label="인원 수 받기" sub="순번 등록 때 몇 명인지 고름 (식당)" onClick={() => set('partyEnabled', !f.partyEnabled)} />}
        <p className="msg">{fe.queueEnabled}</p>
      </div>

      <h2 className="sec">항목</h2>
      <div className="card">
        <div className="field"><label htmlFor="sl">항목 호칭 <span className="opt">예: 시술, 진료과, 업무, 좌석</span></label>
          <input id="sl" className={`inp ${fe.serviceLabel ? 'err' : ''}`} value={f.serviceLabel} maxLength={10} onChange={e => set('serviceLabel', e.target.value)} /><p className="msg">{fe.serviceLabel}</p></div>
        <ListEdit label={f.serviceLabel || '항목'} items={f.services} onChange={v => set('services', v)} />
        <div className="field" style={{ marginTop: 18 }}><label htmlFor="stl">담당 호칭 <span className="opt">예: 디자이너, 의사, 창구</span></label>
          <input id="stl" className={`inp ${fe.staffLabel ? 'err' : ''}`} value={f.staffLabel} maxLength={10} onChange={e => set('staffLabel', e.target.value)} /><p className="msg">{fe.staffLabel}</p></div>
        <ListEdit label={f.staffLabel || '담당'} items={f.staff} onChange={v => set('staff', v)} />
        <p className="caption" style={{ marginTop: 8 }}>담당 목록이 있으면 예약할 때 꼭 골라야 해요. 비워 두면 나누지 않아요.</p>
      </div>

      {f.apptEnabled && <>
        <h2 className="sec">영업시간 <small>손님 예약 신청에 쓰는 시간</small></h2>
        <div className="card">
          <div className="row2">
            <div className="field" style={{ flex: 1 }}><label htmlFor="ot">여는 시간</label><input id="ot" type="time" className={`inp ${fe.openTime ? 'err' : ''}`} value={f.openTime} onChange={e => set('openTime', e.target.value)} /><p className="msg">{fe.openTime}</p></div>
            <div className="field" style={{ flex: 1 }}><label htmlFor="ct">닫는 시간</label><input id="ct" type="time" className={`inp ${fe.closeTime ? 'err' : ''}`} value={f.closeTime} onChange={e => set('closeTime', e.target.value)} /><p className="msg">{fe.closeTime}</p></div>
          </div>
          <div className="field"><label>예약 간격</label>
            <div className="pick">{[10, 15, 20, 30, 60].map(m => <button key={m} type="button" className={`fchip ${f.slotMinutes === m ? 'on' : ''}`} aria-pressed={f.slotMinutes === m} onClick={() => set('slotMinutes', m)}>{m}분</button>)}</div><p className="msg">{fe.slotMinutes}</p></div>
        </div>
        <h2 className="sec">알림</h2>
        <div className="card">
          <div className="field"><label>예약 몇 시간 전에 알릴까요 <span className="opt">여러 개 선택</span></label>
            <div className="pick">{HOURS.map(h => <button key={h} type="button" className={`fchip ${f.remindHoursBefore.includes(h) ? 'on' : ''}`} aria-pressed={f.remindHoursBefore.includes(h)} onClick={() => toggleHour(h)}>{h}시간 전</button>)}</div>
            <p className="msg">{fe.remindHoursBefore}</p></div>
          <div className="field"><label>빈자리 제안 유효시간</label>
            <div className="pick">{MINUTES.map(m => <button key={m} type="button" className={`fchip ${f.offerValidMinutes === m ? 'on' : ''}`} aria-pressed={f.offerValidMinutes === m} onClick={() => set('offerValidMinutes', m)}>{m}분</button>)}</div>
            <p className="msg">{fe.offerValidMinutes}</p></div>
          <div className="field"><label htmlFor="tp">알림 문구 <span className="opt">{'{shop} 매장 · {name} 손님 · {when} 예약 시간'}</span></label>
            <textarea id="tp" className={`inp ${fe.template ? 'err' : ''}`} value={f.template} maxLength={300} onChange={e => set('template', e.target.value)} /><p className="msg">{fe.template}</p>
            {preview && <div className="preview"><small>미리보기</small><p>{preview}</p></div>}</div>
        </div>
      </>}

      <h2 className="sec">시험</h2>
      <div className="card setlist">
        <Switch on={shop.sendFailTest} label="발송 실패 시험" sub="켜면 알림 발송이 일부러 실패해요 (바로 적용)" onClick={toggleFail} />
        {shop.sendFailTest && <button className="btn sec2 wide" onClick={() => nav('noti')}><Icon name="bell" />알림 탭에서 결과 보기</button>}
      </div>

      <h2 className="sec">매장 추가</h2>
      <button className="card linkcard tap" onClick={() => setNewOpen(true)}>
        <span className="si"><Icon name="plus" /></span><span><b>새 매장 만들기</b><small>이름과 업종만 고르면 기본값이 채워져요</small></span><Icon name="chev" />
      </button>

      {dirty && <div className="dock">
        <button className="btn ghost" onClick={() => { setF(pick(shop)); setFe({}) }}>되돌리기</button>
        <button className="btn pri" disabled={busy} onClick={save}>{busy ? '저장 중…' : '저장'}</button>
      </div>}

      <Sheet open={!!indAsk} onClose={() => setIndAsk(null)} label="업종 바꾸기">
        {indAsk && (() => { const p = presets.find(x => x.industry === (indAsk === 'again' ? shop.industry : indAsk)); return <>
          <h3>{indAsk === 'again' ? `${IND[shop.industry]} 기본값 다시 채우기` : `${IND[shop.industry]} → ${IND[indAsk]}(으)로 바꾸기`}</h3>
          <p>아래처럼 한꺼번에 바뀌어요. 지난 예약·손님 명부는 그대로 남아요.</p>
          {p && <div className="card list" style={{ boxShadow: 'none', border: '1px solid var(--border)' }}>
            <div className="hrow"><b>{p.serviceLabel}</b><p>{p.services.join(', ') || '없음'}</p></div>
            <div className="hrow"><b>{p.staffLabel}</b><p>{p.staff.join(', ') || '나누지 않음'}</p></div>
            <div className="hrow"><b>쓰는 방식</b><p>{[p.apptEnabled && '시간 예약', p.queueEnabled && '현장 순번', p.partyEnabled && '인원 수'].filter(Boolean).join(' + ')}</p></div>
            <div className="hrow"><b>영업시간</b><p>{p.openTime}~{p.closeTime} · {p.slotMinutes}분 간격</p></div>
          </div>}
          {dirty && <p className="msg">저장 안 한 다른 설정은 사라져요.</p>}
          <div className="btns"><button className="btn ghost" onClick={() => setIndAsk(null)}>그만두기</button><button className="btn pri" onClick={applyIndustry}>바꾸기</button></div>
        </> })()}
      </Sheet>

      <Sheet open={newOpen} onClose={() => setNewOpen(false)} label="새 매장 만들기">
        <h3>새 매장 만들기</h3>
        <div className="field"><label htmlFor="nn">매장 이름</label>
          <input id="nn" className={`inp ${nfe.name ? 'err' : ''}`} value={nn.name} maxLength={40} placeholder="예: 역삼 국밥" onChange={e => setNn(x => ({ ...x, name: e.target.value }))} /><p className="msg">{nfe.name}</p></div>
        <div className="field"><label>업종</label>
          <div className="pick">{INDS.map(i => <button key={i} type="button" className={`fchip ${nn.industry === i ? 'on' : ''}`} aria-pressed={nn.industry === i} onClick={() => setNn(x => ({ ...x, industry: i }))}><Icon name={indIcon(i)} />{IND[i]}</button>)}</div>
          <p className="msg">{nfe.industry}</p>
          {nn.industry && presets.find(p => p.industry === nn.industry) && (() => { const p = presets.find(x => x.industry === nn.industry)!; return <p className="caption">{p.serviceLabel}: {p.services.join(', ') || '없음'} · {p.staffLabel}: {p.staff.join(', ') || '없음'} · {[p.apptEnabled && '시간 예약', p.queueEnabled && '현장 순번'].filter(Boolean).join(' + ')}</p> })()}
        </div>
        <div className="btns"><button className="btn pri" onClick={createShop}>만들기</button></div>
      </Sheet>
    </>
  )
}
