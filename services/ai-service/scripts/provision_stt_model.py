"""Explicitly download and verify a pinned Whisper model outside normal startup."""

from __future__ import annotations

import argparse
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from huggingface_hub import snapshot_download

from app.stt_models import MODEL_ARTIFACTS


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model", choices=MODEL_ARTIFACTS, default="small", nargs="?")
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path.home() / ".cache" / "avbp" / "models",
    )
    args = parser.parse_args()
    artifact = MODEL_ARTIFACTS[args.model]
    destination = args.cache_dir / f"whisper-{artifact.name}"
    destination.mkdir(parents=True, exist_ok=True)
    snapshot_download(
        repo_id=artifact.repository,
        revision=artifact.revision,
        local_dir=destination,
        allow_patterns=["config.json", "model.bin", "tokenizer.json", "vocabulary.txt"],
    )
    model_path = destination / "model.bin"
    digest = hashlib.sha256(model_path.read_bytes()).hexdigest()
    if digest != artifact.model_sha256:
        model_path.unlink(missing_ok=True)
        raise SystemExit("Downloaded model checksum did not match the pinned artifact")
    print(f"Verified {artifact.repository}@{artifact.revision}")
    print(f"Model path: {destination}")
    print(f"model.bin SHA-256: {digest}")


if __name__ == "__main__":
    main()
