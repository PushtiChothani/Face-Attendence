# Automated Multi-Face Classroom Attendance System

An end-to-end University ERP classroom attendance platform powered by real-time multi-face recognition (**InsightFace `buffalo_s`** + **ONNX Runtime**), **3-frame temporal voting**, **Bulk CSV Student Import**, a **Public Student Self-Enrollment Portal (`/student-enroll`)**, **RTSP IP Camera** support, **Full-Screen Kiosk Mode**, **Faculty Private Subject Workspaces**, and automated **Absentee & Low-Attendance (`<75%`) Detention Warning Emails**.

---

## Architecture

```mermaid
flowchart LR
    FE["React + Vite Frontend (Port 5173)\nFaculty Workspace & /student-enroll"] -->|"REST API + JWT Bearer"| BE["Node.js + Express Backend (Port 5000)\nERP Auth, Sessions, Temporal Voting & CSV"]
    BE -->|"Axios HTTP (JSON / Multipart)"| ML["Python FastAPI ML Service (Port 8000)\nInsightFace buffalo_s + OpenCV + NumPy"]
    BE -->|"Mongoose ODM"| DB[("MongoDB\nFaculty, Student, Session, Attendance")]
    BE -->|"Nodemailer (Gmail SMTP)"| MAIL["Student & Parent Email Alerts\nAbsences & <75% Detention Warnings"]
```

### Monorepo Services & Ports

| Service | Directory | Port | Tech Stack | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| **Frontend** | `frontend/` | `5173` | React 19, Vite, Axios, Lucide | Faculty Auth & Subject Quick-Cards, Central Student Registry + Bulk CSV import, `/student-enroll` student wizard, Webcam/RTSP live bounding-box scanner, Full-Screen Kiosk & Records. |
| **Backend** | `backend/` | `5000` | Node.js, Express 5, Mongoose, Multer, Axios, Nodemailer, JWT, bcryptjs | Faculty authentication, central student batch registry, private per-faculty session & attendance management, 3-frame temporal voting, absentee/detention emails, CSV export. |
| **ML Service** | `ml-service/` | `8000` | Python 3.10+, FastAPI, Uvicorn, InsightFace (`buffalo_s`), ONNX Runtime, OpenCV, NumPy | Stateless 512-D embedding extraction, CLAHE lighting normalization, 1-to-1 margin-verified multi-face cosine matching, batch & RTSP recognition. |
| **Docs** | `docs/` | — | Markdown | IEEE Std 830-1998 Software Requirements Specification (`docs/SRS.md`). |

---

## Key Features

1. **Faculty Auth & Private Subject/Division Workspaces**
   - Faculty Sign Up / Sign In (`University ID` or `Email` + password, 7-day JWT).
   - Personal **Faculty Profile & Teaching Assignments** modal to configure `{ department, semester, division, subjectCode, subjectName, classroom }` cards.
   - 1-click **Subject & Division Quick-Cards** (`BTCS501 • Sem 5 • Div A • CR-208`) isolate sessions, rosters, `<75%` shortage analytics, and warning emails strictly per faculty and subject.

2. **Central Student Registry & Bulk CSV Import (200+ Students)**
   - Students are enrolled **once** per `{ department, semester, studentId }` with `division` (`A`, `B`, `ALL`) so every faculty teaching that batch shares the same verified roster without re-capturing faces.
   - Downloadable sample CSV template (`studentId,name,department,semester,division,studentEmail,parentEmail`), live preview table, and non-destructive `bulkWrite` upsert preserving existing face embeddings.
   - Searchable Batch Directory with **All**, **Face Ready**, and **Pending Face Capture** filters, plus **Capture Face** and **Reset Face** controls.

3. **Public Student Self-Enrollment Portal (`/student-enroll`)**
   - Accessible directly at `http://localhost:5173/student-enroll` (no faculty login required).
   - **Step 1:** Verifies Roll Number + Registered Student Email against the imported batch.
   - **Step 2:** Mobile/laptop camera wizard (`facingMode: "user"`) with oval guide and sequential prompts (**1. Look Straight Ahead**, **2. Turn Slightly Left**, **3. Turn Slightly Right**).

4. **High-Speed Multi-Face Scanning & Kiosk Mode**
   - Live Browser Webcam (`250ms` non-overlapping polling), **2s Burst Scan (50 frames -> sharpest 6 batch)**, and **Classroom RTSP IP Camera** support.
   - Real-time canvas bounding boxes (green for recognized students with confidence %, red for unknown faces), **Full-Screen Kiosk Mode**, and floating **MARKED PRESENT** popup cards.
   - High-confidence fast lock (`>= 0.62`) + 3-frame temporal voting (`>= 0.52`).

5. **Automated Email Alerts, Records & Overrides**
   - Manual **Mark Present / Mark Absent** toggles, **+ Give Attendance** selector, per-student **Edit Attendance** modal, and session/record deletion.
   - Automatic **Absentee Alert** emails (`to: studentEmail`, `cc: parentEmail`) and **Urgent `<75%` Low Attendance & Detention Warning** emails (auto-checked on session completion + manual single/bulk dispatch in **Low Attendance (<75%)** tab).
   - Filterable **Attendance Records** history by Semester, Division, Subject Code, Classroom, and Department with RFC 4180 `.csv` download.

---

## Prerequisites

- **Python**: `3.10+`
- **Node.js**: `18+` (with `npm`)
- **MongoDB**: Local MongoDB (`mongodb://127.0.0.1:27017`) or MongoDB Atlas connection string
- **Webcam / RTSP Camera**: For enrollment and live classroom scanning

---

## Setup & Running Locally (3 Terminals)

### 1. Clone the Repository
```bash
git clone https://github.com/KavyLunagariya/Face-Scan-Attendance-System.git
cd Face-Scan-Attendance-System
```

### 2. Terminal 1 — Python ML Service (Port `8000`)
```powershell
cd ml-service
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```
*(On first startup, InsightFace downloads and loads the `buffalo_s` ONNX models into RAM.)*

### 3. Terminal 2 — Node.js Backend (Port `5000`)
```powershell
cd backend
npm install
Copy-Item .env.example .env -ErrorAction SilentlyContinue
```
Configure `backend/.env`:
```env
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/classroom_attendance
ML_SERVICE_URL=http://127.0.0.1:8000
JWT_SECRET=change-this-to-a-long-random-secret
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-16-char-app-password
```
Start the backend:
```powershell
npm start
```

### 4. Terminal 3 — React + Vite Frontend (Port `5173`)
```powershell
cd frontend
npm install
npm run dev
```
- **Faculty Portal:** `http://localhost:5173`
- **Public Student Self-Enrollment:** `http://localhost:5173/student-enroll`

---

## Verification & Utility Commands

- **ML Service Unit Tests (`pytest`):**
  ```powershell
  .\ml-service\venv\Scripts\python.exe -m pytest ml-service\tests -v
  ```
- **Frontend Production Build:**
  ```powershell
  npm --prefix frontend run build
  ```
- **Reset Database & Student Uploads (Fresh Start):**
  ```powershell
  node backend/scripts/resetDb.js
  ```

---

## Documentation
- [docs/SRS.md](docs/SRS.md) — IEEE Std 830-1998 Software Requirements Specification
- [AGENTS.md](AGENTS.md) — Monorepo service boundaries, port assignments, and temporal voting rules
