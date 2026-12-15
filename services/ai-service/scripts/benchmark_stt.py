"""Run the v0.2 local benchmark, or record its not-run status without audio."""

from __future__ import annotations

import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.stt_benchmark import execute_benchmark


def parse_model(value: str) -> tuple[str, Path]:
    name, separator, path = value.partition("=")
    if not separator or name not in {"tiny", "base", "small"}:
        raise argparse.ArgumentTypeError("model must be tiny=/local/path, base=/local/path, or small=/local/path")
    return name, Path(path).expanduser()


def require_private_local_path(path: Path, local_root: Path, label: str) -> Path:
    """Keep manifests, audio, and transcript-bearing reports in ignored storage."""
    resolved = path.expanduser().resolve()
    try:
        resolved.relative_to(local_root.resolve())
    except ValueError:
        raise ValueError(f"{label} must be inside the ignored local benchmark directory") from None
    return resolved


def main() -> int:
    service_root = Path(__file__).resolve().parents[1]
    default_data_dir = service_root / ".local" / "stt-benchmark"
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, default=default_data_dir / "manifest.json")
    parser.add_argument("--output-dir", type=Path, default=default_data_dir / "reports")
    parser.add_argument("--model", action="append", type=parse_model, default=[])
    parser.add_argument("--trials", type=int, default=3)
    args = parser.parse_args()

    try:
        manifest_path = require_private_local_path(args.manifest, default_data_dir, "manifest")
        output_dir = require_private_local_path(args.output_dir, default_data_dir, "report directory")
    except ValueError as error:
        parser.error(str(error))

    model_paths = {name: path for name, path in args.model}
    for name in ("tiny", "base", "small"):
        model_paths.setdefault(name, Path.home() / ".cache" / "avbp" / "models" / f"whisper-{name}")

    report = execute_benchmark(
        manifest_path=manifest_path,
        output_dir=output_dir,
        model_paths=model_paths,
        trials=args.trials,
    )
    print(f"Benchmark status: {report['status']}")
    print(f"JSON report: {(output_dir / 'stt-benchmark-v0.2.json')}")
    print(f"Markdown report: {(output_dir / 'stt-benchmark-v0.2.md')}")
    return 0 if report["status"] in {"COMPLETED", "NOT_RUN_NO_APPROVED_DATASET"} else 2


if __name__ == "__main__":
    raise SystemExit(main())
