"""FastAPI entrypoint for the Classroom Attendance ML Microservice (Port 8000)."""

from __future__ import annotations

import base64
import binascii
from contextlib import asynccontextmanager
import logging
from typing import List

import cv2
import numpy as np
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from app.engine import (
    extract_embedding_bundle,
    get_face_analyzer,
    recognize_batch,
    recognize_faces,
)
from app.rtsp_worker import recognize_rtsp_stream
from app.schemas import (
    ExtractEmbeddingResponse,
    RecognizeBatchRequest,
    RecognizeBatchResponse,
    RecognizeRequest,
    RecognizeResponse,
    RecognizeRtspRequest,
)

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Pre-warm the InsightFace buffalo_s model pack at server startup."""
    try:
        get_face_analyzer()
        logger.info("InsightFace buffalo_s model loaded and ready in RAM.")
    except Exception as exc:
        logger.warning("Deferred buffalo_s initialization due to startup error: %s", exc)
    yield


app = FastAPI(
    title="Classroom Attendance ML Service",
    description="Stateless face embedding extraction and multi-face recognition via InsightFace buffalo_s.",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5000",
        "http://127.0.0.1:5000",
    ],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


def _decode_image_bytes(raw_bytes: bytes, label: str = "image") -> np.ndarray:
    """Decode raw encoded image bytes into an OpenCV BGR ndarray."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail=f"Uploaded {label} is empty.")
    try:
        buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
        image = cv2.imdecode(buffer, cv2.IMREAD_COLOR)
    except (cv2.error, ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail=f"Corrupt {label} payload.") from exc
    if image is None or image.size == 0:
        raise HTTPException(status_code=400, detail=f"Unable to decode {label} as an image.")
    return image


def _decode_base64_image(image_base64: str) -> np.ndarray:
    """Decode a base64-encoded image string (supporting optional data URI prefixes)."""
    if not isinstance(image_base64, str) or not image_base64.strip():
        raise HTTPException(status_code=400, detail="imageBase64 payload is empty.")
    payload = image_base64.strip()
    if "," in payload and payload.lower().startswith("data:"):
        payload = payload.split(",", 1)[1]
    try:
        raw_bytes = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError, TypeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid base64 image payload.") from exc
    return _decode_image_bytes(raw_bytes, label="frame")


@app.get("/health")
def health_check() -> dict[str, str]:
    """Return service liveness metadata."""
    return {
        "status": "ok",
        "service": "ml-service",
        "model": "buffalo_s",
    }


@app.post("/extract-embedding", response_model=ExtractEmbeddingResponse)
async def extract_embedding(
    files: List[UploadFile] = File(..., description="3 to 5 single-face images for enrollment."),
) -> ExtractEmbeddingResponse:
    """Extract an averaged, L2-normalized 512-D embedding from 3-5 enrollment images."""
    if len(files) < 3 or len(files) > 5:
        raise HTTPException(
            status_code=400,
            detail=f"Expected between 3 and 5 images, received {len(files)}.",
        )

    decoded_images: List[np.ndarray] = []
    for idx, upload in enumerate(files):
        raw_bytes = await upload.read()
        decoded_images.append(_decode_image_bytes(raw_bytes, label=f"file[{idx}]"))

    try:
        bundle = extract_embedding_bundle(decoded_images)
    except (ValueError, cv2.error, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    embedding = bundle["embedding"]
    return ExtractEmbeddingResponse(
        embedding=embedding,
        embeddings=bundle["embeddings"],
        dimensions=len(embedding),
        imagesProcessed=len(decoded_images),
    )


@app.post("/recognize-frame", response_model=RecognizeResponse)
def recognize_frame(request: RecognizeRequest) -> RecognizeResponse:
    """Detect and match all faces in a base64-encoded classroom frame."""
    frame = _decode_base64_image(request.imageBase64)
    try:
        result = recognize_faces(
            frame=frame,
            enrolled_students=request.enrolledStudents,
            threshold=request.threshold,
        )
    except (ValueError, cv2.error, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RecognizeResponse(**result)


@app.post("/recognize-rtsp", response_model=RecognizeResponse)
def recognize_rtsp(request: RecognizeRtspRequest) -> RecognizeResponse:
    """Connect to an RTSP stream, grab the latest frame, and detect/match all faces."""
    try:
        result = recognize_rtsp_stream(
            rtsp_url=request.rtspUrl,
            enrolled_students=request.enrolledStudents,
            threshold=request.threshold,
        )
    except (ValueError, cv2.error, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return RecognizeResponse(**result)


@app.post("/recognize-batch", response_model=RecognizeBatchResponse)
def recognize_batch_endpoint(request: RecognizeBatchRequest) -> RecognizeBatchResponse:
    """Detect and match faces across a batch of base64-encoded classroom frames."""
    decoded_frames = [_decode_base64_image(img_b64) for img_b64 in request.imagesBase64]
    try:
        result = recognize_batch(
            frames=decoded_frames,
            enrolled_students=request.enrolledStudents,
            threshold=request.threshold,
        )
    except (ValueError, cv2.error, TypeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return RecognizeBatchResponse(**result)
