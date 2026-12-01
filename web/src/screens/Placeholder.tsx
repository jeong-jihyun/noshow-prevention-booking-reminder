import { Icon } from '../icons'

type Tab = { label: string; icon: string; ui: string; step: number; desc: string }

export default function Placeholder({ tab }: { tab: Tab }) {
  return (
    <div className="card empty">
      <div className="ico"><Icon name={tab.icon} /></div>
      <h2>{tab.label} 화면은 {tab.step}단계에서 만들어요</h2>
      <p>{tab.desc}</p>
      <div className="chips"><span className="chip">docs {tab.ui}</span><span className="chip">개발 {tab.step}/10단계</span></div>
    </div>
  )
}
