# PRJ-0025 작업 규칙
- 한국어, 쉬운 말. 실제 문자 발송 자동화 금지(sender 주입). 문자 관련 법적 요건은 미확인으로 README에 유지.
- 구조: noshow/core.py(예약·알림·답장·대기자·노쇼) cli.py, server/(FastAPI·Render, sql/001~010), web/(React·Vercel, 매장/방문자 두 앱). 노쇼는 직원이 mark_done 하지 않은 지난 예약. 테스트: python -m pytest -q (서버는 TEST_DATABASE_URL 필요, TC-01~09는 tests/test_tc_all.py)
- 업종이 모든 화면의 기준: 업종 바꾸면 server/shops.py PRESETS 기본값으로 통째 교체. 화면에 업종별 문구를 하드코딩하지 말 것
