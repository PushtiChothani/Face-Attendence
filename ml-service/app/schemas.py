"""Pydantic schemas for the ML face recognition microservice."""

from typing import List, Optional
from pydantic import BaseModel, Field


class EnrolledStudent(BaseModel):
    """Represents an enrolled student and their 512-D L2-normalized embedding."""

    studentId: str = Field(..., min_length=1, description="Unique student identifier.")
    name: str = Field(..., min_length=1, description="Full name of the enrolled student.")
    embedding: List[float] = Field(
        ...,
        min_length=1,
        description="Normalized 512-D facial embedding vector.",
    )
    embeddings: Optional[List[List[float]]] = Field(
        default=None,
        description="Optional list of per-angle 512-D embeddings for max-similarity matching.",
    )


class RecognizeRequest(BaseModel):
    """Payload for multi-face classroom frame recognition."""

    imageBase64: str = Field(
        ...,
        min_length=1,
        description="Base64-encoded classroom frame image (with or without data URI prefix).",
    )
    enrolledStudents: List[EnrolledStudent] = Field(
        default_factory=list,
        description="List of enrolled students to match detected faces against.",
    )
    threshold: float = Field(
        default=0.34,
        ge=0.0,
        le=1.0,
        description="Minimum cosine similarity required to count as a match.",
    )


class RecognizeRtspRequest(BaseModel):
    """Payload for live RTSP camera frame recognition."""

    rtspUrl: str = Field(
        ...,
        min_length=1,
        description="RTSP stream URL (e.g. rtsp://user:pass@192.168.1.50:554/stream1).",
    )
    enrolledStudents: List[EnrolledStudent] = Field(
        default_factory=list,
        description="List of enrolled students to match detected faces against.",
    )
    threshold: float = Field(
        default=0.34,
        ge=0.0,
        le=1.0,
        description="Minimum cosine similarity required to count as a match.",
    )


class RecognizeBatchRequest(BaseModel):
    """Payload for batch recognition across multiple sampled classroom frames."""

    imagesBase64: List[str] = Field(
        ...,
        min_length=1,
        description="List of base64-encoded classroom frame images.",
    )
    enrolledStudents: List[EnrolledStudent] = Field(
        default_factory=list,
        description="List of enrolled students to match detected faces against.",
    )
    threshold: float = Field(
        default=0.34,
        ge=0.0,
        le=1.0,
        description="Minimum cosine similarity required to count as a match.",
    )


class MatchedFace(BaseModel):
    """Represents a single recognized face in a classroom frame."""

    studentId: str
    name: str
    confidence: float
    bbox: List[int] = Field(..., min_length=4, max_length=4)


class UnknownFaceBox(BaseModel):
    """Represents an unrecognized face bounding box with its top candidate similarity score."""

    bbox: List[int] = Field(..., min_length=4, max_length=4)
    topCandidateScore: Optional[float] = None
    topCandidateStudentId: Optional[str] = None
    topCandidateName: Optional[str] = None


class RecognizeResponse(BaseModel):
    """Response returned by /recognize-frame and /recognize-rtsp."""

    matches: List[MatchedFace]
    unknownBoxes: List[UnknownFaceBox] = Field(default_factory=list)
    topCandidateScore: Optional[float] = None
    totalFaces: int
    unknownCount: int
    frameBase64: Optional[str] = None


class FrameScanResult(BaseModel):
    """Per-frame scan summary inside a batch recognition response."""

    frameIndex: int
    matches: List[MatchedFace]
    unknownBoxes: List[UnknownFaceBox] = Field(default_factory=list)
    topCandidateScore: Optional[float] = None
    totalFaces: int
    unknownCount: int


class RecognizeBatchResponse(BaseModel):
    """Response returned by /recognize-batch."""

    frameResults: List[FrameScanResult]
    matches: List[MatchedFace]
    unknownBoxes: List[UnknownFaceBox] = Field(default_factory=list)
    topCandidateScore: Optional[float] = None
    totalFaces: int
    unknownCount: int
    totalFacesDetected: int
    framesProcessed: int
    processingTimeMs: float


class ExtractEmbeddingResponse(BaseModel):
    """Response returned by /extract-embedding."""

    embedding: List[float]
    embeddings: List[List[float]] = Field(default_factory=list)
    dimensions: int
    imagesProcessed: int
