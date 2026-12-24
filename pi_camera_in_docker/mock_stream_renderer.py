"""Load pre-generated mock stream JPEG frames from bundled static assets."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path


class MockStreamRenderError(RuntimeError):
    """Raised when a requested mock stream asset is unsupported or unavailable."""


SUPPORTED_RESOLUTIONS = {(640, 480), (1280, 720), (1920, 1080)}
SUPPORTED_JPEG_QUALITIES = {75, 85, 90}
_ASSET_ROOT = Path(__file__).resolve().parent / "static" / "img" / "mio" / "mock_frames"


@lru_cache(maxsize=18)
def render_mio_mock_frame(width: int, height: int, jpeg_quality: int) -> bytes:
    """Load a cached Mio JPEG for a supported mock resolution and quality."""
    return _load_frame(width, height, jpeg_quality, fallback=False)


@lru_cache(maxsize=18)
def render_black_mock_frame(width: int, height: int, jpeg_quality: int) -> bytes:
    """Load a cached black JPEG for a supported mock resolution and quality."""
    return _load_frame(width, height, jpeg_quality, fallback=True)


def _load_frame(width: int, height: int, jpeg_quality: int, *, fallback: bool) -> bytes:
    """Read one generated JPEG asset, rejecting settings without a matching file."""
    resolution = (width, height)
    if resolution not in SUPPORTED_RESOLUTIONS:
        supported = ", ".join(f"{w}x{h}" for w, h in sorted(SUPPORTED_RESOLUTIONS))
        raise MockStreamRenderError(
            f"Unsupported mock camera resolution {width}x{height}; supported: {supported}"
        )
    if jpeg_quality not in SUPPORTED_JPEG_QUALITIES:
        supported_qualities = ", ".join(str(value) for value in sorted(SUPPORTED_JPEG_QUALITIES))
        raise MockStreamRenderError(
            f"Unsupported mock camera JPEG quality {jpeg_quality}; supported: {supported_qualities}"
        )

    kind = "black" if fallback else "mio"
    path = _ASSET_ROOT / f"{kind}_{width}x{height}_q{jpeg_quality}.jpg"
    try:
        return path.read_bytes()
    except OSError as exc:
        raise MockStreamRenderError(f"Failed to read mock stream JPEG asset: {path}") from exc
