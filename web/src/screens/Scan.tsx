import { useCallback, useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { api, ApiErr, dayLabel, type Appt } from '../api'
import { Icon } from '../icons'
import { back, nav, SubBar } from '../ui'
import { useShop } from '../shop'

/* 직원용 QR 찍기: 손님 휴대폰의 예약 QR을 카메라로 읽으면 방문완료 (방문완료는 QR로만).
   인정 시간: 예약 30분 전 ~ 30분 후 */
type Result = { ok: true; a: Appt } | { ok: false; msg: string; code: string; apptId?: string }

export default function Scan() {
  const { shop } = useShop()
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [camErr, setCamErr] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const busy = useRef(false)
  const last = useRef('')

  const handle = useCallback(async (text: string) => {
    if (busy.current || text === last.current) return
    busy.current = true; last.current = text
    try {
      const r = await api.checkin(text, shop?.id)
      setResult({ ok: true, a: r.data })
      try { navigator.vibrate?.(120) } catch { /* 진동 없는 기기 */ }
    } catch (e) {
      const x = e as ApiErr
      setResult({ ok: false, msg: x.message, code: x.code, apptId: x.fieldErrors?.appointment })
      try { navigator.vibrate?.([60, 60, 60]) } catch { /* 무시 */ }
    }
  }, [shop])

  useEffect(() => {
    let stream: MediaStream | null = null, raf = 0, stop = false
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) { setCamErr('이 브라우저는 카메라를 쓸 수 없어요. 휴대폰의 크롬·사파리에서 열어 주세요'); return }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
        if (stop || !video.current) return
        video.current.srcObject = stream
        await video.current.play()
        const tick = () => {
          const v = video.current, c = canvas.current
          if (v && c && v.readyState === v.HAVE_ENOUGH_DATA && !busy.current) {
            const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w) || 360
            c.width = w; c.height = h
            const ctx = c.getContext('2d', { willReadFrequently: true })!
            ctx.drawImage(v, 0, 0, w, h)
            const code = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
            if (code?.data) handle(code.data)
          }
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        const n = (e as DOMException).name
        setCamErr(n === 'NotAllowedError' ? '카메라 권한이 꺼져 있어요. 주소창 옆 자물쇠 → 카메라 → 허용으로 바꾼 뒤 새로 고침해 주세요' : '카메라를 켜지 못했어요. 다른 앱이 카메라를 쓰고 있지 않은지 확인해 주세요')
      }
    }
    start()
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()) }
  }, [handle])

  const next = () => { setResult(null); busy.current = false; last.current = '' }

  return (
    <>
      <SubBar title="QR 방문 확인" onBack={() => back('appts')} />
      <div className="scanbox">
        <video ref={video} playsInline muted aria-label="카메라 화면" />
        <canvas ref={canvas} hidden />
        <div className="frame" aria-hidden="true"><i /><i /><i /><i /></div>
        {camErr && <div className="camerr"><Icon name="alert" /><p>{camErr}</p></div>}
        {!camErr && !result && <p className="hint">손님 휴대폰의 예약 QR을 네모 안에 맞춰 주세요</p>}
      </div>
      <p className="caption">{shop?.name} · 예약 30분 전부터 30분 후까지 방문 확인돼요. 방문완료는 QR로만 할 수 있어요.</p>

      {result && (
        <div className={`card scanres ${result.ok ? 'ok' : 'bad'}`} role="status" aria-live="assertive">
          <span className="ri"><Icon name={result.ok ? 'check' : 'alert'} /></span>
          {result.ok ? (() => {
            const l = dayLabel(result.a.slotAt.slice(0, 10))
            return <><h2>{result.a.customerName}님 방문 확인</h2><p>{l.md}({l.wd}) {result.a.slotAt.slice(11)} · {[result.a.service, result.a.staff].filter(Boolean).join(' · ')}</p></>
          })() : <><h2>방문 확인 안 됨</h2><p>{result.msg}</p></>}
          <div className="row2">
            {result.ok && <button className="btn ghost" onClick={() => nav(`appts/${result.a.id}`)}>예약 보기</button>}
            {!result.ok && result.apptId && <button className="btn ghost" onClick={() => nav(`appts/${result.apptId}`)}>예약 보기</button>}
            <button className="btn pri" onClick={next}><Icon name="scan" />다음 손님 찍기</button>
          </div>
        </div>
      )}
    </>
  )
}
