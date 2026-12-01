-- 4단계: 취소 사유, 상태 바뀐 시각 (Supabase에 적용됨: add_cancel_reason)
alter table appts add column if not exists cancel_reason text not null default '';
alter table appts add column if not exists status_changed_at timestamptz;
