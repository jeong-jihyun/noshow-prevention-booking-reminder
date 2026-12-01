-- 5단계 보완3: QR 방문 확인. 예약마다 추측할 수 없는 체크인 코드, 방문 확인 시각
alter table appts add column if not exists checkin_token text;
update appts set checkin_token = replace(gen_random_uuid()::text, '-', '') where checkin_token is null;
alter table appts alter column checkin_token set default replace(gen_random_uuid()::text, '-', '');
alter table appts alter column checkin_token set not null;
create unique index if not exists appts_checkin_token on appts(checkin_token);
alter table appts add column if not exists checked_in_at timestamptz;
