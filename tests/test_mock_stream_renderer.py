"""Unit tests for pre-generated mock stream JPEG assets."""

import sys

import pytest

from pi_camera_in_docker import mock_stream_renderer


def jpeg_dimensions(data: bytes) -> tuple[int, int]:
    """Read JPEG frame dimensions from a baseline or progressive SOF marker."""
    assert data[:2] == b"\xff\xd8"
    offset = 2
    sof_markers = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    while offset < len(data):
        assert data[offset] == 0xFF
        marker = data[offset + 1]
        offset += 2
        if marker in {0xD8, 0xD9} or 0xD0 <= marker <= 0xD7:
            continue
        segment_length = int.from_bytes(data[offset : offset + 2], "big")
        if marker in sof_markers:
            return (
                int.from_bytes(data[offset + 5 : offset + 7], "big"),
                int.from_bytes(data[offset + 3 : offset + 5], "big"),
            )
        offset += segment_length
    raise AssertionError("JPEG has no start-of-frame marker")


@pytest.mark.parametrize("width,height", [(640, 480), (1280, 720), (1920, 1080)])
@pytest.mark.parametrize("quality", [75, 85, 90])
def test_render_mio_mock_frame_loads_valid_asset(width, height, quality, monkeypatch):
    """Renderer returns a valid sized JPEG without invoking optional image libraries."""
    monkeypatch.setitem(sys.modules, "cairosvg", None)

    frame = mock_stream_renderer.render_mio_mock_frame(width, height, quality)

    assert jpeg_dimensions(frame) == (width, height)
    assert frame.endswith(b"\xff\xd9")


def test_render_black_mock_frame_loads_black_fallback():
    """Fallback asset is a valid JPEG at the selected dimensions."""
    frame = mock_stream_renderer.render_black_mock_frame(640, 480, 75)

    assert jpeg_dimensions(frame) == (640, 480)
    assert frame.endswith(b"\xff\xd9")


@pytest.mark.parametrize("args", [(320, 240, 85), (640, 480, 88)])
def test_unsupported_settings_are_explicit(args):
    """Unsupported mock output dimensions and qualities raise clear errors."""
    with pytest.raises(mock_stream_renderer.MockStreamRenderError, match="Unsupported mock camera"):
        mock_stream_renderer.render_mio_mock_frame(*args)


def test_closest_supported_mock_settings_selects_nearest_preset():
    """Recovery maps unsupported camera settings to the nearest generated JPEG."""
    assert mock_stream_renderer.closest_supported_mock_settings(1024, 768, 88) == (1280, 720, 90)
