# 🤖 AI-Powered Credit Risk Command Center & Decision Engine

An internal-grade **AI Credit Risk Management & Automated Underwriting Engine** built for digital lenders (e.g. KreditBee, Navi, LendingKart, Paytm Credit). 

The platform combines a **LightGBM Machine Learning model (Validation AUC: 0.8916)**, **SHAP (SHapley Additive exPlanations)**, and **LLM-grounded Underwriting Memos (Google Gemini API)** into an operational risk workstation.

---

## 🌟 Key Architectural Features

```
+------------------------------------+        +-----------------------------------+        +----------------------------------+
|      Vanilla JS / HTML5 UI         |  --->  |    Node.js Gateway (Port 4321)    |  --->  |  FastAPI Python AI (Port 8000)   |
| (What-if Sim, Underwriter Profile) |        | (SQLite DB, Proxy, Offline HA)    |        | (LightGBM, SHAP, Gemini LLM)     |
+------------------------------------+        +-----------------------------------+        +----------------------------------+
```

### 1. Real Machine Learning Credit Scoring Model
* **Algorithm:** LightGBM Classifier trained on **307,511 customer records** from the Home Credit Default Risk dataset.
* **Validation AUC:** `0.8916`
* **Validation Accuracy:** `93.39%` (at 15% risk threshold).
* **Inputs:** Annual Income, Loan Amount, CIBIL Bureau Score, Credit Utilization %, Late Payments, Existing Loans count, and Employment Type.

### 2. SHAP Explainability Engine
* Uses tree-based SHAP (`shap.TreeExplainer`) to compute exact feature attributions for every loan applicant.
* Returns human-readable positive factors (reducing default risk) and negative risk factors (increasing default risk) directly to the underwriter UI.

### 3. LLM-Grounded Underwriting Memos
* Generates formal Credit Audit Memos grounded directly in the model's SHAP values and financial ratios.
* Powered by **Google Gemini API** (with deterministic rule-grounded fallback for offline execution).

### 4. Enterprise Case Management & Workflows
* **SQLite Ingestion Engine:** Automatically ingests and indexes all 307,511 records on startup.
* **Resilient Gateway & High Availability:** Automatically detects if the Python backend is active and falls back gracefully to local rule heuristics if offline.
* **Role-Based Workflows:** Underwriting queues, SLA tracking, promise-to-pay collections, and tamper-evident audit logs.

---

## 📂 Project Structure

```text
├── backend/
│   ├── main.py              # FastAPI server (Endpoints: /predict, /explain, /memo)
│   ├── train.py             # LightGBM training script (307,511 rows)
│   ├── test_api.py          # Backend integration test suite
│   ├── requirements.txt     # Python dependencies (FastAPI, LightGBM, SHAP, etc.)
│   └── models/
│       └── credit_model.pkl # Trained model binary (AUC 0.8916)
│
└── credit-risk-command-center/
    ├── tools/
    │   ├── server.mjs       # Node.js gateway server & SQLite DB manager
    │   └── build-data.mjs   # Data processing script
    ├── js/
    │   └── modules/
    │       ├── ai-underwriter.js  # Async gateway proxy client
    │       ├── profile.js         # Customer 360 & AI memo trigger
    │       ├── decision.js        # What-if Simulator logic
    │       ├── casework.js        # Underwriting disposition modal
    │       └── downloads.js       # PDF & CSV export engine
    ├── pages/               # Application UI screens
    └── package.json         # Node dependencies (better-sqlite3, etc.)
```

---

## 🚀 Quick Start (Local Setup)

### 1. Start the Python AI Backend
```powershell
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt

# (Optional) Set your Gemini API key for LLM memos
$env:GEMINI_API_KEY="your-gemini-api-key"

# Launch FastAPI server on port 8000
uvicorn main:app --host 127.0.0.1 --port 8000
```

### 2. Start the Node.js Gateway & Frontend
In a second terminal window:
```powershell
cd credit-risk-command-center
npm install
node tools/server.mjs
```

Open your browser to **`http://localhost:4321`**.

---

## 📊 Model Evaluation Summary

| Metric | Score |
| :--- | :--- |
| **Dataset Size** | 307,511 applicant rows |
| **Validation AUC** | **0.8916** |
| **Validation Accuracy** | **93.39%** |
| **Features Used** | Income, Loan Amount, CIBIL, Credit Util, Late Payments, Existing Loans, Employment |
| **Explainability** | SHAP TreeExplainer (Feature Attribution) |
