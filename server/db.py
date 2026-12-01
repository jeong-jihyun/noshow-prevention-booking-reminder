"""Supabase(PostgreSQL) 연결. 비밀번호는 Render 환경변수 DB_PASSWORD 에만 둔다(코드·저장소에 넣지 않음)."""
import os
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row

PROJECT_REF = os.environ.get("SUPABASE_REF", "vvnbwfkmjaxgwjfrrbvk")
# Supabase 세션 풀러(IPv4). 지역 서울(ap-northeast-2). 주소가 프로젝트마다 aws-0 / aws-1 로 달라서 차례로 시도한다.
POOLER_HOSTS = os.environ.get("DB_HOSTS", "aws-1-ap-northeast-2.pooler.supabase.com,aws-0-ap-northeast-2.pooler.supabase.com").split(",")

_good_dsn: str | None = None


class DbNotConfigured(RuntimeError):
    pass


def _candidates():
    url = os.environ.get("DATABASE_URL")
    if url:
        return [url]
    pw = os.environ.get("DB_PASSWORD")
    if not pw:
        raise DbNotConfigured("DB_PASSWORD 환경변수가 없습니다")
    return [psycopg.conninfo.make_conninfo(host=h.strip(), port=5432, dbname="postgres", user=f"postgres.{PROJECT_REF}",
                                           password=pw, sslmode="require", connect_timeout=8) for h in POOLER_HOSTS if h.strip()]


def connect():
    global _good_dsn
    if _good_dsn:
        return psycopg.connect(_good_dsn, row_factory=dict_row)
    last = None
    for dsn in _candidates():
        try:
            c = psycopg.connect(dsn, row_factory=dict_row)
            _good_dsn = dsn
            return c
        except psycopg.OperationalError as e:
            last = e
    raise last  # type: ignore[misc]


@contextmanager
def tx():
    """한 요청 = 한 트랜잭션. 성공하면 commit, 오류면 rollback."""
    with connect() as c:
        with c.transaction():
            yield c


def ping():
    try:
        with connect() as c:
            c.execute("select 1")
        return "ok"
    except DbNotConfigured as e:
        return f"not_configured: {e}"
    except Exception as e:  # 비밀번호 등 민감정보가 섞이지 않게 종류만 돌려준다
        return f"error: {type(e).__name__}"
