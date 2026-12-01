import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import VisitorApp from './VisitorApp'
import './styles.css'

// 같은 코드로 두 앱을 만든다: VITE_APP=visitor → 방문자용, 그 외 → 매장용
const isVisitor = import.meta.env.VITE_APP === 'visitor'
document.title = isVisitor ? '노쇼제로 · 내 예약' : '노쇼제로 · 매장'
createRoot(document.getElementById('root')!).render(<StrictMode>{isVisitor ? <VisitorApp /> : <App />}</StrictMode>)
