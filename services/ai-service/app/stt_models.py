"""Pinned upstream model artifacts used by provisioning and benchmarks."""

from dataclasses import dataclass


@dataclass(frozen=True)
class ModelArtifact:
    name: str
    repository: str
    revision: str
    model_sha256: str


MODEL_ARTIFACTS = {
    "tiny": ModelArtifact(
        "tiny",
        "Systran/faster-whisper-tiny",
        "d90ca5fe260221311c53c58e660288d3deb8d356",
        "dcb76c6586fc06cbdac6dd21f14cfd129cc4cdd9dce19bf4ffa62e59cbe6e6d1",
    ),
    "base": ModelArtifact(
        "base",
        "Systran/faster-whisper-base",
        "5ff83050b029cf4730c8c89ce0c835b2ea15c6f9",
        "d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9",
    ),
    "small": ModelArtifact(
        "small",
        "Systran/faster-whisper-small",
        "536b0662742c02347bc0e980a01041f333bce120",
        "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671",
    ),
}
