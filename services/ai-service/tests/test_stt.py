import io
import struct
import wave
from types import SimpleNamespace

import anyio
import httpx
import pytest

import app.stt as stt
from app.main import app


def wav_bytes(seconds=1):
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16_000)
        wav.writeframes(struct.pack("<h", 0) * (16_000 * seconds))
    return buffer.getvalue()


class FakeModel:
    def __init__(self):
        self.options = None

    def transcribe(self, samples, **options):
        self.options = options
        return iter([SimpleNamespace(text=" Selamat pagi, layanan rekening tabungan.")]), SimpleNamespace(language="id")


def engine_fixture():
    transcriber = stt.WhisperTranscriber.__new__(stt.WhisperTranscriber)
    transcriber.model = FakeModel()
    transcriber.model_name = "small"
    transcriber.load_duration_seconds = 0.01
    transcriber._inference_lock = stt.threading.Lock()
    return transcriber


def api_call(method, path, **kwargs):
    async def request():
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.request(method, path, **kwargs)

    return anyio.run(request)


def test_valid_wav_is_transcribed_as_indonesian():
    engine = engine_fixture()
    result = engine.transcribe(wav_bytes(), "audio/wav")
    assert result.text == "Selamat pagi, layanan rekening tabungan."
    assert result.model == "small"
    assert result.language == "id"
    assert result.duration_seconds >= 0
    assert engine.model.options["language"] == "id"
    assert engine.model.options["task"] == "transcribe"


@pytest.mark.parametrize(
    ("audio", "content_type", "code"),
    [
        (b"", "audio/wav", "EMPTY_AUDIO"),
        (b"not audio", "audio/wav", "INVALID_AUDIO"),
        (wav_bytes(), "application/octet-stream", "UNSUPPORTED_AUDIO"),
        (wav_bytes(31), "audio/wav", "AUDIO_TOO_LONG"),
        (b"x" * (stt.MAX_AUDIO_BYTES + 1), "audio/wav", "AUDIO_TOO_LARGE"),
    ],
)
def test_audio_validation_rejects_invalid_inputs(audio, content_type, code):
    with pytest.raises(stt.AudioInputError) as raised:
        stt.validate_and_decode_audio(audio, content_type)
    assert raised.value.code == code


def test_concurrent_inference_is_rejected_without_queueing():
    engine = engine_fixture()
    engine._inference_lock.acquire()
    try:
        with pytest.raises(stt.InferenceBusyError):
            engine.transcribe(wav_bytes(), "audio/wav")
    finally:
        engine._inference_lock.release()


def test_model_initialization_failure_is_safe(monkeypatch):
    def fail(*_args, **_kwargs):
        raise OSError("private path detail")

    monkeypatch.setattr(stt, "WhisperModel", fail)
    with pytest.raises(stt.ModelInitializationError) as raised:
        stt.WhisperTranscriber("/private/path", model_name="small")
    assert "private path detail" not in str(raised.value)


def test_audio_processing_uses_memory_buffers(monkeypatch):
    opened = []
    original_open = stt.av.open

    def in_memory_only(file, *args, **kwargs):
        opened.append(isinstance(file, io.BytesIO))
        return original_open(file, *args, **kwargs)

    monkeypatch.setattr(stt.av, "open", in_memory_only)
    stt.validate_and_decode_audio(wav_bytes(), "audio/wav")
    assert opened and all(opened)


def test_local_dev_endpoint_transcribes_and_requires_internal_auth(monkeypatch):
    monkeypatch.setenv("AVBP_STT_DEV_MODE", "1")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    app.state.stt_engine = engine_fixture()
    headers = {"Authorization": f"Bearer {'t' * 40}", "Content-Type": "audio/wav"}
    response = api_call("POST", "/dev/stt/transcribe", content=wav_bytes(), headers=headers)
    assert response.status_code == 200
    assert response.json()["transcribedText"] == "Selamat pagi, layanan rekening tabungan."
    assert response.json()["model"] == "small"
    assert response.json()["language"] == "id"
    denied = api_call("POST", "/dev/stt/transcribe", content=wav_bytes(), headers={"Content-Type": "audio/wav"})
    assert denied.status_code == 401


def test_dev_endpoint_is_disabled_by_default(monkeypatch):
    monkeypatch.delenv("AVBP_STT_DEV_MODE", raising=False)
    response = api_call("GET", "/dev/stt")
    assert response.status_code == 404


def test_dev_endpoint_rejects_oversized_payload(monkeypatch):
    monkeypatch.setenv("AVBP_STT_DEV_MODE", "1")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    app.state.stt_engine = engine_fixture()
    headers = {"Authorization": f"Bearer {'t' * 40}", "Content-Type": "audio/wav"}
    response = api_call(
        "POST", "/dev/stt/transcribe", content=b"x" * (stt.MAX_AUDIO_BYTES + 1), headers=headers
    )
    assert response.status_code == 413


def test_dev_endpoint_only_accepts_loopback_clients(monkeypatch):
    monkeypatch.setenv("AVBP_STT_DEV_MODE", "1")

    async def request():
        transport = httpx.ASGITransport(app=app, client=("203.0.113.10", 1234))
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await client.get("/dev/stt")

    response = anyio.run(request)
    assert response.status_code == 404


def test_dev_endpoint_handles_malformed_audio_without_leaking_details(monkeypatch):
    monkeypatch.setenv("AVBP_STT_DEV_MODE", "1")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    app.state.stt_engine = engine_fixture()
    headers = {"Authorization": f"Bearer {'t' * 40}", "Content-Type": "audio/wav"}
    response = api_call("POST", "/dev/stt/transcribe", content=b"private audio bytes", headers=headers)
    assert response.status_code == 400
    assert "private audio bytes" not in response.text


def test_dev_endpoint_rejects_second_inference_with_429(monkeypatch):
    monkeypatch.setenv("AVBP_STT_DEV_MODE", "1")
    monkeypatch.setenv("AI_SERVICE_TOKEN", "t" * 40)
    engine = engine_fixture()
    engine._inference_lock.acquire()
    app.state.stt_engine = engine
    headers = {"Authorization": f"Bearer {'t' * 40}", "Content-Type": "audio/wav"}
    try:
        response = api_call("POST", "/dev/stt/transcribe", content=wav_bytes(), headers=headers)
    finally:
        engine._inference_lock.release()
    assert response.status_code == 429
    assert response.json()["error"]["code"] == "STT_BUSY"

