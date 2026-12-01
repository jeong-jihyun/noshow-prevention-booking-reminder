import { useCallback, useEffect, useState } from 'react'
import { api, dayLabel, type DueItem, type SendLog } from '../api'
import { Icon } from '../icons'
import { ErrorBox, nav, Skeleton, toast } from '../ui'
import { useShop } from '../shop'

/* UI-05 알림 센터: 발송 예정 / 발송 이력 / 재시도(실패), 지금 발송, 문구 미리보기.
   실제 문자는 보내지 않는다 (기록만). 10분마다 자동 발송(GitHub Actions)도 같은 일을 한다. */
type Seg = 'due' | 'log' | 'fail'

export default function Notifications() {
  const { shop } = useShop()
  const [seg, setSeg] = useState<Seg>('due')
  const [due, setDue] = useState<DueItem[] | null>(null)
  const [log, setLog] = useState<SendLog[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [failTest, setFailTest] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<string>('')

  const load = useCallback(() => {
    if (!shop) return
    setErr(null)
    Promise.all([api.due(shop.id), api.sendLog(shop.id)]).then(([d, l]) => {
      setDue(d.data); setFailTest(!!d.meta.sendFailTest); setLog(l.data); setCounts(l.meta.counts || {})
    }).catch(e => setErr((e as Error).message))
    api.preview(shop.id).then(r => setPreview(r.data.text)).catch(() => setPreview(''))
  }, [shop])
  useEffect(() => { setDue(null); setLog(null); load() }, [load])
  // 앱을 열 때 도는 자동 처리(발송 포함)가 끝나면 다시 읽는다
  useEffect(() => { window.addEventListener('ticked', load); return () => window.removeEventListener('ticked', load) }, [load])

  async function sendNow() {
    if (!shop) return
    setBusy(true)
    try {
      const r = await api.dispatch(shop.id)
      toast(r.data.failed ? `${r.data.sent}건 보냄 · ${r.data.failed}건 실패 (다음에 다시 보내요)` : r.data.sent ? `${r.data.sent}건 보냈어요 (기록만, 실제 문자 없음)` : '지금 보낼 알림이 없어요')
      setSeg(r.data.failed ? 'fail' : 'log'); load()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  const failed = (log || []).filter(l => l.result === 'failed')
  const retryCount = (due || []).filter(d => d.retry).length

  return (
    <>
      {failTest && <div className="done-note warn" style={{ marginBottom: 10 }}><Icon name="alert" />발송 실패 시험이 켜져 있어요. 모든 발송이 실패로 기록돼요 · <button className="linkbtn" onClick={() => nav('settings')}>설정에서 끄기</button></div>}
      <div className="infobox"><Icon name="bell" /><p>예약 <b>{shop?.remindHoursBefore.join('시간·')}시간 전</b>에 알림이 나가요. 이미 확인한 손님은 마지막 알림만 받아요. 10분마다 자동으로 보내고, 급하면 아래 <b>지금 발송</b>을 누르세요.</p></div>

      <button className="card linkcard tap" onClick={() => nav('noti/reply')}>
        <span className="si"><Icon name="msg" /></span>
        <span><b>손님 답장 넣기</b><small>전화·문자로 들은 1·2 답을 넣으면 확인·취소·제안 수락이 처리돼요</small></span><Icon name="chev" />
      </button>
      <div className="seg" role="tablist">
        {([['due', `발송 예정 ${due?.length ?? ''}`], ['log', `이력 ${counts.sent ?? 0}`], ['fail', `실패 ${counts.failed ?? 0}`]] as [Seg, string][]).map(([k, t]) =>
          <button key={k} role="tab" aria-selected={seg === k} className={seg === k ? 'on' : ''} onClick={() => setSeg(k)}>{t}</button>)}
      </div>

      {err && <ErrorBox msg={err} onRetry={load} />}
      {!err && (seg === 'due' ? due === null : log === null) && <Skeleton n={2} />}

      {seg === 'due' && due && (due.length === 0
        ? <div className="card empty"><div className="ico"><Icon name="bell" /></div><h2>지금 보낼 알림이 없어요</h2><p>알림 시점이 되면 여기에 올라와요</p></div>
        : due.map(d => <NoteCard key={`${d.appointmentId}-${d.hours}`} title={d.customerName} sub={`${d.phoneMasked} · ${slotText(d.slotAt)}`} tag={`${d.hours}시간 전`} retry={d.retry} text={d.text} onOpen={() => nav(`appts/${d.appointmentId}`)} />))}

      {seg === 'log' && log && (log.length === 0
        ? <div className="card empty"><h2>보낸 기록이 없어요</h2></div>
        : log.map(l => <NoteCard key={l.id} title={l.customerName} sub={`${l.phoneMasked} · ${l.createdAt.slice(5, 16).replace('T', ' ')}`} tag={l.kind === 'offer' ? '빈자리 제안' : l.kind === 'queue' ? '순번 호출' : `${l.hours}시간 전`} result={l.result} error={l.error} text={l.text} onOpen={l.appointmentId ? () => nav(`appts/${l.appointmentId}`) : undefined} />))}

      {seg === 'fail' && log && (failed.length === 0
        ? <div className="card empty"><div className="ico"><Icon name="check" /></div><h2>실패한 알림이 없어요</h2></div>
        : <>
          <p className="caption">실패한 알림은 '보냄'으로 기록하지 않아서 다음 발송 때 자동으로 다시 보내요{retryCount ? ` · 다시 보낼 대상 ${retryCount}건` : ''}</p>
          {failed.map(l => <NoteCard key={l.id} title={l.customerName} sub={`${l.phoneMasked} · ${l.createdAt.slice(5, 16).replace('T', ' ')}`} tag={`${l.hours}시간 전`} result="failed" error={l.error} text={l.text} />)}
        </>)}

      {preview && <>
        <h2 className="sec">문구 미리보기 <small>(내일 14:00 예약 손님 기준)</small></h2>
        <div className="bubble">{preview.split('\n').map((t, i) => <span key={i}>{t}<br /></span>)}</div>
        <p className="caption">문구 고치기는 9단계 설정에서 만들어요</p>
      </>}

      <div className="dock"><button className="btn pri wide" disabled={busy} onClick={sendNow}><Icon name="send" />{busy ? '보내는 중…' : `지금 발송${due?.length ? ` (${due.length}건)` : ''}`}</button></div>
    </>
  )
}

const slotText = (s: string) => { const l = dayLabel(s.slice(0, 10)); return `${l.md}(${l.wd}) ${s.slice(11)} 예약` }

function NoteCard({ title, sub, tag, text, retry, result, error, onOpen }: { title: string; sub: string; tag: string; text: string; retry?: boolean; result?: 'sent' | 'failed'; error?: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="card note-card">
      <div className="nhead">
        <button className="nmain" onClick={onOpen} disabled={!onOpen}><b>{title}</b><small>{sub}</small></button>
        <span className="badge s-booked">{tag}</span>
        {retry && <span className="badge s-offered">재시도</span>}
        {result && <span className={`badge ${result === 'sent' ? 's-confirmed' : 's-noshow'}`}>{result === 'sent' ? '보냄' : '실패'}</span>}
      </div>
      {error && <p className="nerr">{error}</p>}
      <button className="ntext" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? text : text.split('\n')[0]}{!open && text.includes('\n') ? ' …' : ''}</button>
    </div>
  )
}
