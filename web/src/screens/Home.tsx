import { useEffect, useState } from 'react'
import { Icon } from '../icons'

const API = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''

type Health = { status: string; version: string; now: string; smsSending: string; db?: string; core: { slotFormat: string; defaultRemindHours: number[]; defaultOfferMinutes: number } }
type State = { kind: 'loading' } | { kind: 'ok'; data: Health; ms: number } | { kind: 'err'; msg: string }

const STEPS = [
  ['뼈대·탭 6개·첫 배포', '완료'],
  ['예약 API', '지금 확인 중 · 등록·목록·상세·수정, 중복 슬롯 차단'],
  ['예약 화면', '목록·필터·등록 폼·상세'],
  ['상태 처리', '확인·취소·방문완료·노쇼'],
  ['대기자', '등록·제안·수락/거절·만료'],
  ['알림 센터', '24h/2h 발송 대상·이력·재시도'],
  ['손님 답장', '1=확인, 2=취소 → 대기자 제안'],
  ['노쇼 분석', '노쇼율·손님별 이력'],
  ['홈·설정', '오늘 요약, 알림 시점·문구'],
  ['마무리', '데스크톱·접근성·전체 시험'],
]

export default function Home() {
  const [s, setS] = useState<State>({ kind: 'loading' })
  const check = async () => {
    setS({ kind: 'loading' })
    const t0 = performance.now()
    try {
      if (!API) throw new Error('서버 주소(VITE_API_BASE)가 설정되지 않았어요')
      const r = await fetch(`${API}/api/v1/health`)
      if (!r.ok) throw new Error(`서버 응답 ${r.status}`)
      const j = await r.json()
      setS({ kind: 'ok', data: j.data, ms: Math.round(performance.now() - t0) })
    } catch (e) {
      setS({ kind: 'err', msg: e instanceof Error ? e.message : '연결 실패' })
    }
  }
  useEffect(() => { check() }, [])

  return (
    <>
      <section className="hero">
        <div className="lbl">병원·미용실 노쇼 방지 예약 알림</div>
        <div className="big">노쇼는 줄이고<br />빈자리는 채우고</div>
        <p>예약 알림 · 손님 답장 · 대기자 자동 제안</p>
      </section>

      <div className="card" aria-live="polite">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
          <b style={{ fontSize: 16 }}>서버 연결 상태</b>
          {s.kind === 'ok' && <span className="badge b-ok"><span className="dot" />정상</span>}
          {s.kind === 'err' && <span className="badge b-err"><span className="dot" />연결 안 됨</span>}
          {s.kind === 'loading' && <span className="badge b-warn"><span className="dot" />확인 중</span>}
        </div>
        {s.kind === 'loading' && <p style={{ color: 'var(--muted)', fontSize: 13 }}>무료 서버가 잠들어 있으면 깨어나는 데 30초~1분 걸릴 수 있어요.</p>}
        {s.kind === 'err' && <p style={{ color: 'var(--danger)', fontSize: 13 }}>{s.msg}</p>}
        {s.kind === 'ok' && <>
          <div className="row"><span>응답 시간</span><b>{s.ms}ms</b></div>
          <div className="row"><span>서버 버전</span><b>{s.data.version}</b></div>
          <div className="row"><span>서버 시각(한국)</span><b>{s.data.now.replace('T', ' ').slice(0, 19)}</b></div>
          <div className="row"><span>알림 시점(기본)</span><b>{s.data.core.defaultRemindHours.join('시간 · ')}시간 전</b></div>
          <div className="row"><span>제안 유효시간</span><b>{s.data.core.defaultOfferMinutes}분</b></div>
          <div className="row"><span>DB(Supabase)</span><b style={{ color: s.data.db === 'ok' ? 'var(--success)' : 'var(--danger)' }}>{s.data.db === 'ok' ? '연결됨' : (s.data.db ?? '확인 안 됨')}</b></div>
          <div className="row"><span>문자 발송</span><b>실제 발송 안 함</b></div>
        </>}
        <button className="btn sec2" style={{ width: '100%', marginTop: 10 }} onClick={check}><Icon name="refresh" />다시 확인</button>
      </div>

      <h2 className="sec">개발 진행 (10단계)</h2>
      <div className="card">
        {STEPS.map(([t, d], i) => (
          <div key={t} className={`plan ${i === 1 ? 'now' : ''}`}>
            <span className="n">{i + 1}</span>
            <div><b>{t}</b><small>{d}</small></div>
          </div>
        ))}
      </div>
      <p className="note">2단계 배포본 · 메뉴 6개를 눌러 화면 이동을 확인하세요</p>
    </>
  )
}
