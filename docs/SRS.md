# Software Requirements Specification (SRS)
## Automated Multi-Face Classroom Attendance System

**Standard:** IEEE Std 830-1998  
**Version:** 1.0  
**Date:** 2026-12-08  

---

## Table of Contents
1. [Introduction](#1-introduction)
2. [Overall Description](#2-overall-description)
3. [Specific Requirements](#3-specific-requirements)
   - [3.1 External Interface Requirements](#31-external-interface-requirements)
   - [3.2 Functional Requirements](#32-functional-requirements)
   - [3.3 Non-Functional Requirements](#33-non-functional-requirements)
   - [3.4 Logical Database Requirements](#34-logical-database-requirements)
   - [3.5 Design Constraints](#35-design-constraints)
4. [Verification & Traceability Matrix](#4-verification--traceability-matrix)

---

## 1. Introduction

### 1.1 Purpose
This Software Requirements Specification (SRS) defines the functional, non-functional, interface, and architectural requirements for the **Automated Multi-Face Classroom Attendance System**. It serves as the authoritative reference for system architects, backend/frontend engineers, ML engineers, and QA testers developing and verifying the platform.

### 1.2 Scope
The **Automated Multi-Face Classroom Attendance System** automates classroom attendance tracking using real-time multi-face detection and recognition. The system eliminates manual roll calls and proxy attendance by continuously sampling classroom camera feeds during active sessions and applying a **3-frame temporal voting algorithm** to confirm student presence with high precision.

Key capabilities within scope:
- **One-Time Student Face Enrollment:** Capturing and storing a student's facial identity embedding (512-dimensional vector) once for reuse across all future class sessions.
- **Multi-Face Classroom Camera Scanning:** Capturing periodic video frames (1 frame every 2 seconds) from a classroom camera and recognizing multiple simultaneous faces per frame.
- **3-Frame Temporal Voting:** Incrementing a per-student `framesMatched` counter when cosine similarity meets or exceeds `0.50`, and marking the student `PRESENT` only when `framesMatched >= 3`.
- **Faculty Manual Overrides:** Allowing instructors to manually adjust attendance statuses (`PRESENT` / `ABSENT`) with audit tracking.
- **CSV Attendance Export:** Generating downloadable CSV attendance sheets per class session.

### 1.3 Definitions, Acronyms, and Abbreviations
| Term / Acronym | Definition |
| :--- | :--- |
| **SRS** | Software Requirements Specification (IEEE 830) |
| **Embedding** | A normalized 512-dimensional floating-point vector representing facial features extracted by InsightFace (`buffalo_l`). |
| **Cosine Similarity** | Normalized dot product between two embedding vectors in $[-1, 1]$; threshold for a valid match is $\ge 0.50$. |
| **`framesMatched`** | Per-student, per-session integer counter tracking how many sampled frames yielded a match with cosine similarity $\ge 0.50$. |
| **Temporal Voting** | Multi-frame confirmation mechanism requiring `framesMatched >= 3` before marking a student `PRESENT`. |
| **REST** | Representational State Transfer |
| **CSV** | Comma-Separated Values |
| **FPS** | Frames Per Second |

### 1.4 References
- IEEE Std 830-1998, *IEEE Recommended Practice for Software Requirements Specifications*.
- InsightFace (`buffalo_l`) Face Analysis & ArcFace Recognition Pipeline.
- Project Architecture Rules: `AGENTS.md` and `.agents/rules/architecture.md`.

### 1.5 Overview
Section 2 describes the system context, user classes, operating environment, and high-level constraints. Section 3 details all external interfaces, numbered functional requirements, non-functional quality attributes, logical data models, and technology constraints. Section 4 maps requirements to verification criteria.

---

## 2. Overall Description

### 2.1 Product Perspective
The system follows a three-tier monorepo microservices architecture:

```
┌───────────────────────────┐       HTTP / Multipart / JSON        ┌───────────────────────────┐
│   Frontend (Port 5173)    │ ───────────────────────────────────► │    Backend (Port 5000)    │
│   React.js (Vite)         │ ◄─────────────────────────────────── │    Node.js + Express      │
│   Camera Capture & UI     │                                      │    Multer, Axios,         │
└───────────────────────────┘                                      │    Mongoose               │
                                                                   └─────────────┬─────────────┘
                                                                                 │
                                                    Axios (HTTP / Multipart)     │     Mongoose
                                                   ┌─────────────────────────────┴──────────────────────┐
                                                   ▼                                                    ▼
                                     ┌───────────────────────────┐                        ┌───────────────────────────┐
                                     │   ML Service (Port 8000)  │                        │         MongoDB           │
                                     │   Python 3.10+, FastAPI   │                        │  Students, Sessions,      │
                                     │   InsightFace (buffalo_l) │                        │  AttendanceRecords        │
                                     │   ONNX Runtime, OpenCV    │                        └───────────────────────────┘
                                     └───────────────────────────┘
```

- The **Frontend** (`frontend/`, port `5173`) never communicates directly with the ML Service; all requests route through the **Backend** (`backend/`, port `5000`).
- The **ML Service** (`ml-service/`, port `8000`) is stateless with respect to attendance records and returns detected face bounding boxes, embeddings, or similarity match results to the Backend.

### 2.2 Product Functions
1. **Student Enrollment Management:** Register student metadata (ID, name, email/roll number, course/section) alongside one-time facial image capture, generating and persisting a canonical 512-D facial embedding.
2. **Class Session Lifecycle:** Start, monitor, and end timed classroom attendance sessions for a course/subject.
3. **Automated Multi-Face Scanning:** Capture 1 classroom frame every 2 seconds in the browser and send it to the backend for multi-face detection and matching.
4. **Temporal Voting Aggregation:** Maintain `framesMatched` per enrolled student in the active session and transition status to `PRESENT` strictly when `framesMatched >= 3`.
5. **Faculty Dashboard & Manual Override:** Display real-time attendance status (`ABSENT`, `PENDING`/`IN_PROGRESS` vote counts, `PRESENT`), allow manual `PRESENT`/`ABSENT` toggles, and record override provenance.
6. **CSV Attendance Export:** Export finalized or live session attendance rosters to standard RFC 4180 CSV files.

### 2.3 User Characteristics
- **Faculty / Instructor (Primary User):** Operates the web dashboard during lectures to enroll students (or review enrollments), start/stop camera scanning sessions, inspect live recognition counts, apply manual overrides for edge cases (e.g., occluded students), and download CSV reports.
- **Administrator / Teaching Assistant (Secondary User):** Manages student enrollment rosters and exports historical attendance logs.
- **Student (Subject):** Completes a one-time front-facing photo enrollment and attends classes normally while the classroom camera scans periodically.

### 2.4 Constraints
- **Technology Stack Constraints:**
  - `ml-service/` (Port `8000`): Python 3.10+, FastAPI, InsightFace (`buffalo_l`), ONNX Runtime, OpenCV, NumPy.
  - `backend/` (Port `5000`): Node.js, Express.js, Mongoose (MongoDB), Multer, Axios.
  - `frontend/` (Port `5173`): React.js (Vite) with modular components.
- **Browser Camera Access:** Live scanning requires a browser supporting `MediaDevices.getUserMedia` (HTTPS or `localhost`).
- **Sampling Cadence:** Frame sampling during an active session is fixed at 1 frame per 2 seconds (0.5 FPS) to balance responsiveness against CPU/GPU load.

### 2.5 Assumptions and Dependencies
- Classroom lighting and camera placement provide sufficient resolution (typically $\ge 720\text{p}$) for InsightFace `buffalo_l` to detect student faces.
- Each enrolled student provides a clear, unobstructed front-facing reference image during one-time enrollment.
- A running MongoDB instance is accessible to the `backend/` service via Mongoose.
- InsightFace `buffalo_l` ONNX model weights are available locally or downloaded on `ml-service/` initialization.

---

## 3. Specific Requirements

### 3.1 External Interface Requirements

#### 3.1.1 User Interfaces
- **Enrollment View:** Form for student details (`studentId`, `name`, `department`/`course`) with webcam capture or image file upload preview and validation feedback.
- **Live Session Scanner View:** Displays live webcam feed, session controls (`Start Session`, `End Session`), sampling indicator (every 2 seconds), frame scan count, and live student list showing `framesMatched` progress (e.g., `2/3`) and status (`PRESENT` / `ABSENT`).
- **Manual Override Controls:** Per-student toggle/button in the session table allowing faculty to mark `PRESENT` or `ABSENT` manually, visibly flagged as manually overridden.
- **Export Action:** One-click `Export CSV` button triggering file download for any active or completed session.

#### 3.1.2 Hardware Interfaces
- Standard USB/built-in webcam or classroom IP camera exposed to the client browser via WebRTC `getUserMedia`.
- Server CPU (x86_64/ARM64) or optional CUDA GPU for ONNX Runtime inference in `ml-service/`.

#### 3.1.3 Software Interfaces
- **Frontend ↔ Backend (`http://localhost:5000/api/*`):**
  - `POST /api/students` (`multipart/form-data`): Enroll student with reference face image.
  - `GET /api/students`: List enrolled students (excluding raw embeddings unless needed).
  - `POST /api/sessions`: Create/start an active class session.
  - `POST /api/sessions/:id/scan` (`multipart/form-data`): Upload 1 sampled JPEG/PNG frame every 2 seconds.
  - `PATCH /api/sessions/:id/attendance/:studentId` (`application/json`): Faculty manual override.
  - `POST /api/sessions/:id/end`: End active session and finalize absent statuses.
  - `GET /api/sessions/:id/export`: Stream CSV attendance report.
- **Backend ↔ ML Service (`http://localhost:8000/*` via Axios):**
  - `POST /extract-embedding` (`multipart/form-data`): Accepts a single enrollment image; verifies exactly one clear face is present and returns a normalized 512-D embedding vector.
  - `POST /recognize-faces` (`multipart/form-data` or JSON + image): Accepts a classroom frame and enrolled candidate embeddings (or student ID-embedding pairs); detects all faces, computes cosine similarities, and returns matched student IDs with similarity scores and bounding boxes.

#### 3.1.4 Communications Interfaces
- HTTP/1.1 over TCP on local ports `5173` (Frontend), `5000` (Backend), and `8000` (ML Service).
- Multipart form-data (`Multer` on Backend) for binary image frame transport; JSON for metadata, similarity scores, and session state updates.

---

### 3.2 Functional Requirements

#### 3.2.1 One-Time Student Face Enrollment
- **FR-1.1 (Student Registration Input):** The system shall allow faculty/administrators to register a student with unique `studentId`, `fullName`, optional `email`/`section`, and a single reference face photograph (via live webcam snapshot or image upload).
- **FR-1.2 (Single-Face Validation):** Upon submission, `backend/` shall forward the image to `ml-service/` (`/extract-embedding`). If zero faces or more than one face is detected in the enrollment photo, `ml-service/` shall reject the request with an explicit validation error, and the student shall not be enrolled.
- **FR-1.3 (Embedding Extraction & Storage):** `ml-service/` shall use InsightFace (`buffalo_l`) to extract an L2-normalized 512-D facial embedding and return it to `backend/`. `backend/` shall persist the student profile and embedding vector in MongoDB via Mongoose.
- **FR-1.4 (Duplicate Prevention):** The system shall reject duplicate enrollments sharing an existing `studentId` (HTTP 409 Conflict) and support explicit re-enrollment/photo update if requested.

#### 3.2.2 Multi-Face Classroom Camera Scanning
- **FR-2.1 (Session Initialization):** Faculty shall be able to start a class session for a course/title, initializing attendance tracking records (`framesMatched = 0`, `status = "ABSENT"`, `manualOverride = false`) for all enrolled students in scope.
- **FR-2.2 (Periodic Frame Sampling):** While a session is `ACTIVE`, `frontend/` shall capture exactly **1 frame every 2 seconds** (`2000 ms` timer) from the active video stream and upload it via `multipart/form-data` to `backend/`.
- **FR-2.3 (Multi-Face Detection):** On each uploaded frame, `backend/` (via `Multer` + `Axios`) shall send the frame and enrolled embeddings to `ml-service/`. `ml-service/` shall decode the image via OpenCV and run InsightFace (`buffalo_l`) to detect **all** visible faces simultaneously in the classroom frame.
- **FR-2.4 (Cosine Similarity Matching):** For each detected face embedding $\mathbf{e}_d$ and each enrolled student embedding $\mathbf{e}_s$, `ml-service/` shall compute cosine similarity:
  $$\text{sim}(\mathbf{e}_d, \mathbf{e}_s) = \frac{\mathbf{e}_d \cdot \mathbf{e}_s}{\|\mathbf{e}_d\| \, \|\mathbf{e}_s\|}$$
  Each detected face shall be matched to at most one highest-scoring enrolled student whose similarity satisfies $\text{sim} \ge 0.50$. If multiple detected faces in the same frame match the same student, that student shall be counted at most once for that frame.

#### 3.2.3 3-Frame Temporal Voting
- **FR-3.1 (Match Counter Increment):** For each enrolled student matched with cosine similarity $\ge 0.50$ in a sampled frame, `backend/` shall increment that student's session `framesMatched` counter by `1`.
- **FR-3.2 (Similarity Threshold Enforcement):** Detections with cosine similarity $< 0.50$ shall be discarded and must **not** increment `framesMatched`.
- **FR-3.3 (Presence Confirmation Rule):** `backend/` shall transition a student's attendance status from `ABSENT` to `PRESENT` **if and only if** `framesMatched >= 3` (unless already marked `PRESENT` by faculty manual override).
- **FR-3.4 (Transient False-Positive Protection):** Students with `1` or `2` matched frames (`0 < framesMatched < 3`) shall remain in `ABSENT` status (optionally displaying their pending vote count in the UI) until the 3rd confirming frame is recorded.
- **FR-3.5 (Idempotent Present State):** Once a student achieves `framesMatched >= 3` and is marked `PRESENT`, subsequent matching frames in the same session may continue logging `framesMatched` / `lastMatchedAt`, while preserving `PRESENT` status unless overridden by faculty.

#### 3.2.4 Faculty Manual Overrides
- **FR-4.1 (Manual Status Toggle):** During an active session or after a session ends, an authenticated/authorized faculty user shall be able to manually set any student's attendance status to `PRESENT` or `ABSENT`.
- **FR-4.2 (Override Provenance Tracking):** When a manual override is applied, `backend/` shall set `manualOverride = true`, record `overrideReason` (optional) and `overriddenAt` timestamp, and ensure subsequent automated frame scans in that session do **not** overwrite a manual `ABSENT` or `PRESENT` decision.
- **FR-4.3 (Real-Time UI Reflection):** The frontend dashboard shall visibly distinguish automated detections (`framesMatched >= 3`) from manually overridden entries (e.g., `MANUAL` badge).

#### 3.2.5 CSV Attendance Export
- **FR-5.1 (CSV Generation Endpoint):** `backend/` shall provide an endpoint (`GET /api/sessions/:id/export`) that generates an RFC 4180-compliant CSV file for the specified session.
- **FR-5.2 (Required CSV Columns):** Each row in the exported CSV shall represent one student in the session roster and include at minimum:
  - `Session ID`
  - `Course / Session Title`
  - `Session Date`
  - `Student ID`
  - `Student Name`
  - `Status` (`PRESENT` or `ABSENT`)
  - `Frames Matched` (`framesMatched`)
  - `Manual Override` (`true` / `false`)
  - `Marked At` (ISO 8601 timestamp or empty if absent)
- **FR-5.3 (Browser Download Headers):** The backend response shall include `Content-Type: text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="attendance-<sessionId>.csv"` so the frontend triggers an immediate file download.

---

### 3.3 Non-Functional Requirements

#### 3.3.1 Performance
- **NFR-1 (Frame Processing Latency):** End-to-end processing of a single classroom frame (`frontend` -> `backend` -> `ml-service` -> `backend` response) should complete in **< 1500 ms** for a frame containing up to 30 faces on standard workstation hardware so frames do not queue behind the 2-second sampling interval.
- **NFR-2 (Enrollment Latency):** Single-image enrollment embedding extraction shall complete in **< 2000 ms**.
- **NFR-3 (In-Flight Frame Guard):** The frontend scanner shall skip or drop a scheduled 2-second capture tick if the previous `/scan` request is still in flight, preventing request backpressure.

#### 3.3.2 Reliability & Availability
- **NFR-4 (Graceful ML Service Degradation):** If `ml-service/` (port `8000`) is unreachable or times out, `backend/` shall return a structured HTTP 502/503 JSON error without crashing the Node.js process or corrupting session state.
- **NFR-5 (Stateless ML Recovery):** Because embeddings and session counts are persisted in MongoDB, restarting `ml-service/` shall not lose enrolled students or ongoing session `framesMatched` counts.

#### 3.3.3 Security & Privacy
- **NFR-6 (Embedding-First Persistence):** Raw classroom scan frames processed by `Multer` should be handled in memory (`memoryStorage`) or immediately purged after inference rather than persisted indefinitely to disk.
- **NFR-7 (Input Validation):** `Multer` shall enforce strict MIME-type checks (`image/jpeg`, `image/png`, `image/webp`) and maximum file size limits (e.g., 5 MB per frame) to prevent resource exhaustion.
- **NFR-8 (Secret Hygiene):** Database URIs, ports, and service URLs shall be configured via `.env` files excluded from version control via `.gitignore`.

#### 3.3.4 Maintainability
- **NFR-9 (Modular Separation):**
  - `backend/src/` shall separate configuration (`config/`), schemas (`models/`), HTTP handlers (`controllers/`), route definitions (`routes/`), and upload/error handlers (`middlewares/`).
  - `frontend/` shall organize UI features into modular, reusable React components.
  - `ml-service/` shall separate application logic (`app/`) from automated unit/integration tests (`tests/`).

---

### 3.4 Logical Database Requirements

The MongoDB database (accessed via Mongoose in `backend/src/models/`) shall maintain three core collections:

1. **`Student`**
   - `studentId`: String, required, unique, indexed
   - `name`: String, required
   - `email` / `department`: String, optional
   - `embedding`: `[Number]` (512-element float array), required
   - `createdAt`, `updatedAt`: Timestamps

2. **`Session`**
   - `title` / `courseCode`: String, required
   - `status`: Enum (`"ACTIVE"`, `"ENDED"`), default `"ACTIVE"`
   - `startedAt`: Date, default `Date.now`
   - `endedAt`: Date, nullable
   - `totalFramesScanned`: Number, default `0`

3. **`AttendanceRecord`** (or embedded/referenced per `Session`)
   - `sessionId`: ObjectId ref `Session`, required, indexed
   - `studentId`: ObjectId ref `Student`, required, indexed
   - `framesMatched`: Number, default `0`, min `0`
   - `status`: Enum (`"PRESENT"`, `"ABSENT"`), default `"ABSENT"`
   - `manualOverride`: Boolean, default `false`
   - `overrideReason`: String, optional
   - `maxSimilarity`: Number, default `0`
   - `markedPresentAt`: Date, nullable
   - Unique compound index on `(sessionId, studentId)`.

---

### 3.5 Design Constraints
| Component | Directory | Port | Mandatory Stack |
| :--- | :--- | :--- | :--- |
| ML Inference Service | `ml-service/` | `8000` | Python 3.10+, FastAPI, InsightFace (`buffalo_l`), ONNX Runtime, OpenCV, NumPy |
| API & Orchestration Server | `backend/` | `5000` | Node.js, Express.js, Mongoose (MongoDB), Multer, Axios |
| Web Client | `frontend/` | `5173` | React.js (Vite) with modular components |

---

## 4. Verification & Traceability Matrix

| Requirement ID | Category | Verification Method | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-1.1 – FR-1.4** | Face Enrollment | Integration Test | Valid single-face photo stores 512-D embedding; 0 or 2+ faces rejected; duplicate `studentId` returns 409. |
| **FR-2.1 – FR-2.4** | Multi-Face Scanning | Integration / E2E Test | Frame sampled every 2000 ms; multiple faces detected in one frame; cosine similarity $\ge 0.50$ matched uniquely per student per frame. |
| **FR-3.1 – FR-3.5** | Temporal Voting | Unit & Integration Test | `framesMatched` increments only when similarity $\ge 0.50$; student remains `ABSENT` at `framesMatched = 1, 2` and becomes `PRESENT` at `framesMatched = 3`. |
| **FR-4.1 – FR-4.3** | Manual Override | Integration Test | Faculty toggle updates status to `PRESENT`/`ABSENT` with `manualOverride = true`; automated scans do not revert override. |
| **FR-5.1 – FR-5.3** | CSV Export | Integration Test | `GET /api/sessions/:id/export` returns `text/csv` with all required columns and accurate session attendance rows. |
