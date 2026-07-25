import requests
import json

BASE_URL = "http://127.0.0.1:8000"

def test_health():
    print("Testing GET /health...")
    try:
        r = requests.get(f"{BASE_URL}/health")
        print(f"Status: {r.status_code}, Response: {r.json()}")
        assert r.status_code == 200
        assert r.json()["status"] == "healthy"
        print("[PASS] Health check passed!")
    except Exception as e:
        print(f"[FAIL] Health check failed: {e}")

def test_predict():
    print("\nTesting POST /predict...")
    payload = {
        "income": 600000,
        "loanAmount": 900000,
        "cibil": 710,
        "creditUtil": 0.35,
        "latePayments": 0,
        "existingLoans": 1,
        "employmentType": "Private — Salaried"
    }
    try:
        r = requests.post(f"{BASE_URL}/predict", json=payload)
        print(f"Status: {r.status_code}")
        res = r.json()
        print(json.dumps(res, indent=2))
        assert r.status_code == 200
        assert "defaultProb" in res
        assert "riskBand" in res
        assert "decision" in res
        print("[PASS] Prediction check passed!")
    except Exception as e:
        print(f"[FAIL] Prediction check failed: {e}")

def test_explain():
    print("\nTesting POST /explain...")
    payload = {
        "income": 600000,
        "loanAmount": 900000,
        "cibil": 710,
        "creditUtil": 0.35,
        "latePayments": 0,
        "existingLoans": 1,
        "employmentType": "Private — Salaried"
    }
    try:
        r = requests.post(f"{BASE_URL}/explain", json=payload)
        print(f"Status: {r.status_code}")
        res = r.json()
        print(f"Positives: {[x.replace('₹', 'INR') for x in res['positives']]}")
        print(f"Negatives: {[x.replace('₹', 'INR') for x in res['negatives']]}")
        assert r.status_code == 200
        assert "positives" in res
        assert "negatives" in res
        assert "factors" in res
        print("[PASS] SHAP explanations check passed!")
    except Exception as e:
        print(f"[FAIL] SHAP explanations check failed: {e}")

def test_memo():
    print("\nTesting POST /memo...")
    payload = {
        "income": 600000,
        "loanAmount": 900000,
        "cibil": 710,
        "creditUtil": 0.35,
        "latePayments": 0,
        "existingLoans": 1,
        "employmentType": "Private — Salaried"
    }
    try:
        r = requests.post(f"{BASE_URL}/memo", json=payload)
        print(f"Status: {r.status_code}")
        res = r.json()
        print(f"Memo text:\n{res['memo'][:300]}...")
        assert r.status_code == 200
        assert "memo" in res
        print("[PASS] AI Memo draft check passed!")
    except Exception as e:
        print(f"[FAIL] AI Memo draft check failed: {e}")

if __name__ == "__main__":
    print("Starting API test suite...")
    test_health()
    test_predict()
    test_explain()
    test_memo()
