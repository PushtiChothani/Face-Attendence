"""Unit tests for ml-service/app/engine.py using synthetic/mocked embeddings."""

from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace
from typing import Any, List

import numpy as np
import pytest

# Ensure `app` package is importable whether invoked as `pytest` or `python -m pytest`.
ML_SERVICE_ROOT = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_ROOT))

from app.engine import (  # noqa: E402
    MIN_ENROLL_SHARPNESS,
    MIN_SCAN_SHARPNESS,
    extract_average_embedding,
    extract_embedding_bundle,
    preprocess_frame,
    recognize_batch,
    recognize_faces,
)
from app.schemas import EnrolledStudent  # noqa: E402


class MockFaceAnalyzer:
    """Deterministic fake FaceAnalysis returning preconfigured face detections."""

    def __init__(self, responses: List[List[SimpleNamespace]]) -> None:
        self._responses = list(responses)
        self._index = 0

    def get(self, image: np.ndarray) -> List[SimpleNamespace]:
        if self._index >= len(self._responses):
            return []
        faces = self._responses[self._index]
        self._index += 1
        return faces


def _dummy_frame(height: int = 200, width: int = 440) -> np.ndarray:
    """Create a crisp synthetic textured BGR frame (8x8 blocks) surviving 2x downscaling."""
    yy, xx = np.indices((height, width))
    pattern = ((yy // 8 + xx // 8) % 2).astype(np.uint8)
    frame = np.where(pattern[..., None] == 0, np.uint8(220), np.uint8(20))
    return np.repeat(frame, 3, axis=2)


def _basis_vec(index: int, scale: float = 1.0, dim: int = 512) -> np.ndarray:
    """Create a 512-D basis vector scaled by `scale`."""
    vec = np.zeros(dim, dtype=np.float32)
    vec[index] = scale
    return vec


def test_extract_average_embedding_l2_normalizes_each_and_final() -> None:
    """Individual embeddings with different magnitudes should be normalized before averaging, then re-normalized."""
    emb1 = _basis_vec(0, scale=10.0)
    emb2 = _basis_vec(1, scale=2.0)
    emb3 = _basis_vec(0, scale=5.0)

    analyzer = MockFaceAnalyzer(
        [
            [SimpleNamespace(embedding=emb1)],
            [SimpleNamespace(embedding=emb2)],
            [SimpleNamespace(embedding=emb3)],
        ]
    )

    result = extract_average_embedding(
        [_dummy_frame(), _dummy_frame(), _dummy_frame()],
        analyzer=analyzer,
    )

    result_arr = np.asarray(result, dtype=np.float32)
    assert result_arr.shape == (512,)
    assert np.isclose(np.linalg.norm(result_arr), 1.0, atol=1e-6)

    # After normalizing each vector first:
    # u1 = e0, u2 = e1, u3 = e0 -> mean = (2/3)*e0 + (1/3)*e1 -> L2-normalized = [2/sqrt(5), 1/sqrt(5), 0, ...]
    expected_0 = 2.0 / np.sqrt(5.0)
    expected_1 = 1.0 / np.sqrt(5.0)
    assert np.isclose(result_arr[0], expected_0, atol=1e-5)
    assert np.isclose(result_arr[1], expected_1, atol=1e-5)


def test_extract_average_embedding_rejects_zero_faces() -> None:
    """Images containing 0 faces must raise a ValueError."""
    analyzer = MockFaceAnalyzer(
        [
            [SimpleNamespace(embedding=_basis_vec(0))],
            [],
            [SimpleNamespace(embedding=_basis_vec(0))],
        ]
    )

    with pytest.raises(ValueError, match="contains 0 faces"):
        extract_average_embedding(
            [_dummy_frame(), _dummy_frame(), _dummy_frame()],
            analyzer=analyzer,
        )


def test_extract_average_embedding_selects_largest_face_when_multiple_detected() -> None:
    """When multiple faces appear in an enrollment image, select the one with largest bbox area."""
    primary_vec = _basis_vec(0)
    background_vec_1 = _basis_vec(1)
    background_vec_2 = _basis_vec(2)

    analyzer = MockFaceAnalyzer(
        [
            [
                # Small background face: 30x30 = 900
                SimpleNamespace(
                    embedding=background_vec_1,
                    bbox=np.array([10.0, 10.0, 40.0, 40.0], dtype=np.float32),
                ),
                # Largest foreground face: 120x150 = 18000
                SimpleNamespace(
                    embedding=primary_vec,
                    bbox=np.array([100.0, 80.0, 220.0, 230.0], dtype=np.float32),
                ),
                # Another small background face: 40x50 = 2000
                SimpleNamespace(
                    embedding=background_vec_2,
                    bbox=np.array([250.0, 20.0, 290.0, 70.0], dtype=np.float32),
                ),
            ],
            [SimpleNamespace(embedding=primary_vec)],
            [SimpleNamespace(embedding=primary_vec)],
        ]
    )

    result = extract_average_embedding(
        [_dummy_frame(), _dummy_frame(), _dummy_frame()],
        analyzer=analyzer,
    )
    result_arr = np.asarray(result, dtype=np.float32)

    assert np.isclose(np.linalg.norm(result_arr), 1.0, atol=1e-6)
    assert np.isclose(result_arr[0], 1.0, atol=1e-6)
    assert np.isclose(result_arr[1], 0.0, atol=1e-6)
    assert np.isclose(result_arr[2], 0.0, atol=1e-6)


def test_recognize_faces_cosine_similarity_threshold_and_bbox_types() -> None:
    """Only faces with cosine similarity >= threshold match; integer bbox coordinates are returned."""
    alice_vec = _basis_vec(0)
    bob_vec = _basis_vec(1)

    enrolled = [
        EnrolledStudent(studentId="S001", name="Alice", embedding=alice_vec.tolist()),
        EnrolledStudent(studentId="S002", name="Bob", embedding=bob_vec.tolist()),
    ]

    # Face 1: exact match for Alice (sim = 1.0 >= 0.50)
    face_alice = SimpleNamespace(
        embedding=alice_vec * 3.5,  # unnormalized detection embedding
        bbox=np.array([10.4, 20.6, 110.2, 140.8], dtype=np.float32),
    )

    # Face 2: exact boundary similarity 0.50 with Bob (cos(60 deg) = 0.50)
    face_bob_boundary = SimpleNamespace(
        embedding=0.50 * bob_vec + np.sqrt(1.0 - 0.50**2) * _basis_vec(2),
        bbox=np.array([200.1, 30.9, 290.7, 150.2], dtype=np.float32),
    )

    # Face 3: just below threshold (sim = 0.49 < 0.50) -> must be treated as unknown
    face_below_threshold = SimpleNamespace(
        embedding=0.49 * alice_vec + np.sqrt(1.0 - 0.49**2) * _basis_vec(3),
        bbox=np.array([320.0, 40.0, 400.0, 140.0], dtype=np.float32),
    )

    analyzer = MockFaceAnalyzer([[face_alice, face_bob_boundary, face_below_threshold]])

    result = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        threshold=0.50,
        analyzer=analyzer,
    )

    assert result["totalFaces"] == 3
    assert result["unknownCount"] == 1
    assert len(result["matches"]) == 2
    assert len(result["unknownBoxes"]) == 1
    assert result["unknownBoxes"][0]["bbox"] == [320, 40, 400, 140]
    assert np.isclose(result["unknownBoxes"][0]["topCandidateScore"], 0.49, atol=1e-3)
    assert np.isclose(result["topCandidateScore"], 0.49, atol=1e-3)

    first_match, second_match = result["matches"]
    assert first_match["studentId"] == "S001"
    assert first_match["name"] == "Alice"
    assert np.isclose(first_match["confidence"], 1.0, atol=1e-5)
    assert first_match["bbox"] == [10, 21, 110, 141]
    assert all(isinstance(coord, int) for coord in first_match["bbox"])

    assert second_match["studentId"] == "S002"
    assert second_match["name"] == "Bob"
    assert np.isclose(second_match["confidence"], 0.50, atol=1e-5)
    assert second_match["bbox"] == [200, 31, 291, 150]
    assert all(isinstance(coord, int) for coord in second_match["bbox"])


def test_recognize_faces_unknown_and_empty_roster_handling() -> None:
    """Faces not matching any enrolled student (or when roster is empty) count toward unknownCount."""
    orthogonal_face = SimpleNamespace(
        embedding=_basis_vec(10),
        bbox=np.array([15.0, 25.0, 85.0, 95.0], dtype=np.float32),
    )
    opposite_face = SimpleNamespace(
        embedding=-1.0 * _basis_vec(0),
        bbox=np.array([105.0, 25.0, 175.0, 95.0], dtype=np.float32),
    )

    enrolled = [
        EnrolledStudent(studentId="S001", name="Alice", embedding=_basis_vec(0).tolist()),
    ]

    # Case 1: Enrolled student present, but both detected faces are unknown
    analyzer_unknowns = MockFaceAnalyzer([[orthogonal_face, opposite_face]])
    res_unknowns = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        threshold=0.50,
        analyzer=analyzer_unknowns,
    )
    assert res_unknowns == {
        "matches": [],
        "unknownBoxes": [
            {
                "bbox": [15, 25, 85, 95],
                "topCandidateScore": 0.0,
                "topCandidateStudentId": "S001",
                "topCandidateName": "Alice",
            },
            {
                "bbox": [105, 25, 175, 95],
                "topCandidateScore": -1.0,
                "topCandidateStudentId": "S001",
                "topCandidateName": "Alice",
            },
        ],
        "topCandidateScore": 0.0,
        "totalFaces": 2,
        "unknownCount": 2,
    }

    # Case 2: Empty enrolled roster
    analyzer_empty_roster = MockFaceAnalyzer([[orthogonal_face]])
    res_empty_roster = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=[],
        threshold=0.50,
        analyzer=analyzer_empty_roster,
    )
    assert res_empty_roster == {
        "matches": [],
        "unknownBoxes": [{"bbox": [15, 25, 85, 95], "topCandidateScore": 0.0}],
        "topCandidateScore": 0.0,
        "totalFaces": 1,
        "unknownCount": 1,
    }

    # Case 3: No faces detected in frame
    analyzer_no_faces = MockFaceAnalyzer([[]])
    res_no_faces = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        threshold=0.50,
        analyzer=analyzer_no_faces,
    )
    assert res_no_faces == {
        "matches": [],
        "unknownBoxes": [],
        "topCandidateScore": None,
        "totalFaces": 0,
        "unknownCount": 0,
    }


def test_oversized_images_resized_to_480px_and_bboxes_rescaled(capsys: pytest.CaptureFixture[str]) -> None:
    """Images wider than 480px are resized to 480px width before inference, and bboxes map back to original size."""
    observed_shapes = []

    class ShapeRecordingAnalyzer:
        def __init__(self, responses):
            self._responses = list(responses)
            self._idx = 0

        def get(self, image: np.ndarray):
            observed_shapes.append(image.shape)
            faces = self._responses[self._idx]
            self._idx += 1
            return faces

    large_frame = _dummy_frame(height=540, width=960)
    vec = _basis_vec(0)

    # Enrollment: 960x540 should resize to 480x270 before analyzer.get
    enroll_analyzer = ShapeRecordingAnalyzer(
        [
            [SimpleNamespace(embedding=vec, det_score=0.90)],
            [SimpleNamespace(embedding=vec, det_score=0.90)],
            [SimpleNamespace(embedding=vec, det_score=0.90)],
        ]
    )
    emb = extract_average_embedding([large_frame, large_frame, large_frame], analyzer=enroll_analyzer)
    assert len(emb) == 512
    assert observed_shapes[:3] == [(270, 480, 3), (270, 480, 3), (270, 480, 3)]

    captured = capsys.readouterr().out
    assert "processed 3 image(s)" in captured

    # Recognition: bbox in 480x270 space [100, 50, 200, 150] scales back 2x to [200, 100, 400, 300]
    recog_analyzer = ShapeRecordingAnalyzer(
        [
            [
                SimpleNamespace(
                    embedding=vec,
                    bbox=np.array([100.0, 50.0, 200.0, 150.0], dtype=np.float32),
                    det_score=0.90,
                )
            ]
        ]
    )
    enrolled = [EnrolledStudent(studentId="S001", name="Alice", embedding=emb)]
    res = recognize_faces(frame=large_frame, enrolled_students=enrolled, analyzer=recog_analyzer)

    assert observed_shapes[3] == (270, 480, 3)
    assert res["matches"][0]["bbox"] == [200, 100, 400, 300]


def test_recognize_batch_vectorized_aggregation() -> None:
    """recognize_batch processes multiple frames in one pass and returns per-frame results and timing."""
    alice = _basis_vec(0)
    bob = _basis_vec(1)
    unknown = _basis_vec(5)

    enrolled = [
        EnrolledStudent(studentId="S001", name="Alice", embedding=alice.tolist()),
        EnrolledStudent(studentId="S002", name="Bob", embedding=bob.tolist()),
    ]

    analyzer = MockFaceAnalyzer(
        [
            # Frame 0: Alice + unknown
            [
                SimpleNamespace(embedding=alice, bbox=np.array([10.0, 10.0, 60.0, 60.0]), det_score=0.90),
                SimpleNamespace(embedding=unknown, bbox=np.array([80.0, 10.0, 130.0, 60.0]), det_score=0.90),
            ],
            # Frame 1: Alice + Bob
            [
                SimpleNamespace(embedding=alice, bbox=np.array([12.0, 12.0, 62.0, 62.0]), det_score=0.90),
                SimpleNamespace(embedding=bob, bbox=np.array([82.0, 12.0, 132.0, 62.0]), det_score=0.90),
            ],
            # Frame 2: empty frame
            [],
        ]
    )

    batch = recognize_batch(
        frames=[_dummy_frame(), _dummy_frame(), _dummy_frame()],
        enrolled_students=enrolled,
        analyzer=analyzer,
    )

    assert batch["framesProcessed"] == 3
    assert batch["totalFacesDetected"] == 4
    assert isinstance(batch["processingTimeMs"], float) and batch["processingTimeMs"] >= 0.0
    assert len(batch["frameResults"]) == 3
    assert batch["frameResults"][0]["unknownCount"] == 1
    assert len(batch["frameResults"][1]["matches"]) == 2
    assert batch["frameResults"][2]["totalFaces"] == 0
    assert len(batch["matches"]) == 2


def test_wall_false_positives_filtered_and_enrollment_det_score() -> None:
    """Detections with det_score < 0.68 or bbox < 36px are ignored during scan; enrollment rejects det_score < 0.72."""
    alice = _basis_vec(0)
    enrolled = [EnrolledStudent(studentId="S001", name="Alice", embedding=alice.tolist())]

    wall_low_score = SimpleNamespace(
        embedding=alice,
        bbox=np.array([10.0, 10.0, 80.0, 80.0], dtype=np.float32),
        det_score=0.67,
    )
    wall_tiny_width = SimpleNamespace(
        embedding=alice,
        bbox=np.array([100.0, 10.0, 135.0, 70.0], dtype=np.float32),  # width 35 < 36
        det_score=0.95,
    )
    wall_tiny_height = SimpleNamespace(
        embedding=alice,
        bbox=np.array([160.0, 10.0, 220.0, 45.0], dtype=np.float32),  # height 35 < 36
        det_score=0.95,
    )
    distant_student_face = SimpleNamespace(
        embedding=alice,
        bbox=np.array([240.0, 10.0, 276.0, 46.0], dtype=np.float32),  # 36x36 distant face
        det_score=0.68,
    )

    res = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        analyzer=MockFaceAnalyzer([[wall_low_score, wall_tiny_width, wall_tiny_height, distant_student_face]]),
    )
    assert res["totalFaces"] == 1
    assert res["unknownCount"] == 0
    assert len(res["matches"]) == 1
    assert res["matches"][0]["studentId"] == "S001"

    # Enrollment requires det_score >= 0.72
    low_enroll_analyzer = MockFaceAnalyzer(
        [
            [SimpleNamespace(embedding=alice, det_score=0.90)],
            [SimpleNamespace(embedding=alice, det_score=0.71)],
            [SimpleNamespace(embedding=alice, det_score=0.90)],
        ]
    )
    with pytest.raises(ValueError, match="low face detection confidence"):
        extract_average_embedding(
            [_dummy_frame(), _dummy_frame(), _dummy_frame()],
            analyzer=low_enroll_analyzer,
        )


def test_one_to_one_multi_face_assignment_and_default_threshold_034() -> None:
    """Two faces in one frame can never match the same studentId; default threshold is 0.34."""
    alice = _basis_vec(0)
    bob = _basis_vec(1)
    enrolled = [
        EnrolledStudent(studentId="S001", name="Alice", embedding=alice.tolist()),
        EnrolledStudent(studentId="S002", name="Bob", embedding=bob.tolist()),
    ]

    # Face A strongly matches Alice (0.95)
    face_a = SimpleNamespace(
        embedding=0.95 * alice + np.sqrt(1.0 - 0.95**2) * _basis_vec(4),
        bbox=np.array([10.0, 10.0, 70.0, 70.0], dtype=np.float32),
        det_score=0.90,
    )
    # Face B matches Alice at 0.45 and Bob at 0.40 (margin=0.05 >= 0.04) -> gets Bob since Alice is taken!
    rem = np.sqrt(max(0.0, 1.0 - 0.45**2 - 0.40**2))
    face_b = SimpleNamespace(
        embedding=0.45 * alice + 0.40 * bob + rem * _basis_vec(5),
        bbox=np.array([100.0, 10.0, 160.0, 70.0], dtype=np.float32),
        det_score=0.90,
    )
    # Face C matches Alice at 0.33 (< 0.34 default) -> must remain unknown with topCandidateScore ~0.33
    face_c = SimpleNamespace(
        embedding=0.33 * alice + np.sqrt(1.0 - 0.33**2) * _basis_vec(6),
        bbox=np.array([200.0, 10.0, 260.0, 70.0], dtype=np.float32),
        det_score=0.90,
    )

    res = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        analyzer=MockFaceAnalyzer([[face_a, face_b, face_c]]),
    )

    assert res["totalFaces"] == 3
    assert res["unknownCount"] == 1
    assert len(res["matches"]) == 2
    matched_ids = [m["studentId"] for m in res["matches"]]
    assert matched_ids == ["S001", "S002"]
    assert np.isclose(res["topCandidateScore"], 0.33, atol=1e-3)
    assert len(res["unknownBoxes"]) == 1
    assert res["unknownBoxes"][0]["bbox"] == [200, 10, 260, 70]
    assert res["unknownBoxes"][0]["topCandidateStudentId"] == "S001"


def test_multi_embedding_bundle_and_max_angle_matching() -> None:
    """extract_embedding_bundle returns average + up to 3 angle embeddings; matching takes max similarity across angles."""
    straight = _basis_vec(0)
    left = _basis_vec(1)
    right = _basis_vec(2)
    extra = _basis_vec(3)

    bundle = extract_embedding_bundle(
        [_dummy_frame(), _dummy_frame(), _dummy_frame(), _dummy_frame()],
        analyzer=MockFaceAnalyzer(
            [
                [SimpleNamespace(embedding=straight, det_score=0.95)],
                [SimpleNamespace(embedding=left, det_score=0.95)],
                [SimpleNamespace(embedding=right, det_score=0.95)],
                [SimpleNamespace(embedding=extra, det_score=0.95)],
            ]
        ),
    )

    assert len(bundle["embedding"]) == 512
    assert len(bundle["embeddings"]) == 3  # capped to 3 angle vectors
    assert np.isclose(np.linalg.norm(bundle["embedding"]), 1.0, atol=1e-6)

    # Probe aligns at 0.42 with `right` angle vector (while diluted average similarity is lower),
    # so multi-angle max similarity (0.42 >= 0.34) must match S001.
    enrolled = [
        EnrolledStudent(
            studentId="S001",
            name="Kavy",
            embedding=bundle["embedding"],
            embeddings=bundle["embeddings"],
        ),
        EnrolledStudent(
            studentId="S002",
            name="Other",
            embedding=_basis_vec(10).tolist(),
        ),
    ]
    tilted_probe = SimpleNamespace(
        embedding=0.42 * right + np.sqrt(1.0 - 0.42**2) * _basis_vec(7),
        bbox=np.array([50.0, 40.0, 110.0, 100.0], dtype=np.float32),
        det_score=0.92,
    )
    res = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        analyzer=MockFaceAnalyzer([[tilted_probe]]),
    )
    assert res["totalFaces"] == 1
    assert res["unknownCount"] == 0
    assert len(res["matches"]) == 1
    assert res["matches"][0]["studentId"] == "S001"
    assert np.isclose(res["matches"][0]["confidence"], 0.42, atol=1e-4)


def test_clahe_blur_pose_and_ambiguous_margin_guards() -> None:
    """Verify CLAHE lighting, motion-blur skipping, 50-deg head-pose filtering, and 0.04 margin guard."""
    dark_img = np.full((80, 80, 3), 25, dtype=np.uint8)
    dark_img[20:60, 20:60] = 55
    enhanced = preprocess_frame(dark_img)
    assert enhanced.shape == dark_img.shape
    assert float(enhanced.mean()) > float(dark_img.mean())

    alice = _basis_vec(0)
    bob = _basis_vec(1)
    enrolled = [
        EnrolledStudent(studentId="S001", name="Alice", embedding=alice.tolist()),
        EnrolledStudent(studentId="S002", name="Bob", embedding=bob.tolist()),
    ]

    assert MIN_SCAN_SHARPNESS == 10.0
    assert MIN_ENROLL_SHARPNESS == 15.0

    # Blurry flat frame (Laplacian variance == 0.0 < 10.0) should skip detection during scan
    flat_frame = np.full((200, 400, 3), 120, dtype=np.uint8)
    blurry_face = SimpleNamespace(
        embedding=alice,
        bbox=np.array([20.0, 20.0, 100.0, 100.0], dtype=np.float32),
        det_score=0.95,
    )
    blur_scan = recognize_faces(
        frame=flat_frame,
        enrolled_students=enrolled,
        analyzer=MockFaceAnalyzer([[blurry_face]]),
    )
    assert blur_scan["totalFaces"] == 0 and blur_scan["matches"] == []

    # Blurry enrollment frame (variance < 15.0) must raise ValueError
    with pytest.raises(ValueError, match="too blurry"):
        extract_average_embedding(
            [_dummy_frame(), flat_frame, _dummy_frame()],
            analyzer=MockFaceAnalyzer(
                [
                    [SimpleNamespace(embedding=alice, det_score=0.95)],
                    [SimpleNamespace(embedding=alice, det_score=0.95)],
                    [SimpleNamespace(embedding=alice, det_score=0.95)],
                ]
            ),
        )

    # Side-seat angled face (yaw=45 <= 50) is accepted, extreme pose (yaw=52 > 50) is filtered out,
    # and ambiguous lookalike (margin=0.03 < 0.04) stays unknown with topCandidateScore=0.70.
    angled_side_face = SimpleNamespace(
        embedding=0.42 * alice + np.sqrt(1.0 - 0.42**2) * _basis_vec(4),
        bbox=np.array([10.0, 10.0, 60.0, 60.0], dtype=np.float32),
        det_score=0.95,
        pose=np.array([10.0, 45.0, 0.0], dtype=np.float32),
    )
    extreme_pose_face = SimpleNamespace(
        embedding=alice,
        bbox=np.array([70.0, 10.0, 120.0, 60.0], dtype=np.float32),
        det_score=0.95,
        pose=np.array([5.0, 52.0, 0.0], dtype=np.float32),
    )
    ambiguous_rem = np.sqrt(max(0.0, 1.0 - 0.70**2 - 0.67**2))
    ambiguous_face = SimpleNamespace(
        embedding=0.70 * alice + 0.67 * bob + ambiguous_rem * _basis_vec(6),
        bbox=np.array([140.0, 10.0, 220.0, 90.0], dtype=np.float32),
        det_score=0.95,
        pose=np.array([2.0, -5.0, 0.0], dtype=np.float32),
    )
    res = recognize_faces(
        frame=_dummy_frame(),
        enrolled_students=enrolled,
        analyzer=MockFaceAnalyzer([[angled_side_face, extreme_pose_face, ambiguous_face]]),
    )
    assert res["totalFaces"] == 2  # extreme_pose_face filtered out; angled_side_face kept
    assert len(res["matches"]) == 1
    assert res["matches"][0]["studentId"] == "S001"
    assert res["unknownCount"] == 1  # ambiguous_face skipped due to margin 0.03 < 0.04
    assert np.isclose(res["topCandidateScore"], 0.70, atol=1e-3)
