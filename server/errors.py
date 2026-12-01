"""docs API 설계서 5장 오류 규격: {code, message, fieldErrors}"""
from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from noshow import core
from .db import DbNotConfigured


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, field_errors: dict | None = None):
        self.status, self.code, self.message, self.field_errors = status, code, message, field_errors or {}


def _body(code, message, fe=None):
    return {"error": {"code": code, "message": message, "fieldErrors": fe or {}}}


def install(app):
    @app.exception_handler(ApiError)
    async def _api(_: Request, e: ApiError):
        return JSONResponse(_body(e.code, e.message, e.field_errors), status_code=e.status)

    @app.exception_handler(core.NoshowError)
    async def _core(_: Request, e: core.NoshowError):
        return JSONResponse(_body("VALIDATION_ERROR", str(e)), status_code=400)

    @app.exception_handler(RequestValidationError)
    async def _val(_: Request, e: RequestValidationError):
        fe = {".".join(str(x) for x in err["loc"][1:]): "값이 없거나 형식이 맞지 않아요" for err in e.errors()}
        return JSONResponse(_body("VALIDATION_ERROR", "입력값을 확인해 주세요", fe), status_code=400)

    @app.exception_handler(DbNotConfigured)
    async def _nodb(_: Request, e: DbNotConfigured):
        return JSONResponse(_body("DB_NOT_CONFIGURED", "서버에 DB 연결 정보가 없습니다"), status_code=503)
