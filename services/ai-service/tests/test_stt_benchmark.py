import json
import subprocess
import sys
from pathlib import Path

import pytest

from app.stt_benchmark import (
    ManifestValidationError,
    NoApprovedDatasetError,
    aggregate_metrics,
    calculate_metrics,
    execute_benchmark,
    initial_report,
    normalize_text,
    render_markdown,
    validate_manifest,
    write_reports,
)


def write_manifest(tmp_path: Path, samples: list[dict]) -> Path:
    sample_dir = tmp_path / "samples"
    sample_dir.mkdir(exist_ok=True)
    default_audio = sample_dir / "recording.wav"
    if samples and not default_audio.exists():
        default_audio.write_bytes(b"mock bytes; inspector is injected in this unit test")
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps({"schema_version": 2, "samples": samples}), encoding="utf-8")
    return manifest


def approved_sample(**overrides) -> dict:
    return {
        "sample_id": "id-sample-001",
        "audio_path": "samples/recording.wav",
        "language": "id",
        "duration_seconds": 2.0,
        "reference_transcript": "Selamat pagi, saya ingin bertanya.",
        "reference_verified": True,
        "consent_status": "explicitly_approved",
        "source": "operator-recorded-with-consent",
        **overrides,
    }


def fake_audio_inspector(_audio: bytes, _content_type: str) -> float:
    return 2.0


def test_published_manifest_schema_marks_consent_and_reference_requirements():
    schema_path = Path(__file__).resolve().parents[1] / "benchmark" / "manifest.schema.json"
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    sample = schema["$defs"]["sample"]
    assert set(sample["required"]) == {
        "sample_id",
        "audio_path",
        "language",
        "duration_seconds",
        "reference_transcript",
        "reference_verified",
        "consent_status",
        "source",
    }
    assert sample["properties"]["language"]["const"] == "id"
    assert sample["properties"]["reference_verified"]["const"] is True
    assert sample["properties"]["consent_status"]["const"] == "explicitly_approved"


def test_manifest_requires_unique_id_and_all_required_fields(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample()])
    rows = validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert len(rows) == 1
    assert rows[0].sample_id == "id-sample-001"
    assert rows[0].language == "id"
    assert rows[0].duration_seconds == 2.0


def test_duplicate_sample_ids_reject_entire_manifest(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(), approved_sample(audio_path="samples/other.wav")])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "DUPLICATE_SAMPLE_ID" in {issue.code for issue in raised.value.issues}


def test_missing_audio_and_path_escape_are_rejected(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(audio_path="../../outside.wav")])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    codes = {issue.code for issue in raised.value.issues}
    assert "AUDIO_FILE_UNAVAILABLE" in codes


def test_actual_audio_decode_rejects_malformed_file(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample()])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest)
    assert "INVALID_OR_UNREADABLE_AUDIO" in {issue.code for issue in raised.value.issues}


def test_empty_reference_transcript_rejected(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(reference_transcript="  !!!  ")])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "EMPTY_REFERENCE_TRANSCRIPT" in {issue.code for issue in raised.value.issues}


def test_reference_transcript_must_be_marked_verified(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(reference_verified=False)])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "REFERENCE_NOT_VERIFIED" in {issue.code for issue in raised.value.issues}


def test_consent_must_be_explicit_for_every_sample(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(consent_status="pending")])
    with pytest.raises(NoApprovedDatasetError):
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)

    manifest = write_manifest(
        tmp_path,
        [approved_sample(), approved_sample(sample_id="id-sample-002", consent_status="pending")],
    )
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "CONSENT_NOT_EXPLICITLY_APPROVED" in {issue.code for issue in raised.value.issues}


@pytest.mark.parametrize("language", ["en", "id-ID", "", None, ["id"]])
def test_only_id_language_is_accepted(tmp_path, language):
    manifest = write_manifest(tmp_path, [approved_sample(language=language)])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "UNSUPPORTED_LANGUAGE" in {issue.code for issue in raised.value.issues}


def test_manifest_duration_must_match_decoded_audio(tmp_path):
    manifest = write_manifest(tmp_path, [approved_sample(duration_seconds=2.5)])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "DURATION_MISMATCH" in {issue.code for issue in raised.value.issues}


@pytest.mark.parametrize("duration", ["N/A", None, 0, True, 31])
def test_manifest_rejects_missing_or_out_of_range_duration(tmp_path, duration):
    manifest = write_manifest(tmp_path, [approved_sample(duration_seconds=duration)])
    with pytest.raises(ManifestValidationError) as raised:
        validate_manifest(manifest, audio_inspector=fake_audio_inspector)
    assert "INVALID_DURATION" in {issue.code for issue in raised.value.issues}


def test_text_normalization_and_wer_cer_metrics_are_consistent():
    assert normalize_text("  HALO, saya—punya REKENING! ") == "halo saya punya rekening"
    metrics = calculate_metrics("Halo, saya punya rekening.", "HALO saya rekening", 4.0, 0.8)
    assert metrics["word_edits"] == 1
    assert metrics["reference_word_count"] == 4
    assert metrics["wer"] == 0.25
    assert metrics["character_edits"] == 6
    assert metrics["reference_character_count"] == 24
    assert metrics["cer"] == 0.25
    assert metrics["real_time_factor"] == 0.2


def test_aggregate_metrics_use_micro_error_rates():
    first = calculate_metrics("satu dua", "satu", 2.0, 1.0)
    second = calculate_metrics("tiga", "tiga", 1.0, 0.5)
    aggregate = aggregate_metrics([first, second])
    assert aggregate["sample_count"] == 2
    assert aggregate["wer"] == 1 / 3
    assert aggregate["cer"] == 1 / 3


def test_report_files_include_status_and_raw_transcripts(tmp_path):
    report = initial_report("COMPLETED")
    report["dataset"] = {"sample_count": 1}
    report["models"] = [{
        "model": "tiny",
        "cold_model_initialization_seconds": 0.5,
        "peak_process_rss_megabytes": 100,
        "aggregate": {"wer": 0.0, "cer": 0.0},
        "samples": [{
            "sample_id": "id-sample-001",
            "audio_duration_seconds": 2.0,
            "warm_inference_latency_seconds_median": 0.2,
            "real_time_factor": 0.1,
            "wer": 0.0,
            "cer": 0.0,
            "consistent_trial_count": 3,
            "trial_count": 3,
            "raw_transcripts": ["hasil transcript lokal"],
        }],
    }]
    json_path, markdown_path = write_reports(report, tmp_path)
    assert json.loads(json_path.read_text(encoding="utf-8"))["status"] == "COMPLETED"
    assert "hasil transcript lokal" in markdown_path.read_text(encoding="utf-8")
    assert "## Model `tiny`" in render_markdown(report)


def test_empty_dataset_emits_not_run_status_without_model_worker(tmp_path):
    manifest = write_manifest(tmp_path, [])

    def should_not_run(*_args):
        raise AssertionError("model worker must not run without an approved dataset")

    report = execute_benchmark(
        manifest,
        tmp_path / "reports",
        {},
        model_runner=should_not_run,
    )
    assert report["status"] == "NOT_RUN_NO_APPROVED_DATASET"
    assert (tmp_path / "reports" / "stt-benchmark-v0.2.json").is_file()
    assert (tmp_path / "reports" / "stt-benchmark-v0.2.md").is_file()


def test_missing_dataset_emits_not_run_status_without_model_worker(tmp_path):
    report = execute_benchmark(
        tmp_path / "missing.json",
        tmp_path / "reports",
        {},
    )
    assert report["status"] == "NOT_RUN_NO_APPROVED_DATASET"


@pytest.mark.parametrize("argument", ["--manifest", "--output-dir"])
def test_cli_rejects_paths_outside_gitignored_local_directory(tmp_path, argument):
    script = Path(__file__).resolve().parents[1] / "scripts" / "benchmark_stt.py"
    outside_path = tmp_path / "outside"
    completed = subprocess.run(
        [sys.executable, str(script), argument, str(outside_path)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert completed.returncode == 2
    assert "inside the ignored local benchmark directory" in completed.stderr

