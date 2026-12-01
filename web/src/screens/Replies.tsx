import { useCallback, useEffect, useRef, useState } from 'react'
import { api, hyphen, PHONE_RE, type ReplyItem } from '../api'
import { Icon } from '../icons'
import { back, nav, SubBar } from '../ui'
import { useShop } from '../shop'

/* 7단계 매장용 답장 입력창: 전화·문자로 들은 손님 답을 넣으면 core.py 규칙대로 처리.
   제안 중이면 1·네=수락 / 2·아니오=거절, 아니면 1=확인 / 2·취소=취소(→대기자 제안) */
const QUICK = ['1', '2', '네', '아니오', '취소']

export default function Replies() {
  const { shop } = useShop()
  const [phone, setPhone] = useState('')
  const [text, setText] = useState('')
  const [items, setItems] = useState<ReplyItem[]>([])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const ok = PHONE_RE.test(phone)

  const load = useCallback(() => {
    if (!shop) return
    api.replyHistory(shop.id, ok ? phone : undefined).then(r => setItems(r.data.slice().reverse())).catch(() => setItems([]))
  }, [shop, phone, ok])
  useEffect(load, [load])
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }) }, [items])

  async function send(t: string) {
    if (!shop) return
    if (!ok) { setErr('먼저 손님 휴대폰 번호를 넣어 주세요'); return }
    if (!t.trim()) return
    setBusy(true); setErr('')
    try { await api.reply(shop.id, phone, t); setText(''); load() } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <>
      <SubBar title="손님 답장 넣기" onBack={() => back('noti')} />
      <div className="infobox"><Icon name="msg" /><p>손님이 전화·문자로 답하면 여기에 넣어 주세요. <b>1·네</b>는 확인·수락, <b>2·취소·아니오</b>는 취소·거절로 처리해요. (문자 업체가 연결되면 자동으로 들어와요)</p></div>
      <div className="field"><label htmlFor="rp">손님 휴대폰</label>
        <input id="rp" className={`inp ${err && !ok ? 'err' : ''}`} inputMode="tel" placeholder="010-0000-0000" value={phone} onChange={e => setPhone(hyphen(e.target.value))} /></div>

      <div className="chat">
        {items.length === 0 && <p className="muted" style={{ textAlign: 'center' }}>{ok ? '이 번호로 넣은 답장이 없어요' : '최근 답장 기록이 여기에 보여요'}</p>}
        {items.map(i => (
          <div key={i.id}>
            {!ok && <p className="who">{i.phoneMasked} · {i.createdAt.slice(11, 16)}{i.channel === 'webhook' ? ' · 문자 업체' : ''}</p>}
            <div className="bub me">{i.text}</div>
            <button className={`bub sys ${i.result ? '' : 'bad'}`} onClick={() => i.appointmentId && nav(`appts/${i.appointmentId}`)} disabled={!i.appointmentId}>{i.message}{i.appointmentId ? ' ›' : ''}</button>
          </div>
        ))}
        <div ref={end} />
      </div>

      <div className="pick" style={{ marginBottom: 8 }}>{QUICK.map(q => <button key={q} className="fchip" disabled={busy} onClick={() => send(q)}>{q}</button>)}</div>
      <form className="sendrow" onSubmit={e => { e.preventDefault(); send(text) }}>
        <input className="inp" placeholder="직접 입력 (예: 네 갈게요)" value={text} onChange={e => setText(e.target.value)} aria-label="답장 내용" />
        <button className="btn pri" disabled={busy || !text.trim()}><Icon name="send" /></button>
      </form>
      <p className="msg">{err}</p>
    </>
  )
}
