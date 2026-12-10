"""Unit tests for ml-service/app/rtsp_worker.py."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

ML_SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_ROOT))

from app import rtsp_worker  # noqa: E402
from app.schemas import EnrolledStudent  # noqa: E402


class FakeVideoCapture:
    """Mock cv2.VideoCapture recording grab/read/release lifecycle calls."""

    def __init__(self, opened: bool = True, read_ok: bool = True) -> None:
        self._opened = opened
        self._read_ok = read_ok
        self.grab_count = 0
        self.released = False
        self.props = {}

    def isOpened(self) -> bool:
        return self._opened

    def set(self, prop: int, value: float) -> bool:
        self.props[prop] = value
        return True

    def grab(self) -> bool:
        self.grab_count += 1
        return True

    def read(self):
        if not self._read_ok:
            return False, None
        frame = np.zeros((100, 100, 3), dtype=np.uint8)
        frame[::2, ::2] = 200
        frame[1::2, 1::2] = 40
        return True, frame

    def release(self) -> None:
        self.released = True


class FakeAnalyzer:
    """Minimal fake FaceAnalysis returning one matching face."""

    def __init__(self, embedding: np.ndarray) -> None:
        self._embedding = embedding

    def get(self, _frame: np.ndarray):
        return [
            SimpleNamespace(
                embedding=self._embedding,
                bbox=np.array([10.0, 12.0, 70.0, 82.0], dtype=np.float32),
                det_score=0.92,
            )
        ]


def test_grab_latest_rtsp_frame_rejects_non_rtsp_url() -> None:
    with pytest.raises(ValueError, match="rtsp://"):
        rtsp_worker.grab_latest_rtsp_frame("http://192.168.1.50/stream")


def test_grab_latest_rtsp_frame_flushes_buffer_and_releases(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_cap = FakeVideoCapture(opened=True, read_ok=True)
    monkeypatch.setattr(rtsp_worker.cv2, "VideoCapture", lambda *_args, **_kwargs: fake_cap)

    frame = rtsp_worker.grab_latest_rtsp_frame("rtsp://192.168.1.50:554/live", flush_frames=4)

    assert frame.shape == (100, 100, 3)
    assert fake_cap.grab_count == 4
    assert fake_cap.released is True


def test_grab_latest_rtsp_frame_releases_on_open_or_read_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    closed_cap = FakeVideoCapture(opened=False, read_ok=False)
    monkeypatch.setattr(rtsp_worker.cv2, "VideoCapture", lambda *_args, **_kwargs: closed_cap)
    with pytest.raises(RuntimeError, match="Unable to open RTSP stream"):
        rtsp_worker.grab_latest_rtsp_frame("rtsp://192.168.1.50:554/live")
    assert closed_cap.released is True

    failed_read_cap = FakeVideoCapture(opened=True, read_ok=False)
    monkeypatch.setattr(rtsp_worker.cv2, "VideoCapture", lambda *_args, **_kwargs: failed_read_cap)
    with pytest.raises(RuntimeError, match="Failed to capture a valid frame"):
        rtsp_worker.grab_latest_rtsp_frame("rtsp://192.168.1.50:554/live")
    assert failed_read_cap.released is True


def test_recognize_rtsp_stream_runs_face_recognition(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_cap = FakeVideoCapture(opened=True, read_ok=True)
    monkeypatch.setattr(rtsp_worker.cv2, "VideoCapture", lambda *_args, **_kwargs: fake_cap)

    vec = np.zeros(512, dtype=np.float32)
    vec[0] = 1.0
    enrolled = [EnrolledStudent(studentId="S101", name="Riya", embedding=vec.tolist())]

    result = rtsp_worker.recognize_rtsp_stream(
        rtsp_url="rtsp://192.168.1.50:554/live",
        enrolled_students=enrolled,
        threshold=0.50,
        analyzer=FakeAnalyzer(vec),
    )

    assert result["totalFaces"] == 1
    assert result["unknownCount"] == 0
    assert len(result["matches"]) == 1
    assert result["matches"][0]["studentId"] == "S101"
    assert result["matches"][0]["bbox"] == [10, 12, 70, 82]
    assert result["frameBase64"].startswith("data:image/jpeg;base64,")
    assert fake_cap.released is True
