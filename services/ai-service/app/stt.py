"""Local, bounded Whisper transcription; model files must already be provisioned."""

from __future__ import annotations

import io
import threading
import time
from dataclasses import dataclass

import av
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.audio import decode_audio

MAX_AUDIO_BYTES = 5 * 1024 * 1024
MAX_AUDIO_SECONDS = 30.0
SAMPLE_RATE = 16_000
ALLOWED_AUDIO_TYPES = {
    "audio/wav": {"wav"},
    "audio/x-wav": {"wav"},
    "audio/webm": {"matroska,webm"},
    "audio/ogg": {"ogg"},
    "audio/mp4": {"mov,mp4,m4a,3gp,3g2,mj2"},
    "audio/m4a": {"mov,mp4,m4a,3gp,3g2,mj2"},
}


class AudioInputError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


class ModelInitializationError(RuntimeError):
    pass


class InferenceBusyError(RuntimeError):
    pass


@dataclass(frozen=True)
class TranscriptionResult:
    text: str
    model: str
    language: str
    duration_seconds: float


def validate_and_decode_audio(data: bytes, content_type: str) -> np.ndarray:
    if not data:
        raise AudioInputError("EMPTY_AUDIO", "Audio payload is empty")
    if len(data) > MAX_AUDIO_BYTES:
        raise AudioInputError("AUDIO_TOO_LARGE", "Audio exceeds the size limit")
    normalized_type = content_type.split(";", 1)[0].strip().lower()
    expected_containers = ALLOWED_AUDIO_TYPES.get(normalized_type)
    if expected_containers is None:
        raise AudioInputError("UNSUPPORTED_AUDIO", "Audio format is not supported")

    try:
        with av.open(io.BytesIO(data), mode="r") as container:
            actual_format = container.format.name
            if actual_format not in expected_containers:
                raise AudioInputError(
                    "UNSUPPORTED_AUDIO", "Audio content is not an approved format"
                )
            audio_streams = [stream for stream in container.streams if stream.type == "audio"]
            if not audio_streams:
                raise AudioInputError("INVALID_AUDIO", "Audio stream was not found")
            duration = container.duration / av.time_base if container.duration else None
            if duration is None and audio_streams[0].duration is not None:
                duration = float(audio_streams[0].duration * audio_streams[0].time_base)
            if duration is not None and duration > MAX_AUDIO_SECONDS:
                raise AudioInputError(
                    "AUDIO_TOO_LONG", "Audio exceeds the 30 second limit"
                )
            if duration is not None and duration <= 0:
                raise AudioInputError("EMPTY_AUDIO", "Audio contains no samples")
    except AudioInputError:
        raise
    except Exception as error:
        raise AudioInputError("INVALID_AUDIO", "Audio could not be decoded") from error

    try:
        samples = decode_audio(io.BytesIO(data), sampling_rate=SAMPLE_RATE)
    except Exception as error:
        raise AudioInputError("INVALID_AUDIO", "Audio could not be decoded") from error
    if samples.size == 0:
        raise AudioInputError("EMPTY_AUDIO", "Audio contains no samples")
    if samples.size / SAMPLE_RATE > MAX_AUDIO_SECONDS:
        raise AudioInputError("AUDIO_TOO_LONG", "Audio exceeds the 30 second limit")
    return samples


class WhisperTranscriber:
    """One preloaded CPU int8 model and at most one inference at a time."""

    def __init__(self, model_path: str, model_name: str = "small", cpu_threads: int = 4):
        if not model_path:
            raise ModelInitializationError("A pre-downloaded model path is required")
        started = time.perf_counter()
        try:
            self.model = WhisperModel(
                model_path,
                device="cpu",
                compute_type="int8",
                cpu_threads=cpu_threads,
                num_workers=1,
                local_files_only=True,
            )
        except Exception as error:
            raise ModelInitializationError(
                "The configured local Whisper model could not be loaded"
            ) from error
        self.model_name = model_name
        self.load_duration_seconds = time.perf_counter() - started
        self._inference_lock = threading.Lock()

    def transcribe(self, data: bytes, content_type: str) -> TranscriptionResult:
        if not self._inference_lock.acquire(blocking=False):
            raise InferenceBusyError("A transcription is already in progress")
        started = time.perf_counter()
        try:
            samples = validate_and_decode_audio(data, content_type)
            segments, info = self.model.transcribe(
                samples,
                language="id",
                task="transcribe",
                beam_size=1,
                vad_filter=False,
            )
            text = " ".join(segment.text.strip() for segment in segments).strip()
            if not text:
                raise AudioInputError("NO_SPEECH", "No speech was recognized")
            return TranscriptionResult(
                text=text,
                model=self.model_name,
                language=info.language,
                duration_seconds=time.perf_counter() - started,
            )
        finally:
            self._inference_lock.release()
