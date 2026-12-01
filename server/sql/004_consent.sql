-- 5단계 보완2: 손님 개인정보·문자 수신 동의 (매장 직원이 예약·대기 등록할 때 확인하고 체크)
alter table appts add column if not exists consent_at timestamptz;
alter table waitlist add column if not exists consent_at timestamptz;
create index if not exists waitlist_shop_phone on waitlist(shop_id, phone);
create index if not exists appts_shop_phone on appts(shop_id, phone);
