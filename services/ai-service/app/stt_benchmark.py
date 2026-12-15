"""Approved-audio manifest validation, metrics, and local benchmark reports."""

from __future__ import annotations

import json
import math
import re
import statistics
import subprocess
import sys
import unicodedata
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Callable

import numpy as np

from app.stt import MAX_AUDIO_BYTES, MAX_AUDIO_SECONDS, AudioInputError, validate_and_decode_audio

MANIFEST_SCHEMA_VERSION = 2
APPROVED_CONSENT_STATUS = "explicitly_approved"
SUPPORTED_LANGUAGES = {"id"}
CONTENT_TYPES_BY_SUFFIX = {
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".mp4": "audio/mp4",
    ".m4a": "audio/m4a",
}
DURATION_TOLERANCE_SECONDS = 0.1
SAMPLE_ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")


@dataclass(frozen=True)
class ValidatedSample:
    sample_id: str
    audio_path: Path
    language: str
    duration_seconds: float
    reference_transcript: str
    source: str


@dataclass(frozen=True)
class ValidationIssue:
    sample_id: str | None
    code: str
    field: str | None = None

    def as_dict(self) -> dict[str, str]:
        result = {"code": self.code}
        if self.sample_id:
            result["sample_id"] = self.sample_id
        if self.field:
            result["field"] = self.field
        return result


class NoApprovedDatasetError(Exception):
    pass


class ManifestValidationError(Exception):
    def __init__(self, issues: list[ValidationIssue], candidate_count: int = 0):
        super().__init__("Benchmark manifest validation failed")
        self.issues = issues
        self.candidate_count = candidate_count


AudioInspector = Callable[[bytes, str], float]


def inspect_audio_duration(audio_bytes: bytes, content_type: str) -> float:
    samples: np.ndarray = validate_and_decode_audio(audio_bytes, content_type)
    return float(samples.size / 16_000)


def _valid_text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def validate_manifest(
    manifest_path: Path,
    audio_inspector: AudioInspector = inspect_audio_duration,
) -> list[ValidatedSample]:
    """Validate every entry and every audio file before any model can be loaded."""
    if not manifest_path.is_file():
        raise NoApprovedDatasetError("Manifest file is not present")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError):
        raise ManifestValidationError([ValidationIssue(None, "MANIFEST_UNREADABLE")]) from None
    if not isinstance(manifest, dict) or manifest.get("schema_version") != MANIFEST_SCHEMA_VERSION:
        raise ManifestValidationError([ValidationIssue(None, "UNSUPPORTED_SCHEMA_VERSION")])
    rows = manifest.get("samples")
    if not isinstance(rows, list):
        raise ManifestValidationError([ValidationIssue(None, "SAMPLES_MUST_BE_A_LIST", "samples")])
    if not rows:
        raise NoApprovedDatasetError("Manifest contains no samples")
    if not any(
        isinstance(row, dict) and row.get("consent_status") == APPROVED_CONSENT_STATUS
        for row in rows
    ):
        raise NoApprovedDatasetError("No sample has explicit approved consent")

    root = manifest_path.resolve().parent
    issues: list[ValidationIssue] = []
    validated: list[ValidatedSample] = []
    seen_ids: set[str] = set()

    for row in rows:
        if not isinstance(row, dict):
            issues.append(ValidationIssue(None, "SAMPLE_MUST_BE_AN_OBJECT"))
            continue
        sample_id = row.get("sample_id") if isinstance(row.get("sample_id"), str) else None
        before = len(issues)

        if not sample_id or not SAMPLE_ID_PATTERN.fullmatch(sample_id):
            issues.append(ValidationIssue(sample_id, "INVALID_SAMPLE_ID", "sample_id"))
        elif sample_id in seen_ids:
            issues.append(ValidationIssue(sample_id, "DUPLICATE_SAMPLE_ID", "sample_id"))
        else:
            seen_ids.add(sample_id)

        audio_value = row.get("audio_path")
        audio_path: Path | None = None
        content_type: str | None = None
        if not _valid_text(audio_value):
            issues.append(ValidationIssue(sample_id, "AUDIO_PATH_REQUIRED", "audio_path"))
        else:
            relative = Path(audio_value)
            if relative.is_absolute():
                issues.append(ValidationIssue(sample_id, "AUDIO_PATH_MUST_BE_RELATIVE", "audio_path"))
            else:
                content_type = CONTENT_TYPES_BY_SUFFIX.get(relative.suffix.lower())
                if content_type is None:
                    issues.append(ValidationIssue(sample_id, "UNSUPPORTED_AUDIO_FORMAT", "audio_path"))
                try:
                    resolved = (root / relative).resolve(strict=True)
                    resolved.relative_to(root)
                    if not resolved.is_file():
                        raise OSError
                    audio_path = resolved
                except (OSError, ValueError):
                    issues.append(ValidationIssue(sample_id, "AUDIO_FILE_UNAVAILABLE", "audio_path"))

        language = row.get("language")
        if not isinstance(language, str) or language not in SUPPORTED_LANGUAGES:
            issues.append(ValidationIssue(sample_id, "UNSUPPORTED_LANGUAGE", "language"))

        declared_duration = row.get("duration_seconds")
        if (
            isinstance(declared_duration, bool)
            or not isinstance(declared_duration, (int, float))
            or not math.isfinite(float(declared_duration))
            or declared_duration <= 0
            or declared_duration > MAX_AUDIO_SECONDS
        ):
            issues.append(ValidationIssue(sample_id, "INVALID_DURATION", "duration_seconds"))

        reference = row.get("reference_transcript")
        if not _valid_text(reference) or not normalize_text(reference):
            issues.append(ValidationIssue(sample_id, "EMPTY_REFERENCE_TRANSCRIPT", "reference_transcript"))
        if row.get("reference_verified") is not True:
            issues.append(ValidationIssue(sample_id, "REFERENCE_NOT_VERIFIED", "reference_verified"))

        if row.get("consent_status") != APPROVED_CONSENT_STATUS:
            issues.append(ValidationIssue(sample_id, "CONSENT_NOT_EXPLICITLY_APPROVED", "consent_status"))

        source = row.get("source")
        if not _valid_text(source):
            issues.append(ValidationIssue(sample_id, "SOURCE_REQUIRED", "source"))

        if len(issues) != before:
            continue
        assert audio_path is not None and content_type is not None
        try:
            size = audio_path.stat().st_size
            if size <= 0 or size > MAX_AUDIO_BYTES:
                raise AudioInputError("INVALID_AUDIO_SIZE", "invalid size")
            audio_bytes = audio_path.read_bytes()
            actual_duration = float(audio_inspector(audio_bytes, content_type))
            if not math.isfinite(actual_duration) or actual_duration <= 0:
                raise AudioInputError("INVALID_AUDIO_DURATION", "invalid duration")
            tolerance = max(DURATION_TOLERANCE_SECONDS, actual_duration * 0.01)
            if abs(float(declared_duration) - actual_duration) > tolerance:
                issues.append(ValidationIssue(sample_id, "DURATION_MISMATCH", "duration_seconds"))
                continue
        except (OSError, AudioInputError, ValueError, TypeError):
            issues.append(ValidationIssue(sample_id, "INVALID_OR_UNREADABLE_AUDIO", "audio_path"))
            continue

        validated.append(
            ValidatedSample(
                sample_id=sample_id,
                audio_path=audio_path,
                language="id",
                duration_seconds=actual_duration,
                reference_transcript=reference.strip(),
                source=source.strip(),
            )
        )

    if issues:
        raise ManifestValidationError(issues, candidate_count=len(rows))
    return validated


def normalize_text(value: str) -> str:
    """NFKC, lowercase, remove punctuation, and collapse whitespace for WER/CER."""
    normalized = unicodedata.normalize("NFKC", value).lower()
    characters = [char if char.isalnum() or char.isspace() else " " for char in normalized]
    return " ".join("".join(characters).split())


def edit_distance(left: str | list[str], right: str | list[str]) -> int:
    left_items = list(left) if isinstance(left, str) else left
    right_items = list(right) if isinstance(right, str) else right
    previous = list(range(len(right_items) + 1))
    for index, item in enumerate(left_items, 1):
        current = [index]
        for column, other in enumerate(right_items, 1):
            current.append(
                min(
                    current[-1] + 1,
                    previous[column] + 1,
                    previous[column - 1] + (item != other),
                )
            )
        previous = current
    return previous[-1]


def calculate_metrics(reference: str, hypothesis: str, duration_seconds: float, latency_seconds: float) -> dict:
    normalized_reference = normalize_text(reference)
    normalized_hypothesis = normalize_text(hypothesis)
    reference_words = normalized_reference.split()
    hypothesis_words = normalized_hypothesis.split()
    word_edits = edit_distance(reference_words, hypothesis_words)
    char_edits = edit_distance(normalized_reference, normalized_hypothesis)
    reference_characters = len(normalized_reference)
    return {
        "wer": word_edits / len(reference_words) if reference_words else None,
        "cer": char_edits / reference_characters if reference_characters else None,
        "word_edits": word_edits,
        "reference_word_count": len(reference_words),
        "character_edits": char_edits,
        "reference_character_count": reference_characters,
        "warm_inference_latency_seconds": latency_seconds,
        "audio_duration_seconds": duration_seconds,
        "real_time_factor": latency_seconds / duration_seconds if duration_seconds > 0 else None,
    }


def aggregate_metrics(sample_results: list[dict]) -> dict:
    word_denominator = sum(item["reference_word_count"] for item in sample_results)
    char_denominator = sum(item["reference_character_count"] for item in sample_results)
    return {
        "sample_count": len(sample_results),
        "wer": sum(item["word_edits"] for item in sample_results) / word_denominator if word_denominator else None,
        "cer": sum(item["character_edits"] for item in sample_results) / char_denominator if char_denominator else None,
        "median_warm_inference_latency_seconds": statistics.median(
            item["warm_inference_latency_seconds"] for item in sample_results
        ) if sample_results else None,
        "median_real_time_factor": statistics.median(
            item["real_time_factor"] for item in sample_results
        ) if sample_results else None,
    }


def initial_report(status: str, reason: str | None = None) -> dict:
    return {
        "report_version": 2,
        "status": status,
        "generated_at": datetime.now(UTC).isoformat(),
        "configuration": {
            "engine": "faster-whisper",
            "compute": "cpu:int8",
            "language": "id",
            "task": "transcribe",
            "beam_size": 1,
            "warm_trials": None,
            "text_normalization": "Unicode NFKC, lowercase, punctuation removed, whitespace collapsed; WER uses words, CER uses normalized characters including spaces",
            "quality_scoring": "WER/CER use warm trial 1; repeat consistency compares all warm trial transcripts",
        },
        "dataset": {"sample_count": 0},
        "models": [],
        "issues": [],
        "reason": reason,
    }


def write_reports(report: dict, output_dir: Path) -> tuple[Path, Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    json_path = output_dir / "stt-benchmark-v0.2.json"
    markdown_path = output_dir / "stt-benchmark-v0.2.md"
    json_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    markdown_path.write_text(render_markdown(report), encoding="utf-8")
    return json_path, markdown_path


def render_markdown(report: dict) -> str:
    lines = [
        "# AVBP STT benchmark v0.2",
        "",
        f"- Status: `{report['status']}`",
        f"- Generated: `{report['generated_at']}`",
        f"- Samples: {report.get('dataset', {}).get('sample_count', 0)}",
        "- Configuration: faster-whisper, CPU int8, language `id`.",
        "- WER/CER normalization: NFKC, lowercase, punctuation removed, whitespace collapsed; CER retains normalized spaces.",
        "",
    ]
    if report.get("reason"):
        lines.extend([f"Reason: {report['reason']}", ""])
    if report.get("issues"):
        lines.extend(["## Validation issues", "", "| Sample ID | Code | Field |", "|---|---|---|"])
        for issue in report["issues"]:
            lines.append(f"| {issue.get('sample_id', '—')} | `{issue['code']}` | {issue.get('field', '—')} |")
        lines.append("")
    for model in report.get("models", []):
        lines.extend([
            f"## Model `{model['model']}`",
            "",
            f"- Model initialization: {model.get('cold_model_initialization_seconds', '—')} s",
            f"- Peak process RSS: {model.get('peak_process_rss_megabytes', 'unavailable')} MiB",
            f"- Aggregate WER: {model.get('aggregate', {}).get('wer', '—')}",
            f"- Aggregate CER: {model.get('aggregate', {}).get('cer', '—')}",
            "",
            "| Sample | Duration (s) | Warm latency median (s) | RTF | WER | CER | Repeat consistency |",
            "|---|---:|---:|---:|---:|---:|---:|",
        ])
        for item in model.get("samples", []):
            lines.append(
                f"| {item['sample_id']} | {item['audio_duration_seconds']:.3f} | "
                f"{item['warm_inference_latency_seconds_median']:.3f} | {item['real_time_factor']:.3f} | "
                f"{item['wer']:.4f} | {item['cer']:.4f} | {item['consistent_trial_count']}/{item['trial_count']} |"
            )
            lines.append(f"\nReference transcript: {item.get('reference_transcript', '')}\n")
            for trial_index, transcript in enumerate(item.get("raw_transcripts", []), 1):
                lines.append(f"\nRaw transcript, trial {trial_index}:\n\n    {transcript.replace(chr(10), ' ')}\n")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def benchmark_worker(model_name: str, model_path: Path, samples: list[dict], trials: int) -> dict:
    """Called in a fresh subprocess per model so RSS is isolated per model."""
    import resource
    import time

    from app.stt import WhisperTranscriber

    transcriber = WhisperTranscriber(str(model_path), model_name=model_name, cpu_threads=4)
    results: list[dict] = []
    for sample in samples:
        content = Path(sample["audio_path"]).read_bytes()
        content_type = CONTENT_TYPES_BY_SUFFIX[Path(sample["audio_path"]).suffix.lower()]
        transcriber.transcribe(content, content_type)  # one unreported warm-up per sample
        trial_texts: list[str] = []
        latencies: list[float] = []
        for _ in range(trials):
            started = time.perf_counter()
            result = transcriber.transcribe(content, content_type)
            elapsed = time.perf_counter() - started
            latencies.append(elapsed)
            trial_texts.append(result.text)
        median_latency = statistics.median(latencies)
        metrics = calculate_metrics(
            sample["reference_transcript"],
            trial_texts[0],
            sample["duration_seconds"],
            median_latency,
        )
        normalized_trial_texts = [normalize_text(item) for item in trial_texts]
        results.append({
            "sample_id": sample["sample_id"],
            "source": sample["source"],
            "consent_status": "explicitly_approved",
            "language": "id",
            "audio_duration_seconds": sample["duration_seconds"],
            "reference_transcript": sample["reference_transcript"],
            **metrics,
            "warm_inference_latency_seconds_median": median_latency,
            "warm_inference_latency_seconds_trials": latencies,
            "consistent_trial_count": sum(item == normalized_trial_texts[0] for item in normalized_trial_texts),
            "trial_count": trials,
            "quality_scored_trial": 1,
            "raw_transcripts": trial_texts,
        })

    peak_rss = None
    try:
        raw_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        peak_rss = raw_rss / (1024 * 1024) if sys.platform == "darwin" else raw_rss / 1024
    except (AttributeError, OSError, ValueError):
        pass
    return {
        "model": model_name,
        "cold_model_initialization_seconds": transcriber.load_duration_seconds,
        "peak_process_rss_megabytes": peak_rss,
        "peak_rss_scope": "model worker process high-water mark; not attributed to individual samples",
        "aggregate": aggregate_metrics(results),
        "samples": results,
    }


def run_model_subprocess(model_name: str, model_path: Path, samples: list[dict], trials: int) -> dict:
    payload = {
        "model_name": model_name,
        "model_path": str(model_path),
        "samples": samples,
        "trials": trials,
    }
    worker_code = (
        "import json,sys; from pathlib import Path; "
        "from app.stt_benchmark import benchmark_worker; "
        "p=json.loads(sys.stdin.read()); "
        "print(json.dumps(benchmark_worker(p['model_name'], Path(p['model_path']), p['samples'], p['trials']), ensure_ascii=False))"
    )
    completed = subprocess.run(
        [sys.executable, "-c", worker_code],
        input=json.dumps(payload, ensure_ascii=False),
        capture_output=True,
        text=True,
        check=False,
        cwd=Path(__file__).resolve().parents[1],
    )
    if completed.returncode != 0:
        raise RuntimeError("MODEL_WORKER_FAILED")
    try:
        return json.loads(completed.stdout)
    except json.JSONDecodeError:
        raise RuntimeError("MODEL_WORKER_INVALID_OUTPUT") from None


def execute_benchmark(
    manifest_path: Path,
    output_dir: Path,
    model_paths: dict[str, Path],
    trials: int = 3,
    model_runner: Callable[[str, Path, list[dict], int], dict] = run_model_subprocess,
) -> dict:
    """Validate the complete dataset before checking/loading any model."""
    report = initial_report("NOT_RUN_NO_APPROVED_DATASET")
    try:
        validated = validate_manifest(manifest_path)
    except NoApprovedDatasetError as error:
        report["reason"] = str(error)
        write_reports(report, output_dir)
        return report
    except ManifestValidationError as error:
        report["status"] = "INVALID_DATASET"
        report["reason"] = "Manifest or one or more samples failed validation; no model was run."
        report["dataset"] = {"sample_count": 0, "candidate_sample_count": error.candidate_count}
        report["issues"] = [issue.as_dict() for issue in error.issues]
        write_reports(report, output_dir)
        return report

    report["dataset"] = {"sample_count": len(validated)}
    required_models = ("tiny", "base", "small")
    missing_models = [
        name for name in required_models
        if name not in model_paths or not model_paths[name].is_dir()
    ]
    if missing_models:
        report["status"] = "NOT_RUN_MODELS_UNAVAILABLE"
        report["reason"] = "One or more local model directories are unavailable; model download is never automatic."
        report["issues"] = [{"code": "LOCAL_MODEL_UNAVAILABLE", "model": name} for name in missing_models]
        write_reports(report, output_dir)
        return report

    if trials < 2 or trials > 20:
        report["status"] = "INVALID_RUN_CONFIGURATION"
        report["reason"] = "Warm inference trials must be between 2 and 20."
        write_reports(report, output_dir)
        return report

    sample_payload = [
        {
            "sample_id": sample.sample_id,
            "audio_path": str(sample.audio_path),
            "language": sample.language,
            "duration_seconds": sample.duration_seconds,
            "reference_transcript": sample.reference_transcript,
            "reference_verified": True,
            "source": sample.source,
            "consent_status": APPROVED_CONSENT_STATUS,
        }
        for sample in validated
    ]
    report["configuration"]["warm_trials"] = trials
    report["dataset"] = {
        "sample_count": len(validated),
        "audio_formats": sorted({sample.audio_path.suffix.lower().lstrip(".") for sample in validated}),
    }
    report["status"] = "COMPLETED"
    for model_name in required_models:
        try:
            report["models"].append(
                model_runner(model_name, model_paths[model_name], sample_payload, trials)
            )
        except Exception:
            report["status"] = "FAILED"
            report["issues"].append({"code": "MODEL_WORKER_FAILED", "model": model_name})
            break
    if report["status"] != "COMPLETED":
        report["reason"] = "A local model worker failed; diagnostic output was suppressed to avoid logging transcript data."
    write_reports(report, output_dir)
    return report
