"""RTSP camera frame capture and multi-face recognition helpers."""

from __future__ import annotations

import base64
from typing import Any, Dict, Optional, Sequence, Union

import cv2
import numpy as np

from app.engine import recognize_faces
from app.schemas import EnrolledStudent

SUPPORTED_RTSP_PREFIXES = ("rtsp://", "rtsps://")


def _encode_preview_base64(frame: np.ndarray) -> str:
    """Encode an OpenCV BGR frame as a JPEG data URI for optional UI preview."""
    ok, buffer = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
    if not ok:
        return ""
    encoded = base64.b64encode(buffer.tobytes()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}"


def grab_latest_rtsp_frame(
    rtsp_url: str,
    flush_frames: int = 5,
    timeout_ms: int = 5000,
) -> np.ndarray:
    """Connect to an RTSP stream, flush buffered frames, grab the latest frame, and release cleanly."""
    clean_url = rtsp_url.strip()
    if not clean_url.lower().startswith(SUPPORTED_RTSP_PREFIXES):
        raise ValueError("rtspUrl must start with 'rtsp://' or 'rtsps://'.")

    cap = cv2.VideoCapture(clean_url, cv2.CAP_FFMPEG)
    try:
        if not cap.isOpened():
            raise RuntimeError(f"Unable to open RTSP stream: {clean_url}")

        # Keep internal buffer minimal and apply timeouts when supported by OpenCV backend.
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if hasattr(cv2, "CAP_PROP_OPEN_TIMEOUT_MSEC"):
            cap.set(cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, float(timeout_ms))
        if hasattr(cv2, "CAP_PROP_READ_TIMEOUT_MSEC"):
            cap.set(cv2.CAP_PROP_READ_TIMEOUT_MSEC, float(timeout_ms))

        # Flush stale buffered frames so we evaluate the freshest frame available.
        for _ in range(max(0, flush_frames)):
            cap.grab()

        ok, frame = cap.read()
        if not ok or frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
            raise RuntimeError(f"Failed to capture a valid frame from RTSP stream: {clean_url}")

        return frame
    finally:
        cap.release()


def recognize_rtsp_stream(
    rtsp_url: str,
    enrolled_students: Sequence[Union[EnrolledStudent, Dict[str, Any]]],
    threshold: float = 0.34,
    flush_frames: int = 5,
    include_preview: bool = True,
    analyzer: Optional[Any] = None,
) -> Dict[str, Any]:
    """Grab the latest frame from an RTSP stream and run multi-face recognition."""
    frame = grab_latest_rtsp_frame(rtsp_url=rtsp_url, flush_frames=flush_frames)
    result = recognize_faces(
        frame=frame,
        enrolled_students=enrolled_students,
        threshold=threshold,
        analyzer=analyzer,
    )
    if include_preview:
        preview = _encode_preview_base64(frame)
        if preview:
            result["frameBase64"] = preview
    return result
