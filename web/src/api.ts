/* 서버 API 연결 (docs API 설계서 — 성공 {data, meta}, 오류 {error:{code,message,fieldErrors}}) */
export const API = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''
/** 방문자용 앱 주소 (매장 앱에서 손님에게 보내는 링크) */
export const VISITOR_BASE = ((import.meta.env.VITE_VISITOR_BASE as string | undefined) || 'https://noshow-zero-two.vercel.app').replace(/\/$/, '')

export type Status = 'booked' | 'confirmed' | 'cancelled' | 'offered' | 'done' | 'noshow'
export type Industry = 'salon' | 'clinic' | 'restaurant' | 'bank' | 'public' | 'etc'
export type Shop = { id: number; name: string; industry: Industry; serviceLabel: string; staffLabel: string; services: string[]; staff: string[]; template: string; remindHoursBefore: number[]; offerValidMinutes: number; sendFailTest: boolean; apptEnabled: boolean; queueEnabled: boolean; partyEnabled: boolean; openTime: string; closeTime: string; slotMinutes: number; industryLabel?: string }
export type ShopEdit = Partial<Omit<Shop, 'id'>>
export type Preset = { industry: Industry; label: string; serviceLabel: string; staffLabel: string; services: string[]; staff: string[]; apptEnabled: boolean; queueEnabled: boolean; partyEnabled: boolean; openTime: string; closeTime: string; slotMinutes: number }
export type QStatus = 'waiting' | 'called' | 'seated' | 'noshow' | 'cancelled'
export type QItem = { id: number; number: number; date: string; name: string; label: string; phoneMasked?: string; party: number; service: string; status: QStatus; source: 'staff' | 'kiosk' | 'qr'; token: string; createdAt: string; calledAt: string | null; ahead?: number }
export type QInfo = { shop: { id: number; name: string; industry: Industry }; queueEnabled: boolean; partyEnabled: boolean; serviceLabel: string; services: string[]; waiting: number; lastCalled: number | null }
export type QTicket = { shop: { id: number; name: string }; number: number; date: string; last4: string; party: number; service: string; status: QStatus; ahead: number; token: string }
export const QSTATUS: Record<QStatus, { label: string; cls: string }> = {
  waiting: { label: '대기', cls: 's-booked' }, called: { label: '호출함', cls: 's-offered' }, seated: { label: '입장', cls: 's-done' },
  noshow: { label: '불참', cls: 's-noshow' }, cancelled: { label: '취소', cls: 's-cancelled' },
}
export type Appt = {
  id: number; shopId: number; service: string; staff: string; customerName: string; phone?: string; phoneMasked: string; slotAt: string
  status: Status; note: string; cancelReason?: string; consentAt?: string | null; checkedInAt?: string | null; checkinToken?: string; accessCode?: string; createdAt: string; updatedAt: string; source?: 'staff' | 'visitor'
  reminders?: { hours: number; sentAt: string }[]
}
export type WStatus = 'waiting' | 'offered' | 'accepted' | 'declined' | 'expired'
export type WEntry = { id: number; shopId: number; customerName: string; phoneMasked: string; date: string; timeFrom: string; timeTo: string; service: string; staff: string; slotAt: string; status: WStatus; offeredSlot: string | null; offeredStaff: string | null; offerExpiresAt: string | null; order?: number; message?: string; accessCode?: string; createdAt: string }
export type WGroup = { date: string; entries: WEntry[] }
export type Offer = WEntry & { offerValidMinutes: number; staffLabel: string; serviceLabel: string; next: WEntry[] }
export type Summary = { today: string; waitingToday: number; waitingAll: number; offering: number; filledToday: number; openSlots: number }
export type Customer = { key: string; name: string; phoneMasked: string; appointments: number; waits: number; done: number; qrVisits: number; noshow: number; noshowRate: number | null; warn: boolean; queues?: number; memo?: string; lastVisit: string | null; lastActivity: string }
export type StatCount = { done: number; noshow: number; noshowRate: number | null }
export type NoshowStats = {
  period: { from: string; to: string }
  totals: StatCount & { appointments: number; cancelled: number; upcoming: number; qrVisits: number }
  byWeekday: (StatCount & { weekday: number; label: string })[]
  byHour: (StatCount & { hour: number })[]
  byStaff: (StatCount & { staff: string; appointments: number })[]
  waitFill: { offers: number; accepted: number }
  queue: { enabled: boolean; total: number; seated: number; noshow: number; cancelled: number; noshowRate: number | null }
  customers: (StatCount & { key: string; name: string; phoneMasked: string; appointments: number; noshowAll: number; warn: boolean })[]
  staffLabel: string; warnThreshold: number
}
export type CustomerDetail = Customer & { phone: string; appointmentsList: Appt[]; waitlistList: WEntry[] }
export type PublicBoard = { shop: { id: number; name: string; industry: string }; today: string; waitingToday: number; offeringToday: number; filledToday: number; waitingAll: number; days: { date: string; waiting: number; offering: number }[]; updatedAt: string }
export type Ticket = { shop: { name: string; industry: string }; customerName: string; slotAt: string; service: string; staff: string; serviceLabel: string; staffLabel: string; status: Status; checkedInAt: string | null; windowFrom: string; windowTo: string; token: string }
export type DueItem = { appointmentId: number; customerName: string; phoneMasked: string; slotAt: string; status: Status; hours: number; text: string; retry: boolean }
export type SendLog = { id: number; appointmentId: number | null; kind: 'reminder' | 'offer' | 'queue'; hours: number | null; customerName: string; phoneMasked: string; text: string; result: 'sent' | 'failed'; error: string; createdAt: string }
export type ReplyItem = { id: number; phoneMasked: string; text: string; result: string | null; message: string; appointmentId: number | null; channel: 'staff' | 'webhook'; createdAt: string }
export type Page<T> = { data: T; meta: { page?: number; pageSize?: number; total?: number; sendFailTest?: boolean; remindHoursBefore?: number[]; counts?: Record<string, number>; offer?: WEntry | null; slotFree?: boolean; appointmentId?: number | null; now?: string; existing?: boolean; date?: string } }

export class ApiErr extends Error {
  constructor(public status: number, public code: string, message: string, public fieldErrors: Record<string, string> = {}) { super(message) }
}

export async function req<T>(path: string, init?: RequestInit): Promise<Page<T>> {
  if (!API) throw new ApiErr(0, 'NO_API', '서버 주소가 설정되지 않았어요')
  let r: Response
  try {
    r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } })
  } catch {
    throw new ApiErr(0, 'NETWORK', '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요 (무료 서버가 깨어나는 중일 수 있어요)')
  }
  const j = await r.json().catch(() => ({}))
  if (!r.ok) {
    const e = j.error || {}
    throw new ApiErr(r.status, e.code || 'ERROR', e.message || `오류 (${r.status})`, e.fieldErrors || {})
  }
  return j
}

export const api = {
  list: (q: Record<string, string | number | undefined>) => {
    const s = new URLSearchParams()
    Object.entries(q).forEach(([k, v]) => v !== undefined && v !== '' && s.set(k, String(v)))
    return req<Appt[]>(`/api/v1/appointments?${s}`)
  },
  get: (id: number) => req<Appt>(`/api/v1/appointments/${id}`),
  shops: () => req<Shop[]>('/api/v1/shops'),
  create: (b: { shopId: number; customerName: string; phone: string; slotAt: string; service: string; staff: string; note: string; consent: boolean }) =>
    req<Appt>('/api/v1/appointments', { method: 'POST', body: JSON.stringify(b) }),
  confirm: (id: number) => req<Appt>(`/api/v1/appointments/${id}/confirm`, { method: 'POST' }),
  cancel: (id: number, reason: string) => req<Appt>(`/api/v1/appointments/${id}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
  noshow: (id: number) => req<Appt>(`/api/v1/appointments/${id}/noshow`, { method: 'POST' }),
  waitList: (shopId: number) => req<WGroup[]>(`/api/v1/waitlist?shopId=${shopId}`),
  waitSummary: (shopId: number) => req<Summary>(`/api/v1/waitlist/summary?shopId=${shopId}`),
  waitJoin: (b: { shopId: number; customerName: string; phone: string; date: string; timeFrom: string; timeTo: string; service: string; staff: string; consent: boolean }) => req<WEntry>('/api/v1/waitlist', { method: 'POST', body: JSON.stringify(b) }),
  waitLeave: (id: number) => req<WEntry>(`/api/v1/waitlist/${id}/cancel`, { method: 'POST' }),
  offerNow: (b: { shopId: number; slotAt: string; staff: string; waitlistId?: number }) => req<WEntry>('/api/v1/waitlist/offers', { method: 'POST', body: JSON.stringify(b) }),
  offer: (id: number) => req<Offer>(`/api/v1/waitlist/offers/${id}`),
  accept: (id: number) => req<WEntry>(`/api/v1/waitlist/offers/${id}/accept`, { method: 'POST' }),
  decline: (id: number) => req<WEntry>(`/api/v1/waitlist/offers/${id}/decline`, { method: 'POST' }),
  customers: (shopId: number, q: string) => req<Customer[]>(`/api/v1/customers?shopId=${shopId}&q=${encodeURIComponent(q)}`),
  noshowStats: (shopId: number, from: string, to: string) => req<NoshowStats>(`/api/v1/analytics/noshow?${new URLSearchParams({ shopId: String(shopId), dateFrom: from, dateTo: to })}`),
  custSearch: (shopId: number, q: string) => req<(Customer & { phone: string })[]>(`/api/v1/customers/search?${new URLSearchParams({ shopId: String(shopId), q })}`),
  custPatch: (shopId: number, key: string, b: { name?: string; memo?: string }) => req<CustomerDetail>(`/api/v1/customers/${key}?shopId=${shopId}`, { method: 'PATCH', body: JSON.stringify(b) }),
  reapplyPreset: (id: number) => req<Shop>(`/api/v1/shops/${id}/apply-preset`, { method: 'POST' }),
  customer: (shopId: number, key: string) => req<CustomerDetail>(`/api/v1/customers/${key}?shopId=${shopId}`),
  checkin: (code: string, shopId?: number) => req<Appt>('/api/v1/checkin', { method: 'POST', body: JSON.stringify({ code, shopId }) }),
  pubTicket: (token: string) => req<Ticket>(`/api/v1/public/tickets/${token}`),
  due: (shopId: number) => req<DueItem[]>(`/api/v1/notifications/due?shopId=${shopId}`),
  sendLog: (shopId: number, q: { result?: string; kind?: string } = {}) => req<SendLog[]>(`/api/v1/notifications?${new URLSearchParams({ shopId: String(shopId), ...q })}`),
  dispatch: (shopId: number) => req<{ sent: number; failed: number }>(`/api/v1/notifications/dispatch?shopId=${shopId}`, { method: 'POST' }),
  preview: (shopId: number, template?: string) => req<{ text: string }>('/api/v1/notifications/preview', { method: 'POST', body: JSON.stringify({ shopId, template }) }),
  patchShop: (id: number, b: ShopEdit) => req<Shop>(`/api/v1/shops/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
  createShop: (b: { name: string; industry: string }) => req<Shop>('/api/v1/shops', { method: 'POST', body: JSON.stringify(b) }),
  presets: () => req<Preset[]>('/api/v1/shops/presets/all'),
  queue: (shopId: number) => req<QItem[]>(`/api/v1/queue?shopId=${shopId}`),
  queueAdd: (b: { shopId: number; phone: string; name?: string; party?: number; service?: string; consent: boolean }) => req<QItem>('/api/v1/queue', { method: 'POST', body: JSON.stringify(b) }),
  queueMove: (id: number, act: 'call' | 'seat' | 'noshow' | 'cancel') => req<QItem>(`/api/v1/queue/${id}/${act}`, { method: 'POST' }),
  pubQueue: (shopId: number) => req<QInfo>(`/api/v1/public/shops/${shopId}/queue`),
  pubQueueJoin: (shopId: number, b: { phone: string; party?: number; service?: string; consent: boolean; via: 'kiosk' | 'qr' }) => req<QItem>(`/api/v1/public/shops/${shopId}/queue`, { method: 'POST', body: JSON.stringify(b) }),
  pubQueueTicket: (token: string) => req<QTicket>(`/api/v1/public/queue/${token}`),
  pubQueueCancel: (token: string) => req<QTicket>(`/api/v1/public/queue/${token}/cancel`, { method: 'POST' }),
  reply: (shopId: number, phone: string, text: string) => req<ReplyItem & { offer: WEntry | null }>('/api/v1/replies', { method: 'POST', body: JSON.stringify({ shopId, phone, text }) }),
  replyHistory: (shopId: number, phone?: string) => req<ReplyItem[]>(`/api/v1/replies?${new URLSearchParams({ shopId: String(shopId), ...(phone ? { phone } : {}) })}`),
  pubBoard: (shopId: number) => req<PublicBoard>(`/api/v1/public/shops/${shopId}/status`),
  tick: () => req<{ now: string; noshowMarked: number }>('/api/v1/jobs/tick', { method: 'POST' }),
  update: (id: number, b: Partial<{ customerName: string; phone: string; slotAt: string; service: string; staff: string; note: string }>) =>
    req<Appt>(`/api/v1/appointments/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
}

/* 화면 공통 도우미 */
export const WSTATUS: Record<WStatus, { label: string; cls: string }> = {
  waiting: { label: '대기', cls: 's-booked' }, offered: { label: '제안중', cls: 's-offered' }, accepted: { label: '수락', cls: 's-confirmed' },
  declined: { label: '거절', cls: 's-cancelled' }, expired: { label: '만료', cls: 's-cancelled' },
}
export const STATUS: Record<Status, { label: string; cls: string }> = {
  booked: { label: '확인대기', cls: 's-booked' },
  confirmed: { label: '예약확정', cls: 's-confirmed' },
  offered: { label: '제안중', cls: 's-offered' },
  done: { label: '방문완료', cls: 's-done' },
  noshow: { label: '노쇼', cls: 's-noshow' },
  cancelled: { label: '취소', cls: 's-cancelled' },
}
const WD = '일월화수목금토'
/** 한국 시간 기준 오늘 YYYY-MM-DD */
export function todayKst(offsetDays = 0) {
  const d = new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3)
  return d.toISOString().slice(0, 10)
}
export function dayLabel(ymd: string) {
  const [y, m, d] = ymd.split('-').map(Number)
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return { md: `${m}.${d}`, wd: WD[w], d }
}
/** 숫자만 입력해도 010-1234-5678 로 */
export function hyphen(v: string) {
  const d = v.replace(/\D/g, '').slice(0, 11)
  if (d.length < 4) return d
  if (d.length < 8) return `${d.slice(0, 3)}-${d.slice(3)}`
  return `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(-4)}`
}
export const PHONE_RE = /^01[016789]-?\d{3,4}-?\d{4}$/

/** 한국 시간 기준 지금 'YYYY-MM-DD HH:MM' */
export function nowSlot() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') }

/* ===== 방문자 앱 ===== */
export type VAppt = { id: number; shop: { id: number; name: string; industry: string; serviceLabel: string; staffLabel: string }; customerName: string; slotAt: string; service: string; staff: string; status: Status; checkinToken: string | null; checkedInAt: string | null; windowFrom: string; windowTo: string; requested?: boolean; canConfirm: boolean; canCancel: boolean }
export type VOffer = { id: number; shop: { id: number; name: string }; slotAt: string; staff: string; staffLabel: string; service: string; expiresAt: string }
export type VWait = { id: number; shop: { id: number; name: string }; date: string; timeFrom: string; timeTo: string; staff: string }
export type VMe = { name: string; upcoming: VAppt[]; past: VAppt[]; shops: { id: number; name: string; industry: string }[]; offers: VOffer[]; waits: VWait[]; queues?: { token: string; shop: { id: number; name: string }; number: number; status: QStatus; ahead: number }[] }
const VKEY = 'noshow.visitorToken'
export type PShop = { id: number; name: string; industry: Industry; industryLabel: string; apptEnabled: boolean; queueEnabled: boolean; partyEnabled: boolean; serviceLabel: string; services: string[]; staffLabel: string; staff: string[]; openTime: string; closeTime: string; slotMinutes: number; waiting: number }
export const myPhone = {
  get: () => { try { return localStorage.getItem('noshow.myPhone') || '' } catch { return '' } },
  set: (v: string) => { try { localStorage.setItem('noshow.myPhone', v) } catch { /* 무시 */ } },
}
export const papi = {
  shops: (q = '') => req<PShop[]>(`/api/v1/public/shops?q=${encodeURIComponent(q)}`),
  shop: (id: number) => req<PShop>(`/api/v1/public/shops/${id}/info`),
  slots: (id: number, date: string, staff = '') => req<{ time: string; available: boolean }[]>(`/api/v1/public/shops/${id}/slots?${new URLSearchParams({ date, staff })}`),
  book: (id: number, b: { customerName: string; phone: string; date: string; time: string; service: string; staff: string; party: number; note: string; consent: boolean }) =>
    req<{ id: number; shop: { id: number; name: string }; slotAt: string; service: string; staff: string; staffLabel: string; status: Status; checkinToken: string }>(`/api/v1/public/shops/${id}/appointments`, { method: 'POST', body: JSON.stringify(b) }),
  enter: (phone: string) => req<{ token: string; phone: string }>('/api/v1/public/enter', { method: 'POST', body: JSON.stringify({ phone }) }),
}
export const vtoken = {
  get: () => { try { return localStorage.getItem(VKEY) || '' } catch { return '' } },
  set: (t: string) => { try { t ? localStorage.setItem(VKEY, t) : localStorage.removeItem(VKEY) } catch { /* 저장 안 됨 */ } },
}
const vh = () => ({ headers: { 'X-Visitor-Token': vtoken.get() } })
export const vapi = {
  login: (phone: string, code: string) => req<{ token: string; name: string }>('/api/v1/visitor/login', { method: 'POST', body: JSON.stringify({ phone, code }) }),
  me: () => req<VMe>('/api/v1/visitor/me', vh()),
  confirm: (id: number) => req<VAppt>(`/api/v1/visitor/me/appointments/${id}/confirm`, { method: 'POST', ...vh() }),
  cancel: (id: number) => req<VAppt>(`/api/v1/visitor/me/appointments/${id}/cancel`, { method: 'POST', ...vh() }),
  logout: () => req<{ ok: boolean }>('/api/v1/visitor/logout', { method: 'POST', ...vh() }),
  acceptOffer: (id: number) => req<{ accepted: boolean; appointmentId: number | null }>(`/api/v1/visitor/me/offers/${id}/accept`, { method: 'POST', ...vh() }),
  declineOffer: (id: number) => req<{ declined: boolean }>(`/api/v1/visitor/me/offers/${id}/decline`, { method: 'POST', ...vh() }),
}
