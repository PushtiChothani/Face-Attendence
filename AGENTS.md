# Automated Multi-Face Classroom Attendance System — Agent Guidelines

This repository is a monorepo for the **Automated Multi-Face Classroom Attendance System**. All agents and contributors must strictly adhere to the service boundaries, technology stacks, ports, and core attendance logic defined below.

## 1. Monorepo Architecture & Service Boundaries

| Service / Directory | Port | Required Tech Stack | Responsibility |
| :--- | :--- | :--- | :--- |
| `ml-service/` | `8000` | Python 3.10+, FastAPI, InsightFace (`buffalo_l`), ONNX Runtime, OpenCV, NumPy | Face detection, alignment, 512-D embedding extraction, and multi-face cosine similarity matching. |
| `backend/` | `5000` | Node.js, Express.js, Mongoose (MongoDB), Multer, Axios | REST API, session lifecycle, student enrollment persistence, image upload handling, temporal voting aggregation, manual faculty overrides, and CSV export. |
| `frontend/` | `5173` | React.js (Vite) with modular components | Classroom live camera capture, student enrollment UI, live session attendance dashboard, manual override controls, and CSV report download. |
| `docs/` | — | Markdown | IEEE 830 SRS and architecture documentation. |

### Directory Layout
- `ml-service/app/` — FastAPI application source code
- `ml-service/tests/` — ML service unit and integration tests
- `backend/src/config/` — Database and environment configuration
- `backend/src/models/` — Mongoose schemas (`Student`, `Session`, `AttendanceRecord`, etc.)
- `backend/src/controllers/` — Route business logic
- `backend/src/routes/` — Express route definitions
- `backend/src/middlewares/` — Multer upload and error/validation middlewares
- `frontend/` — Vite + React modular UI application

## 2. Core Attendance & Temporal Voting Rules (Mandatory)

1. **Frame Sampling Rate**: During an active class session, the frontend/client samples **1 frame every 2 seconds** (0.5 FPS) and dispatches it to the backend.
2. **Face Recognition & Similarity Threshold**:
   - The `ml-service` uses InsightFace (`buffalo_l`) via ONNX Runtime to detect all faces in a classroom frame and extract normalized embeddings.
   - A candidate face matches an enrolled student when **cosine similarity >= 0.50**.
3. **3-Frame Temporal Voting**:
   - Each matched student in an active session maintains a `framesMatched` counter.
   - Whenever a student is matched with cosine similarity `>= 0.50` in a sampled frame, increment `framesMatched` by `1` (at most once per sampled frame per student).
   - A student's attendance status MUST only transition to `PRESENT` when **`framesMatched >= 3`**.
   - Until `framesMatched >= 3` (and unless manually overridden by faculty), the student MUST NOT be marked `PRESENT`.
4. **Faculty Manual Override**:
   - Faculty may manually override any student's attendance status (`PRESENT` / `ABSENT`) within a session; manual overrides must be tracked distinctly from automated temporal-voting detections.

## 3. Inter-Service Communication Rules

- `frontend` (`5173`) communicates **only** with `backend` (`5000`). It must never call `ml-service` (`8000`) directly.
- `backend` (`5000`) handles file/frame uploads via `Multer` and forwards frames/images to `ml-service` (`8000`) via `Axios`.
- Do not swap out the mandated libraries (e.g., do not replace InsightFace `buffalo_l`, Mongoose, Multer, Axios, or Vite React).
