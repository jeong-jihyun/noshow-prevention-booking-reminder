import { useEffect, useState } from 'react'
import { Icon } from './icons'
import Home from './screens/Home'
import Placeholder from './screens/Placeholder'
import Appointments from './screens/Appointments'
import AppointmentForm from './screens/AppointmentForm'
import AppointmentDetail from './screens/AppointmentDetail'
import { Toaster } from './ui'
import Waitlist from './screens/Waitlist'
import WaitForm from './screens/WaitForm'
import Offer from './screens/Offer'
import { api } from './api'
import { ShopProvider, ShopSwitch } from './shop'
import { Customers, CustomerDetailView } from './screens/Customers'
import Scan from './screens/Scan'
import Notifications from './screens/Notifications'
import Settings from './screens/Settings'
import Replies from './screens/Replies'
import Stats from './screens/Stats'
import Queue from './screens/Queue'
import { useShop } from './shop'
import { Icon as Ic } from './icons'

/* docs UI 설계서 2장: 하단 탭 6개 (홈/예약/대기자/알림/분석/설정) */
export const TABS = [
  { id: 'home', label: '홈', icon: 'home', ui: 'UI-01', step: 9, desc: '오늘 예약 수, 확인 대기, 취소 슬롯, 제안 중, 오늘 타임라인' },
  { id: 'appts', label: '예약', icon: 'cal', ui: 'UI-02 · UI-03', step: 3, desc: '날짜·상태 필터 예약 목록, 예약 등록·상세, 확인/취소/방문완료' },
  { id: 'queue', label: '순번', icon: 'ticket', ui: '추가', step: 9, desc: '현장 순번: 번호만 눌러 1초 등록, 호출·입장·불참' },
  { id: 'wait', label: '빈자리', icon: 'wait', ui: 'UI-04', step: 5, desc: '슬롯별 대기 순번, 제안·수락·거절·만료, 남은 시간 표시' },
  { id: 'noti', label: '알림', icon: 'bell', ui: 'UI-05', step: 6, desc: '24시간·2시간 전 발송 대상, 문구 미리보기, 발송 이력·재시도' },
  { id: 'stats', label: '분석', icon: 'chart', ui: 'UI-06', step: 8, desc: '기간별 노쇼율, 방문완료·노쇼 건수, 손님별 이력' },
  { id: 'settings', label: '설정', icon: 'gear', ui: 'UI-07', step: 9, desc: '매장명, 알림 시점, 제안 유효시간, 문구 템플릿' },
] as const
export type TabId = (typeof TABS)[number]['id']

type Route = { tab: TabId; sub: string[]; query: URLSearchParams }
const parse = (): Route => {
  const raw = location.hash.replace(/^#\/?/, '')
  const [path, qs = ''] = raw.split('?')
  const [first, ...sub] = path.split('/').filter(Boolean)
  const tab = (TABS.find(t => t.id === first)?.id ?? 'home') as TabId
  return { tab, sub, query: new URLSearchParams(qs) }
}

export default function App() {
  const [route, setRoute] = useState<Route>(parse)
  const tab = route.tab
  // 화면을 열 때 자동 처리 한 번 (노쇼 판정 등). 실패해도 화면에는 영향 없음
  useEffect(() => { api.tick().then(() => window.dispatchEvent(new Event('ticked'))).catch(() => {}) }, [])  // 끝나면 화면들이 새로 읽음
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const go = (id: TabId) => { location.hash = id; window.scrollTo(0, 0) }
  const cur = TABS.find(t => t.id === tab)!

  // 손님 화면(예약 QR·대기 현황판)은 방문자용 앱으로 옮겼다 (VisitorApp)
  return (
    <ShopProvider>
    <div className="app">
      <nav className="tabbar" aria-label="주 메뉴">
        <div className="brand"><img src="/icon.svg" alt="" />노쇼제로</div>
        <Tabs tab={tab} go={go} />
      </nav>
      <main className="main">
        <div className={`page ${route.sub.length ? 'push' : ''}`} key={location.hash}>
          {route.sub.length === 0 && <header className="topbar"><h1><ShopSwitch />{cur.label}</h1>
            {tab === 'appts' && <div className="tbtns">
              <button className="ibtn labeled" onClick={() => { location.hash = 'appts/scan' }} aria-label="QR 방문 확인"><Ic name="scan" /><span>QR</span></button>
              <button className="ibtn labeled" onClick={() => { location.hash = 'appts/customers' }} aria-label="손님 명부"><Ic name="users" /><span>손님</span></button>
            </div>}</header>}
          <Screen r={route} cur={cur} />
        </div>
        <Toaster />
      </main>
    </div>
    </ShopProvider>
  )
}

/* 매장이 쓰는 방식에 맞춰 탭을 보여 준다: 예약을 안 쓰면 예약·빈자리 탭을, 순번을 안 쓰면 순번 탭을 숨긴다 */
function Tabs({ tab, go }: { tab: TabId; go: (id: TabId) => void }) {
  const { shop } = useShop()
  const vis = TABS.filter(t => !shop || ((t.id !== 'appts' && t.id !== 'wait') || shop.apptEnabled) && (t.id !== 'queue' || shop.queueEnabled))
  return <>{vis.map(t => (
    <button key={t.id} className="tab" aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
      <Icon name={t.icon} /><span>{t.label}</span>
    </button>
  ))}</>
}

function Screen({ r, cur }: { r: Route; cur: (typeof TABS)[number] }) {
  if (r.tab === 'home') return <Home />
  if (r.tab === 'appts') {
    const [a, b] = r.sub
    if (a === 'new') return <AppointmentForm presetDate={r.query.get('date') || undefined} preset={r.query} />
    if (a === 'customers') return b ? <CustomerDetailView k={b} /> : <Customers />
    if (a === 'scan') return <Scan />
    if (a && /^\d+$/.test(a)) return b === 'edit' ? <AppointmentForm id={Number(a)} /> : <AppointmentDetail id={Number(a)} />
    return <Appointments />
  }
  if (r.tab === 'wait') {
    const [a, b] = r.sub
    if (a === 'new') return <WaitForm preset={r.query} />
    if (a === 'offer' && b && /^\d+$/.test(b)) return <Offer id={Number(b)} />
    return <Waitlist />
  }
  if (r.tab === 'noti') return r.sub[0] === 'reply' ? <Replies /> : <Notifications />
  if (r.tab === 'stats') return <Stats />
  if (r.tab === 'queue') return <Queue />
  if (r.tab === 'settings') return <Settings />
  return <Placeholder tab={cur} />
}
