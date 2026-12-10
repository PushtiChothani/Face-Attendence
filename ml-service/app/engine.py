"""Core face embedding extraction and multi-face recognition engine."""

from __future__ import annotations

import logging
from threading import Lock
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import cv2
import numpy as np
from insightface.app import FaceAnalysis

from app.schemas import EnrolledStudent

MAX_INFERENCE_WIDTH = 480
DEFAULT_SIMILARITY_THRESHOLD = 0.34
MIN_SCAN_DET_SCORE = 0.68
MIN_ENROLL_DET_SCORE = 0.72
MIN_FACE_SIZE_PX = 36
MAX_HEAD_POSE_DEG = 50.0
MIN_SCAN_SHARPNESS = 10.0
MIN_ENROLL_SHARPNESS = 15.0
MIN_MATCH_MARGIN = 0.04
MAX_ENROLLED_ANGLE_EMBEDDINGS = 3

logger = logging.getLogger("uvicorn.error")
_analyzer_lock = Lock()
_face_analyzer: Optional[FaceAnalysis] = None


def get_face_analyzer() -> FaceAnalysis:
    """Lazily initialize and return the singleton InsightFace buffalo_s analyzer."""
    global _face_analyzer
    if _face_analyzer is None:
        with _analyzer_lock:
            if _face_analyzer is None:
                analyzer = FaceAnalysis(
                    name="buffalo_s",
                    allowed_modules=["detection", "recognition"],
                    providers=["CPUExecutionProvider"],
                )
                analyzer.prepare(ctx_id=0, det_size=(320, 320))
                _face_analyzer = analyzer
    return _face_analyzer


def preprocess_frame(img: np.ndarray) -> np.ndarray:
    """Normalize frame lighting via CLAHE on the LAB L-channel for backlit scenes."""
    if img is None or not isinstance(img, np.ndarray) or img.size == 0:
        raise ValueError("Input image is empty or invalid.")

    if img.ndim == 2:
        bgr = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    elif img.ndim == 3 and img.shape[2] == 4:
        bgr = cv2.cvtColor(img, cv2.COLOR_BGRA2BGR)
    elif img.ndim == 3 and img.shape[2] == 3:
        bgr = img
    else:
        raise ValueError("Unsupported image channel format.")

    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    enhanced_l = clahe.apply(l_channel)
    merged_lab = cv2.merge((enhanced_l, a_channel, b_channel))
    return cv2.cvtColor(merged_lab, cv2.COLOR_LAB2BGR)


def _compute_laplacian_variance(image: np.ndarray, face: Optional[Any] = None) -> float:
    """Compute Laplacian sharpness variance over a face crop (or full image if no bbox)."""
    height, width = image.shape[:2]
    if face is not None and hasattr(face, "bbox") and len(face.bbox) >= 4:
        x1, y1, x2, y2 = [int(round(float(v))) for v in face.bbox[:4]]
        x1 = max(0, min(width - 1, x1))
        y1 = max(0, min(height - 1, y1))
        x2 = max(x1 + 1, min(width, x2))
        y2 = max(y1 + 1, min(height, y2))
        region = image[y1:y2, x1:x2]
    else:
        region = image

    if region is None or region.size == 0:
        return 0.0

    gray = cv2.cvtColor(region, cv2.COLOR_BGR2GRAY) if region.ndim == 3 else region
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def _resize_max_width(
    image: np.ndarray,
    max_width: int = MAX_INFERENCE_WIDTH,
) -> Tuple[np.ndarray, float]:
    """Resize image down to `max_width` preserving aspect ratio when width exceeds limit."""
    orig_height, orig_width = image.shape[:2]
    if orig_width <= max_width:
        return image, 1.0

    scale = max_width / float(orig_width)
    new_height = max(1, int(round(orig_height * scale)))
    resized = cv2.resize(image, (max_width, new_height), interpolation=cv2.INTER_AREA)
    return resized, scale


def _l2_normalize(vector: np.ndarray) -> np.ndarray:
    """Return the L2-normalized float32 vector."""
    arr = np.asarray(vector, dtype=np.float32).reshape(-1)
    norm = float(np.linalg.norm(arr))
    if norm == 0.0 or not np.isfinite(norm):
        raise ValueError("Cannot normalize a zero-norm or non-finite embedding vector.")
    return arr / norm


def _extract_student_fields(
    student: Union[EnrolledStudent, Dict[str, Any]],
) -> Tuple[str, str, List[np.ndarray]]:
    """Normalize student input into (studentId, name, list_of_L2_normalized_embeddings)."""
    if isinstance(student, EnrolledStudent):
        student_id = student.studentId
        name = student.name
        primary_embedding = student.embedding
        angle_embeddings = student.embeddings
    else:
        student_id = str(student["studentId"])
        name = str(student["name"])
        primary_embedding = student["embedding"]
        angle_embeddings = student.get("embeddings")

    raw_vectors: List[Any] = []
    if isinstance(angle_embeddings, (list, tuple)) and len(angle_embeddings) > 0:
        raw_vectors.extend(angle_embeddings[:MAX_ENROLLED_ANGLE_EMBEDDINGS])
    else:
        raw_vectors.append(primary_embedding)

    normalized_vectors = [
        _l2_normalize(np.asarray(vec, dtype=np.float32))
        for vec in raw_vectors
    ]
    return student_id, name, normalized_vectors


def _bbox_area(face: Any) -> float:
    """Compute bounding-box area (x2 - x1) * (y2 - y1) for a detected face."""
    x1, y1, x2, y2 = face.bbox[:4]
    return max(0.0, float(x2 - x1)) * max(0.0, float(y2 - y1))


def extract_embedding_bundle(
    images: Sequence[np.ndarray],
    analyzer: Optional[Any] = None,
) -> Dict[str, Any]:
    """Extract normalized averaged embedding plus up to 3 individual angle embeddings."""
    if not images:
        raise ValueError("At least one image is required to extract an embedding.")

    start_time = time.perf_counter()
    active_analyzer = analyzer if analyzer is not None else get_face_analyzer()
    normalized_embeddings: List[np.ndarray] = []

    try:
        for idx, image in enumerate(images):
            if image is None or not isinstance(image, np.ndarray) or image.size == 0:
                raise ValueError(f"Image at index {idx} is empty or invalid.")

            resized_image, _ = _resize_max_width(image)
            enhanced_image = preprocess_frame(resized_image)
            faces = active_analyzer.get(enhanced_image)
            if len(faces) == 0:
                raise ValueError(
                    f"Image at index {idx} contains 0 faces; at least 1 face is required."
                )

            selected_face = faces[0] if len(faces) == 1 else max(faces, key=_bbox_area)
            det_score = float(getattr(selected_face, "det_score", 1.0))
            if det_score < MIN_ENROLL_DET_SCORE:
                raise ValueError(
                    f"Image at index {idx} has low face detection confidence "
                    f"({det_score:.2f} < {MIN_ENROLL_DET_SCORE:.2f}); please capture a clearer photo."
                )

            sharpness = _compute_laplacian_variance(resized_image, selected_face)
            if sharpness < MIN_ENROLL_SHARPNESS:
                raise ValueError(
                    f"Image at index {idx} is too blurry "
                    f"(sharpness {sharpness:.1f} < {MIN_ENROLL_SHARPNESS:.1f}); hold steady and recapture."
                )

            emb = _l2_normalize(selected_face.embedding)
            normalized_embeddings.append(emb)

        averaged = np.mean(np.stack(normalized_embeddings, axis=0), axis=0)
        final_embedding = _l2_normalize(averaged)
        return {
            "embedding": [float(x) for x in final_embedding],
            "embeddings": [
                [float(x) for x in emb]
                for emb in normalized_embeddings[:MAX_ENROLLED_ANGLE_EMBEDDINGS]
            ],
        }
    finally:
        elapsed = time.perf_counter() - start_time
        msg = (
            f"extract_average_embedding processed {len(images)} image(s) "
            f"in {elapsed:.3f}s"
        )
        logger.info(msg)
        print(f"[ml-service] {msg}", flush=True)


def extract_average_embedding(
    images: Sequence[np.ndarray],
    analyzer: Optional[Any] = None,
) -> List[float]:
    """Extract L2-normalized embeddings from each image (selecting largest face if multiple), average, and L2-normalize."""
    return extract_embedding_bundle(images=images, analyzer=analyzer)["embedding"]


def _prepare_enrolled_roster(
    enrolled_students: Sequence[Union[EnrolledStudent, Dict[str, Any]]],
) -> Optional[Tuple[List[str], List[str], np.ndarray, List[Tuple[int, int]]]]:
    """Pre-normalize and stack all per-student angle embeddings into an (M, D) float32 matrix."""
    if not enrolled_students:
        return None

    student_ids: List[str] = []
    student_names: List[str] = []
    vectors: List[np.ndarray] = []
    student_slices: List[Tuple[int, int]] = []

    for student in enrolled_students:
        sid, name, student_vectors = _extract_student_fields(student)
        start_col = len(vectors)
        vectors.extend(student_vectors)
        end_col = len(vectors)
        student_ids.append(sid)
        student_names.append(name)
        student_slices.append((start_col, end_col))

    enrolled_matrix = np.stack(vectors, axis=0).astype(np.float32)
    return student_ids, student_names, enrolled_matrix, student_slices


def _is_valid_scan_face(face: Any, frame: np.ndarray) -> bool:
    """Filter out wall false positives, tiny faces, extreme head angles, and motion blur."""
    det_score = float(getattr(face, "det_score", 1.0))
    if det_score < MIN_SCAN_DET_SCORE:
        return False

    x1, y1, x2, y2 = face.bbox[:4]
    width = float(x2 - x1)
    height = float(y2 - y1)
    if width < MIN_FACE_SIZE_PX or height < MIN_FACE_SIZE_PX:
        return False

    pose = getattr(face, "pose", None)
    if pose is not None and len(pose) >= 2:
        pitch = abs(float(pose[0]))
        yaw = abs(float(pose[1]))
        if pitch > MAX_HEAD_POSE_DEG or yaw > MAX_HEAD_POSE_DEG:
            return False

    sharpness = _compute_laplacian_variance(frame, face)
    if sharpness < MIN_SCAN_SHARPNESS:
        return False

    return True


def _recognize_with_prepared_roster(
    frame: np.ndarray,
    prepared_roster: Optional[Tuple[List[str], List[str], np.ndarray, List[Tuple[int, int]]]],
    threshold: float,
    active_analyzer: Any,
) -> Dict[str, Any]:
    """Detect valid faces in one frame and perform margin-verified greedy 1-to-1 matching."""
    if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
        raise ValueError("Input frame is empty or invalid.")

    resized_frame, scale = _resize_max_width(frame)
    enhanced_frame = preprocess_frame(resized_frame)
    raw_faces = active_analyzer.get(enhanced_frame)
    valid_faces = [face for face in raw_faces if _is_valid_scan_face(face, resized_frame)]
    total_faces = len(valid_faces)

    if total_faces == 0:
        return {
            "matches": [],
            "unknownBoxes": [],
            "topCandidateScore": None,
            "totalFaces": 0,
            "unknownCount": 0,
        }

    if prepared_roster is None:
        unknown_boxes = [
            {
                "bbox": [int(round(float(coord) / scale)) for coord in face.bbox[:4]],
                "topCandidateScore": 0.0,
            }
            for face in valid_faces
        ]
        return {
            "matches": [],
            "unknownBoxes": unknown_boxes,
            "topCandidateScore": 0.0,
            "totalFaces": total_faces,
            "unknownCount": total_faces,
        }

    student_ids, student_names, enrolled_matrix, student_slices = prepared_roster
    detected_embeddings = np.stack(
        [_l2_normalize(face.embedding) for face in valid_faces],
        axis=0,
    ).astype(np.float32)

    raw_scores = np.dot(detected_embeddings, enrolled_matrix.T)
    num_faces = len(valid_faces)
    num_students = len(student_ids)
    scores = np.empty((num_faces, num_students), dtype=np.float32)
    for student_idx, (start_col, end_col) in enumerate(student_slices):
        scores[:, student_idx] = np.max(raw_scores[:, start_col:end_col], axis=1)

    candidates: List[Tuple[float, int, int]] = []
    for face_idx in range(num_faces):
        if num_students >= 2:
            sorted_row = np.sort(scores[face_idx])[::-1]
            margin = float(sorted_row[0] - sorted_row[1])
            if margin < MIN_MATCH_MARGIN:
                continue

        for student_idx in range(num_students):
            score = float(scores[face_idx, student_idx])
            if score >= threshold:
                candidates.append((score, face_idx, student_idx))

    # Greedy 1-to-1 assignment by highest cosine similarity so no studentId matches twice in one frame.
    candidates.sort(key=lambda item: item[0], reverse=True)
    assigned_faces: Dict[int, Tuple[str, float]] = {}
    assigned_students: set[int] = set()
    matches: List[Dict[str, Any]] = []

    for score, face_idx, student_idx in candidates:
        if face_idx in assigned_faces or student_idx in assigned_students:
            continue
        assigned_faces[face_idx] = (student_ids[student_idx], score)
        assigned_students.add(student_idx)
        face = valid_faces[face_idx]
        bbox = [int(round(float(coord) / scale)) for coord in face.bbox[:4]]
        matches.append(
            {
                "studentId": student_ids[student_idx],
                "name": student_names[student_idx],
                "confidence": score,
                "bbox": bbox,
            }
        )

    unknown_boxes: List[Dict[str, Any]] = []
    best_unknown_score: Optional[float] = None

    for face_idx, face in enumerate(valid_faces):
        det_score = float(getattr(face, "det_score", 1.0))
        top_student_idx = int(np.argmax(scores[face_idx]))
        top_score = float(scores[face_idx, top_student_idx])
        top_student_id = student_ids[top_student_idx]
        if face_idx in assigned_faces:
            matched_id, matched_score = assigned_faces[face_idx]
            print(
                f"[ml-service] face[{face_idx}] det={det_score:.3f} "
                f"top={top_student_id} ({top_score:.4f}) -> MATCHED {matched_id} ({matched_score:.4f})",
                flush=True,
            )
        else:
            rounded_top_score = round(top_score, 4)
            bbox = [int(round(float(coord) / scale)) for coord in face.bbox[:4]]
            unknown_boxes.append(
                {
                    "bbox": bbox,
                    "topCandidateScore": rounded_top_score,
                    "topCandidateStudentId": top_student_id,
                    "topCandidateName": student_names[top_student_idx],
                }
            )
            if best_unknown_score is None or rounded_top_score > best_unknown_score:
                best_unknown_score = rounded_top_score
            print(
                f"[ml-service] face[{face_idx}] det={det_score:.3f} "
                f"top={top_student_id} ({top_score:.4f}) -> UNKNOWN (threshold={threshold:.2f})",
                flush=True,
            )

    unknown_count = total_faces - len(matches)
    return {
        "matches": matches,
        "unknownBoxes": unknown_boxes,
        "topCandidateScore": best_unknown_score,
        "totalFaces": total_faces,
        "unknownCount": unknown_count,
    }


def recognize_faces(
    frame: np.ndarray,
    enrolled_students: Sequence[Union[EnrolledStudent, Dict[str, Any]]],
    threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
    analyzer: Optional[Any] = None,
) -> Dict[str, Any]:
    """Detect all faces in frame, match against enrolled students via 1-to-1 vectorized cosine similarity."""
    if frame is None or not isinstance(frame, np.ndarray) or frame.size == 0:
        raise ValueError("Input frame is empty or invalid.")

    active_analyzer = analyzer if analyzer is not None else get_face_analyzer()
    prepared_roster = _prepare_enrolled_roster(enrolled_students)
    return _recognize_with_prepared_roster(
        frame=frame,
        prepared_roster=prepared_roster,
        threshold=threshold,
        active_analyzer=active_analyzer,
    )


def recognize_batch(
    frames: Sequence[np.ndarray],
    enrolled_students: Sequence[Union[EnrolledStudent, Dict[str, Any]]],
    threshold: float = DEFAULT_SIMILARITY_THRESHOLD,
    analyzer: Optional[Any] = None,
) -> Dict[str, Any]:
    """Process a batch of decoded frames against enrolled students in one vectorized pass."""
    if not frames:
        raise ValueError("At least one frame is required for batch recognition.")

    start_time = time.perf_counter()
    active_analyzer = analyzer if analyzer is not None else get_face_analyzer()
    prepared_roster = _prepare_enrolled_roster(enrolled_students)

    frame_results: List[Dict[str, Any]] = []
    total_faces_detected = 0
    representative_scan: Optional[Dict[str, Any]] = None

    for idx, frame in enumerate(frames):
        scan = _recognize_with_prepared_roster(
            frame=frame,
            prepared_roster=prepared_roster,
            threshold=threshold,
            active_analyzer=active_analyzer,
        )
        total_faces_detected += scan["totalFaces"]
        frame_results.append({"frameIndex": idx, **scan})

        if representative_scan is None or (
            len(scan["matches"]),
            scan["totalFaces"],
        ) >= (
            len(representative_scan["matches"]),
            representative_scan["totalFaces"],
        ):
            representative_scan = scan

    processing_time_ms = round((time.perf_counter() - start_time) * 1000.0, 2)
    logger.info(
        "recognize_batch processed %d frame(s), totalFacesDetected=%d in %.2fms",
        len(frames),
        total_faces_detected,
        processing_time_ms,
    )

    rep = representative_scan or {
        "matches": [],
        "unknownBoxes": [],
        "topCandidateScore": None,
        "totalFaces": 0,
        "unknownCount": 0,
    }
    return {
        "frameResults": frame_results,
        "matches": rep["matches"],
        "unknownBoxes": rep["unknownBoxes"],
        "topCandidateScore": rep["topCandidateScore"],
        "totalFaces": rep["totalFaces"],
        "unknownCount": rep["unknownCount"],
        "totalFacesDetected": total_faces_detected,
        "framesProcessed": len(frames),
        "processingTimeMs": processing_time_ms,
    }
