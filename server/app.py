"""PRJ-0025 노쇼 방지 예약 알림 — 서버(API).
기존 noshow/core.py 규칙을 그대로 사용한다. 실제 문자는 보내지 않는다(sender 주입 구조 유지)."""
import os
from datetime import datetime, timezone, timedelta

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from noshow import core  # 기존 로직 재사용
from . import db, errors
from .appointments import router as appointments_router
from .status import router as status_router
from .waitlist import router as waitlist_router
from .shops import router as shops_router
from .customers import router as customers_router
from .public import router as public_router
from .checkin import router as checkin_router
from .notify import router as notify_router
from .visitor import router as visitor_router
from .replies import router as replies_router
from .analytics import router as analytics_router
from .queue import router as queue_router, pub as queue_pub
from .booking import router as booking_router

KST = timezone(timedelta(hours=9))
VERSION = "1.0.0-step10"

app = FastAPI(title="노쇼제로 API", version=VERSION, docs_url="/api/docs", openapi_url="/api/openapi.json")
origins = [o.strip() for o in os.environ.get("ALLOW_ORIGINS", "*").split(",") if o.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_methods=["*"], allow_headers=["*"])
errors.install(app)
app.include_router(appointments_router)
app.include_router(status_router)
app.include_router(waitlist_router)
app.include_router(shops_router)
app.include_router(customers_router)
app.include_router(public_router)
app.include_router(checkin_router)
app.include_router(notify_router)
app.include_router(visitor_router)
app.include_router(replies_router)
app.include_router(analytics_router)
app.include_router(queue_router)
app.include_router(queue_pub)
app.include_router(booking_router)


@app.get("/api/v1/health")
def health():
    """배포 확인용. 서버가 살아 있는지, 지금 시각(한국), 코어 규칙 로드 여부를 알려 준다."""
    return {
        "data": {
            "status": "ok",
            "version": VERSION,
            "now": datetime.now(KST).isoformat(timespec="seconds"),
            "core": {"slotFormat": core.FMT, "defaultRemindHours": [24, 2], "defaultOfferMinutes": 15},
            "smsSending": "disabled (화면 출력만, 실제 발송 없음)",
            "db": db.ping(),
        }
    }


@app.get("/")
def root():
    return {"service": "노쇼제로 API", "health": "/api/v1/health", "docs": "/api/docs"}
