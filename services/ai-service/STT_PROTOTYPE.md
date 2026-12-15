# AVBP local STT prototype

This prototype adds an opt-in, local-only development transcription endpoint. It does not change the Node API, kiosk voice flow, tenant/session contracts, or the deterministic conversation response. The default AI Service startup does not load or download any speech model.

## Pinned runtime

The Python service remains pinned to Python 3.13. The prototype pins `faster-whisper==1.2.1`, `ctranslate2==4.9.3`, and `av==18.1.1`. faster-whisper 1.2.1 currently passes a PyAV argument removed in PyAV 19, so keep PyAV below 19 until a released faster-whisper package contains the compatibility fix. These releases have Python 3.13 and Apple Silicon wheels; Colima uses its Linux CPU backend and does not use macOS Metal/MPS.

## Model artifacts

Provisioning supports the multilingual SYSTRAN CTranslate2 conversions. The downloader verifies `model.bin` before declaring the artifact ready.

| Name  | Repository                     | Pinned revision                            | `model.bin` SHA-256                                                |
| ----- | ------------------------------ | ------------------------------------------ | ------------------------------------------------------------------ |
| tiny  | `Systran/faster-whisper-tiny`  | `d90ca5fe260221311c53c58e660288d3deb8d356` | `dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1` |
| base  | `Systran/faster-whisper-base`  | `5ff83050b029cf4730c8c89ce0c835b2ea15c6f9` | `d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9` |
| small | `Systran/faster-whisper-small` | `536b0662742c02347bc0e980a01041f333bce120` | `3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671` |

The selected small checkpoint is approximately 486 MB on disk. Model files are stored outside the repository under `~/.cache/avbp/models/whisper-{tiny,base,small}` by default and are not committed. The model repositories declare MIT licensing; review the upstream model card and license before any redistribution or production use.

Downloading is a separate, explicit provisioning action; normal service startup uses a local path and `local_files_only=True`:

```sh
cd services/ai-service
uv run --frozen python scripts/provision_stt_model.py small
```

## Local development endpoint

Run a separate AI Service process bound to loopback, using a locally provisioned checkpoint. Supply `AI_SERVICE_TOKEN` through the shell's secure environment mechanism; do not put it in source control or a command history. This endpoint is disabled unless both flags are enabled and rejects non-loopback clients.

```sh
cd services/ai-service
export AVBP_STT_ENABLED=1
export AVBP_STT_DEV_MODE=1
export AVBP_STT_MODEL_NAME=small
export AVBP_STT_MODEL_PATH="$HOME/.cache/avbp/models/whisper-small"
export AVBP_STT_CPU_THREADS=4
uv run --frozen uvicorn app.main:app --host 127.0.0.1 --port 8001
```

Open `http://127.0.0.1:8001/dev/stt`, enter the internal token for this local process in the password field, choose an audio file, and submit. The page does not store the token. The endpoint accepts WAV, WebM, Ogg, or MP4-family audio up to 5 MiB and 30 seconds. It returns Indonesian text, model name, detected language, and processing duration. Inference is limited to one concurrent request; further requests receive HTTP 429. Audio is read into memory and is not written to a file or database. Do not place this development port behind a public reverse proxy.

## Approved-audio benchmark v0.2

The default local dataset location is `services/ai-service/.local/stt-benchmark/`; it is Git-ignored. Create `manifest.json` there only after placing explicitly approved WAV, WebM, Ogg, or MP4 audio under that local directory. `benchmark/manifest.example.json` intentionally has an empty `samples` array, and `benchmark/manifest.schema.json` defines the formal v2 field constraints. The validator accepts only `consent_status: "explicitly_approved"`; every entry must include:

| Field                  | Requirement                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `sample_id`            | Unique, stable ID.                                                                       |
| `audio_path`           | Relative path beneath the manifest directory; audio must exist and decode.               |
| `language`             | Exactly `id`.                                                                            |
| `duration_seconds`     | Positive measured duration, at most 30 seconds, matching decoded audio within tolerance. |
| `reference_transcript` | Non-empty transcript.                                                                    |
| `reference_verified`   | Exactly `true`; the transcript was checked against the recording.                        |
| `consent_status`       | Exactly `explicitly_approved`; pending, unknown, or denied samples are rejected.         |
| `source`               | Non-empty source/consent provenance description.                                         |

All samples are validated before any model initialization. Any invalid sample rejects the entire dataset. The runner never downloads models. It requires local directories for all three pinned model sizes, runs each in a fresh process with CPU int8, language `id`, task `transcribe`, beam size 1, VAD disabled, one warm-up per sample, then three or more timed warm trials. The subprocess captures model output; raw transcripts are saved only to local JSON/Markdown reports under the ignored directory and are not printed to logs.

WER and CER both use Unicode NFKC, lowercase, punctuation removal, and whitespace collapse. WER is word-level edit distance divided by reference word count. CER is character-level edit distance over normalized text, retaining collapsed spaces, divided by normalized reference character count. Per-sample WER/CER use warm trial 1; repeat consistency compares all warm trials. Aggregate scores are micro-averaged by total reference words/characters. RTF is median warm latency divided by measured audio duration. Peak RSS is reported per isolated model worker, not attributed to individual samples.

```sh
cd services/ai-service
uv run --frozen python scripts/benchmark_stt.py
```

When no approved dataset is present, this writes JSON and Markdown reports with status `NOT_RUN_NO_APPROVED_DATASET` and does not load models. The CLI rejects manifest/audio and report paths outside the Git-ignored `.local/stt-benchmark/` directory; this keeps private recordings and reports containing raw transcripts out of tracked project paths. Model directories can be supplied with repeated `--model tiny=/local/path`, `--model base=/local/path`, and `--model small=/local/path` flags.

### Measurements from the current development host

Host architecture is Apple Silicon ARM64, macOS 26.6.2, Python 3.13.10; the model loader used CPU int8 with four threads. Actual checkpoint loading completed for all three sizes. These figures are initialization only; RSS is the process high-water measurement through model load, before any transcription.

| Model | Model load | Process cold start | RSS after load |
| ----- | ---------: | -----------------: | -------------: |
| tiny  |    0.129 s |            0.465 s |      258.9 MiB |
| base  |    0.202 s |            0.441 s |      362.7 MiB |
| small |    0.568 s |            0.822 s |      772.6 MiB |

No warm transcription latency or model quality result is reported yet. The earlier macOS `say` attempt returned empty AIFF audio (zero frames); those files are invalid and are not part of a benchmark dataset. No audio is synthesized by the v0.2 runner. Supply approved audio and verified references before requesting measured inference results.

## Current limitations

- Audio arrives as one completed utterance; no partial transcript or streaming is implemented.
- No approved audio dataset is currently available, so real speech quality and warm inference remain unmeasured.
- Model initialization fails when STT is explicitly enabled without a valid pre-provisioned local model. It does not fall back to downloads or cloud services.
- The current Python 3.13 host and Docker/Colima images must be tested separately; this prototype does not enable Metal/MPS inside containers.
