import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, type Shop } from './api'
import { Icon } from './icons'
import { nav, Sheet } from './ui'

/* 지금 보고 있는 매장. 고른 매장은 이 기기에 기억한다 */
type Ctx = { shop: Shop | null; shops: Shop[]; choose: (id: number) => void; error: string | null; reload: () => void }
const ShopCtx = createContext<Ctx>({ shop: null, shops: [], choose: () => {}, error: null, reload: () => {} })
export const useShop = () => useContext(ShopCtx)
const KEY = 'noshow.shopId'

export function ShopProvider({ children }: { children: ReactNode }) {
  const [shops, setShops] = useState<Shop[]>([])
  const [id, setId] = useState<number>(() => { try { return Number(localStorage.getItem(KEY)) || 1 } catch { return 1 } })
  const [error, setError] = useState<string | null>(null)
  const reload = useCallback(() => { api.shops().then(r => setShops(r.data)).catch(e => setError((e as Error).message)) }, [])
  useEffect(reload, [reload])
  const choose = useCallback((n: number) => { setId(n); try { localStorage.setItem(KEY, String(n)) } catch { /* 저장 못 해도 동작 */ } }, [])
  const shop = shops.find(s => s.id === id) ?? shops[0] ?? null
  return <ShopCtx.Provider value={{ shop, shops, choose, error, reload }}>{children}</ShopCtx.Provider>
}

export const IND: Record<string, string> = { salon: '미용실', clinic: '병원', restaurant: '식당', bank: '은행', public: '관공서', etc: '기타' }
export const indIcon = (i: string) => ({ salon: 'scissor', clinic: 'cross', restaurant: 'fork', bank: 'bank', public: 'gov' } as Record<string, string>)[i] ?? 'store'

/** 상단 매장 이름 — 누르면 매장 바꾸기 */
export function ShopSwitch() {
  const { shop, shops, choose } = useShop()
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  return (
    <>
      <button className="shopbtn" onClick={() => setOpen(true)} aria-label="매장 바꾸기">
        {shop ? `${shop.name} · ${IND[shop.industry]}` : '매장 불러오는 중'}<Icon name="down" />
      </button>
      <Sheet open={open} onClose={close} label="매장 고르기">
        <h3>매장 고르기</h3>
        <p>매장마다 예약·대기자·알림 설정이 따로 관리돼요.</p>
        <div className="shoplist">
          {shops.map(s => (
            <button key={s.id} className={`shopitem ${s.id === shop?.id ? 'on' : ''}`} onClick={() => { choose(s.id); close() }}>
              <span className="si"><Icon name={indIcon(s.industry)} /></span>
              <span className="st"><b>{s.name}</b><small>{IND[s.industry]} · {[s.apptEnabled && '예약', s.queueEnabled && '현장 순번'].filter(Boolean).join('+')} · {s.serviceLabel} {s.services.length}개</small></span>
              {s.id === shop?.id && <Icon name="check" />}
            </button>
          ))}
        </div>
        <button className="btn ghost wide" style={{ marginTop: 10 }} onClick={() => { close(); nav('settings') }}><Icon name="plus" />새 매장 만들기 · 설정</button>
      </Sheet>
    </>
  )
}

/** 항목 칩 고르기 (시술·진료과, 디자이너·의사) */
export function Chips({ items, value, onChange, anyLabel, label, error }: { items: string[]; value: string; onChange: (v: string) => void; anyLabel?: string; label: string; error?: string }) {
  const all = anyLabel ? [['', anyLabel] as const, ...items.map(i => [i, i] as const)] : items.map(i => [i, i] as const)
  return (
    <>
      <div className="pick" role="radiogroup" aria-label={label}>
        {all.map(([v, t]) => <button type="button" key={v || '_any'} role="radio" aria-checked={value === v} className={`fchip ${value === v ? 'on' : ''}`} onClick={() => onChange(v)}>{t}</button>)}
      </div>
      <p className="msg">{error}</p>
    </>
  )
}
