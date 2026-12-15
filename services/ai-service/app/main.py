import hmac
import os
import re
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

app = FastAPI(title="AVBP AI Service", version="0.1.0")
_CORRELATION_ID = re.compile(r"^[A-Za-z0-9._:-]{1,128}$")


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


@app.post("/internal/v1/respond")
def respond(payload: ConversationRequest, request: Request, authorization: str | None = Header(default=None)) -> dict[str, str]:
    expected = os.getenv("AI_SERVICE_TOKEN", "")
    supplied = authorization[7:] if authorization and authorization.startswith("Bearer ") else ""
    if not expected or not supplied or not hmac.compare_digest(expected, supplied):
        raise HTTPException(status_code=401, detail={"code": "UNAUTHORIZED", "message": "Internal service authentication required"})
    topic_responses = (
        (re.compile(r"tabungan|rekening", re.IGNORECASE), "Untuk kebutuhan menabung, Bank Nusantara menyediakan rekening simulasi dengan pilihan transaksi harian dan tabungan berjangka. Persyaratan pembukaan rekening pada demo ini: identitas diri yang berlaku dan data kontak. Informasi ini bersifat simulasi, bukan ketentuan resmi bank."),
        (re.compile(r"debit|kartu", re.IGNORECASE), "Kartu debit simulasi dapat digunakan untuk transaksi di mesin ATM dan pembayaran pada merchant yang menerima jaringan kartu terkait. Jaga PIN Anda dan jangan membagikannya. Informasi ini hanya materi demonstrasi."),
        (re.compile(r"kredit|pembiayaan|pinjaman", re.IGNORECASE), "Informasi kredit dan pembiayaan pada demo ini mencakup gambaran umum pilihan tenor, cicilan, dan dokumen pengajuan. Persetujuan kredit memerlukan penilaian resmi oleh bank. Jawaban ini bukan penawaran atau keputusan kredit."),
        (re.compile(r"cabang|jam operasional|lokasi", re.IGNORECASE), "Sebagai contoh demo, cabang Bank Nusantara beroperasi pada hari kerja pukul 08.00–15.00 waktu setempat. Jam dan lokasi aktual dapat berbeda. Silakan verifikasi melalui kanal resmi bank."),
    )
    reply = next((answer for pattern, answer in topic_responses if pattern.search(payload.content)), "Saya dapat membantu menjelaskan informasi umum tentang tabungan, kartu debit, kredit, pembiayaan, dan layanan cabang. Jawaban dalam demo ini bersifat simulasi dan bukan informasi resmi bank.")
    return {"reply": reply, "correlationId": request.state.correlation_id}
