import os
import pickle
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import shap

# Initialize FastAPI
app = FastAPI(title="Credit Risk Decision Engine API", version="1.0")

# Enable CORS for local testing
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Load model payload
MODEL_PATH = "c:/Users/manka/OneDrive/Desktop/Fintech Project AI/backend/models/credit_model.pkl"

if not os.path.exists(MODEL_PATH):
    raise FileNotFoundError(f"Model not found at {MODEL_PATH}. Run train.py first.")

with open(MODEL_PATH, 'rb') as f:
    model_payload = pickle.load(f)

model = model_payload['model']
features = model_payload['features']
emp_mapping = model_payload['emp_mapping']
# Inverse mapping for display
emp_reverse_mapping = {v: k for k, v in emp_mapping.items()}

# Set up SHAP Explainer
# For LightGBM models, shap.TreeExplainer is extremely fast and precise.
explainer = shap.TreeExplainer(model)

class ApplicantData(BaseModel):
    income: float
    loanAmount: float
    cibil: float
    creditUtil: float
    latePayments: float
    existingLoans: float
    employmentType: str

def get_risk_band(pd_val):
    if pd_val < 0.08:
        return 'P1', 'Very Low', 0.12
    elif pd_val < 0.18:
        return 'P2', 'Low', 0.15
    elif pd_val < 0.32:
        return 'P3', 'Medium', 0.18
    elif pd_val < 0.50:
        return 'P4', 'High', 0.22
    else:
        return 'P5', 'Very High', 0.28

def calculate_policy_verdict(pd_val, dti, cibil):
    if pd_val >= 0.45 or dti > 0.60:
        return 'Reject', 'Decline recommended — modelled default probability and/or leverage exceed policy limits.'
    elif pd_val >= 0.22 or dti > 0.45 or cibil < 600:
        return 'Review', 'Approve with conditions — proceed subject to manual verification of documents and structured review.'
    else:
        return 'Approve', 'Approve — applicant clears automated policy. Eligible for straight-through processing.'

@app.get("/health")
def health():
    return {"status": "healthy", "model_loaded": True}

@app.post("/predict")
def predict(data: ApplicantData):
    try:
        # Preprocess input features
        emp_code = emp_mapping.get(data.employmentType, 0)
        
        # Calculate derived metrics
        lti = data.loanAmount / data.income if data.income > 0 else 50.0
        annuity_est = data.loanAmount * 0.18  # proxy annual outflow
        dti = annuity_est / data.income if data.income > 0 else 1.0
        expected_loss_multiplier = 0.45  # Loss Given Default (LGD)
        
        # Create record row for inference
        row = pd.DataFrame([{
            'income': data.income,
            'loanAmount': data.loanAmount,
            'cibil': data.cibil,
            'creditUtil': data.creditUtil,
            'latePayments': data.latePayments,
            'existingLoans': data.existingLoans,
            'emp_code': emp_code
        }])
        
        # Run inference (returns prediction probability)
        pd_val = float(model.predict(row)[0])
        
        # Get risk band and policy recommendation
        band, band_label, rate = get_risk_band(pd_val)
        verdict, guidance = calculate_policy_verdict(pd_val, dti, data.cibil)
        
        expected_loss = pd_val * expected_loss_multiplier * data.loanAmount
        
        return {
            "defaultProb": round(pd_val, 4),
            "riskBand": band,
            "riskBandLabel": band_label,
            "intRate": rate,
            "expectedLoss": round(expected_loss),
            "dti": round(dti, 3),
            "lti": round(lti, 2),
            "decision": verdict,
            "guidance": guidance
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/explain")
def explain(data: ApplicantData):
    try:
        emp_code = emp_mapping.get(data.employmentType, 0)
        row = pd.DataFrame([{
            'income': data.income,
            'loanAmount': data.loanAmount,
            'cibil': data.cibil,
            'creditUtil': data.creditUtil,
            'latePayments': data.latePayments,
            'existingLoans': data.existingLoans,
            'emp_code': emp_code
        }])
        
        # Calculate SHAP values
        shap_values = explainer.shap_values(row)
        
        # For binary classifier, tree explainer output format varies depending on lightgbm version.
        # It's usually a 1D array of length num_features or a 2D array of shape (1, num_features).
        # We enforce it as a 1D array.
        s_vals = shap_values[0] if len(shap_values.shape) > 1 else shap_values
        if isinstance(s_vals[0], np.ndarray):  # Multi-class output representation
            s_vals = s_vals[0]
            
        # Feature display labels
        feature_labels = {
            'income': 'Annual Income',
            'loanAmount': 'Loan Amount',
            'cibil': 'CIBIL Score',
            'creditUtil': 'Credit Utilization',
            'latePayments': 'Late Payments',
            'existingLoans': 'Existing Loans',
            'emp_code': 'Employment Type'
        }
        
        # Format explanations into risk-increasing (positive SHAP) and risk-reducing (negative SHAP)
        explanations = []
        for i, feat in enumerate(features):
            val = float(s_vals[i])
            label = feature_labels.get(feat, feat)
            
            # Map raw feature values to human-readable strings
            feat_val = row[feat].iloc[0]
            if feat == 'emp_code':
                display_val = emp_reverse_mapping.get(int(feat_val), 'Unknown')
            elif feat in ['income', 'loanAmount']:
                display_val = f"₹{feat_val:,.0f}"
            elif feat == 'creditUtil':
                display_val = f"{feat_val*100:.0f}%"
            else:
                display_val = str(feat_val)
                
            explanations.append({
                "feature": feat,
                "label": label,
                "shapValue": val,
                "direction": "neg" if val > 0 else "pos",
                "displayValue": display_val
            })
            
        # Sort by absolute SHAP values (magnitude of contribution)
        explanations = sorted(explanations, key=lambda x: abs(x['shapValue']), reverse=True)
        
        # Split into negatives (risk-increasing) and positives (risk-reducing)
        negatives = [x for x in explanations if x['direction'] == 'neg']
        positives = [x for x in explanations if x['direction'] == 'pos']
        
        return {
            "negatives": [f"{x['label']} ({x['displayValue']})" for x in negatives][:5],
            "positives": [f"{x['label']} ({x['displayValue']})" for x in positives][:5],
            "factors": explanations
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/memo")
def memo(data: ApplicantData):
    try:
        # Run prediction and explanations
        pred = predict(data)
        expl = explain(data)
        
        # Check for Gemini API key to run a live LLM memo draft
        api_key = os.getenv("GEMINI_API_KEY")
        
        # Structured Grounding Prompt
        verdict = pred['decision'].upper()
        pd_val = f"{pred['defaultProb']*100:.1f}%"
        cibil = int(data.cibil)
        pos_list = ", ".join(expl['positives'])
        neg_list = ", ".join(expl['negatives'])
        
        if api_key:
            # We would integrate requests to Google Gemini here
            import requests
            url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key={api_key}"
            headers = {"Content-Type": "application/json"}
            prompt = (
                f"You are a Senior AI Credit Underwriter at a major digital lending fintech.\n"
                f"Write a professional, detailed, 2-3 paragraph credit underwriting memo for applicant {data.employmentType}.\n"
                f"Use the following grounded parameters:\n"
                f"- Policy Decision Verdict: {verdict}\n"
                f"- Model Default Probability: {pd_val}\n"
                f"- CIBIL Score: {cibil}\n"
                f"- Positive Credit Factors (SHAP): {pos_list}\n"
                f"- Negative Credit Factors (SHAP): {neg_list}\n\n"
                f"Structure: \n"
                f"1. Executive Summary & Verdict\n"
                f"2. Risk Analysis (referencing SHAP factors)\n"
                f"3. Recommendation & Mitigants"
            )
            body = {"contents": [{"parts": [{"text": prompt}]}]}
            try:
                res = requests.post(url, headers=headers, json=body, timeout=5)
                if res.status_code == 200:
                    text = res.json()['candidates'][0]['content']['parts'][0]['text']
                    return {"memo": text, "sourced_from": "Google Gemini 1.5 Flash"}
            except Exception as e:
                pass  # Fallback to local generator
                
        # High-quality dynamic fallback text generator (explainable, rule-grounded)
        bullet_pos = "\n".join([f"  • {x}" for x in expl['positives']])
        bullet_neg = "\n".join([f"  • {x}" for x in expl['negatives']])
        
        memo_text = (
            f"UNDERWRITING SYSTEM AUDIT MEMO (AUTOMATED DISPOSITION)\n"
            f"=======================================================\n"
            f"VERDICT: {verdict} | RISK BAND: {pred['riskBand']} ({pred['riskBandLabel']} Risk)\n"
            f"Modelled Default Probability: {pd_val} | Bureau CIBIL: {cibil}\n\n"
            f"RISK ASSESSMENT AND CONTRIBUTING FACTORS:\n"
            f"The machine learning credit scoring model evaluated the applicant's profile and returned a default probability of {pd_val}. "
            f"Under our credit policy, this results in a recommended decision of '{verdict}' with interest pricing set at {pred['intRate']*100:.1f}% p.a.\n\n"
            f"Key Positive Credit Factors (SHAP analysis):\n{bullet_pos if expl['positives'] else '  • None'}\n\n"
            f"Key Negative Credit Factors (SHAP analysis):\n{bullet_neg if expl['negatives'] else '  • None'}\n\n"
            f"UNDERWRITER DIRECTIVE:\n"
            f"{pred['guidance']} In case of manual override, the credit manager must upload mandatory overrides along with PAN validation proofs."
        )
        return {"memo": memo_text, "sourced_from": "Explainable Decision Engine Local Generator"}
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
