import hmac
import os
import re
import time
from uuid import uuid4

from contextlib import asynccontextmanager
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from app.stt import (
    MAX_AUDIO_BYTES,
    AudioInputError,
    InferenceBusyError,
    ModelInitializationError,
    WhisperTranscriber,
)

_CORRELATION_ID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")
_DEV_PAGE = os.path.join(os.path.dirname(__file__), "dev_stt.html")


@asynccontextmanager
async def lifespan(application: FastAPI):
    application.state.stt_engine = None
    if os.getenv("AVBP_STT_ENABLED", "").lower() in {"1", "true", "yes"}:
        model_path = os.getenv("AVBP_STT_MODEL_PATH", "")
        model_name = os.getenv("AVBP_STT_MODEL_NAME", "small")
        cpu_threads = int(os.getenv("AVBP_STT_CPU_THREADS", "4"))
        try:
            application.state.stt_engine = WhisperTranscriber(
                model_path, model_name=model_name, cpu_threads=cpu_threads
            )
        except ModelInitializationError:
            raise RuntimeError("AVBP local STT model initialization failed") from None
    yield


app = FastAPI(title="AVBP AI Service", version="0.1.0", lifespan=lifespan)


def _dev_mode_enabled() -> bool:
    return os.getenv("AVBP_STT_DEV_MODE", "").lower() in {"1", "true", "yes"}


def _require_local_dev_request(request: Request) -> None:
    if not _dev_mode_enabled():
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Not found"})
    host = request.client.host if request.client else ""
    if host not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(status_code=404, detail={"code": "NOT_FOUND", "message": "Not found"})


def _require_internal_token(authorization: str | None) -> None:
    expected = os.getenv("AI_SERVICE_TOKEN", "")
    supplied = authorization[7:] if authorization and authorization.startswith("Bearer ") else ""
    if not expected or not supplied or not hmac.compare_digest(expected, supplied):
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Internal service authentication required"})


class ConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    tenantId: str = Field(min_length=1, max_length=128)
    sessionId: str = Field(min_length=1, max_length=128)
    content: str = Field(min_length=1, max_length=4000)
    idempotencyKey: str = Field(min_length=8, max_length=128, pattern=r"^[A-Za-z0-9._:-]+$")


@app.middleware("http")
async def correlation_middleware(request: Request, call_next):
    incoming = request.headers.get("x-correlation-id", "")
    correlation_id = incoming if _CORRELATION_ID.fullmatch(incoming) else str(uuid4())
    request.state.correlation_id = correlation_id
    response = await call_next(request)
    response.headers["x-correlation-id"] = correlation_id
    return response


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, _exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"error": {"code": "VALIDATION_ERROR", "message": "Invalid request", "correlationId": request.state.correlation_id}})


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "REQUEST_ERROR", "message": "Request failed"}
    return JSONResponse(status_code=exc.status_code, content={"error": {**detail, "correlationId": request.state.correlation_id}})


@app.exception_handler(Exception)
async def unexpected_error_handler(request: Request, _exc: Exception):
    return JSONResponse(status_code=500, content={"error": {"code": "INTERNAL_ERROR", "message": "Internal server error", "correlationId": request.state.correlation_id}})


@app.get("/health", tags=["health"])
def health() -> dict[str, str]:
    return {"status": "ok", "service": "ai-service"}


@app.get("/dev/stt", response_class=HTMLResponse, include_in_schema=False)
def stt_dev_page(request: Request) -> HTMLResponse:
    _require_local_dev_request(request)
    with open(_DEV_PAGE, encoding="utf-8") as page:
        return HTMLResponse(page.read(), headers={"Cache-Control": "no-store"})


@app.post("/dev/stt/transcribe", include_in_schema=False)
async def stt_dev_transcribe(
    request: Request, authorization: str | None = Header(default=None)
) -> dict[str, str | float]:
    _require_local_dev_request(request)
    _require_internal_token(authorization)
    engine = getattr(request.app.state, "stt_engine", None)
    if engine is None:
        raise HTTPException(status_code=503, detail={"code": "STT_DISABLED", "message": "Local STT model is not enabled"})
    try:
        declared_length = int(request.headers.get("content-length", "0"))
    except ValueError:
        declared_length = 0
    if declared_length > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail={"code": "AUDIO_TOO_LARGE", "message": "Audio exceeds the size limit"})
    chunks = bytearray()
    async for chunk in request.stream():
        if len(chunks) + len(chunk) > MAX_AUDIO_BYTES:
            raise HTTPException(status_code=413, detail={"code": "AUDIO_TOO_LARGE", "message": "Audio exceeds the size limit"})
        chunks.extend(chunk)
    content_type = request.headers.get("content-type", "")
    started = time.perf_counter()
    try:
        result = await run_in_threadpool(engine.transcribe, bytes(chunks), content_type)
    except AudioInputError as error:
        raise HTTPException(status_code=400, detail={"code": error.code, "message": str(error)}) from None
    except InferenceBusyError:
        raise HTTPException(status_code=429, detail={"code": "STT_BUSY", "message": "A transcription is already in progress"}) from None
    except Exception:
        raise HTTPException(status_code=500, detail={"code": "STT_FAILED", "message": "Transcription failed"}) from None
    return {
        "transcribedText": result.text,
        "model": result.model,
        "language": result.language,
        "durationSeconds": result.duration_seconds or time.perf_counter() - started,
    }


@app.post("/internal/v1/respond")
def respond(payload: ConversationRequest, request: Request, authorization: str | None = Header(default=None)) -> dict[str, str]:
    _require_internal_token(authorization)
    topic_responses = (
        (re.compile(r"tabungan|rekening", re.IGNORECASE), "Untuk kebutuhan menabung, Bank Nusantara menyediakan rekening simulasi dengan pilihan transaksi harian dan tabungan berjangka. Persyaratan pembukaan rekening pada demo ini: identitas diri yang berlaku dan data kontak. Informasi ini bersifat simulasi, bukan ketentuan resmi bank."),
        (re.compile(r"debit|kartu", re.IGNORECASE), "Kartu debit simulasi dapat digunakan untuk transaksi di mesin ATM dan pembayaran pada merchant yang menerima jaringan kartu terkait. Jaga PIN Anda dan jangan membagikannya. Informasi ini hanya materi demonstrasi."),
        (re.compile(r"kredit|pembiayaan|pinjaman", re.IGNORECASE), "Informasi kredit dan pembiayaan pada demo ini mencakup gambaran umum pilihan tenor, cicilan, dan dokumen pengajuan. Persetujuan kredit memerlukan penilaian resmi oleh bank. Jawaban ini bukan penawaran atau keputusan kredit."),
        (re.compile(r"cabang|jam operasional|lokasi", re.IGNORECASE), "Sebagai contoh demo, cabang Bank Nusantara beroperasi pada hari kerja pukul 08.00–15.00 waktu setempat. Jam dan lokasi aktual dapat berbeda. Silakan verifikasi melalui kanal resmi bank."),
    )
    reply = next((answer for pattern, answer in topic_responses if pattern.search(payload.content)), "Saya dapat membantu menjelaskan informasi umum tentang tabungan, kartu debit, kredit, pembiayaan, dan layanan cabang. Jawaban dalam demo ini bersifat simulasi dan bukan informasi resmi bank.")
    return {"reply": reply, "correlationId": request.state.correlation_id}
