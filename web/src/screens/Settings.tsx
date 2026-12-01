import { useState } from 'react'
import { api } from '../api'
import { Icon } from '../icons'
import { nav, toast } from '../ui'
import { useShop } from '../shop'

/* UI-07 설정 — 6단계에서는 '발송 실패 시험' 스위치만. 매장명·알림 시점·문구·유효시간 편집은 9단계 */
export default function Settings() {
  const { shop, reload } = useShop()
  const [busy, setBusy] = useState(false)
  if (!shop) return null
  async function toggle() {
    setBusy(true)
    try {
      const r = await api.patchShop(shop!.id, { sendFailTest: !shop!.sendFailTest })
      toast(r.data.sendFailTest ? '발송 실패 시험을 켰어요 · 다음 발송부터 실패로 기록돼요' : '발송 실패 시험을 껐어요'); reload()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <>
      <h2 className="sec">알림 시험</h2>
      <div className="card setrow">
        <div><b>발송 실패 시험</b><small>켜면 알림 발송이 일부러 실패해요. '실패 → 다음에 자동 재시도' 흐름을 확인할 때만 켜세요.</small></div>
        <button className={`switch ${shop.sendFailTest ? 'on' : ''}`} role="switch" aria-checked={shop.sendFailTest} aria-label="발송 실패 시험" disabled={busy} onClick={toggle} />
      </div>
      {shop.sendFailTest && <button className="btn sec2 wide" onClick={() => nav('noti')}><Icon name="bell" />알림 탭에서 결과 보기</button>}
      <div className="card empty" style={{ marginTop: 14 }}>
        <div className="ico"><Icon name="gear" /></div>
        <h2>나머지 설정은 9단계에서 만들어요</h2>
        <p>매장명, 알림 시점(24h·2h), 문구, 제안 유효시간, 시술·디자이너 목록</p>
      </div>
    </>
  )
}
