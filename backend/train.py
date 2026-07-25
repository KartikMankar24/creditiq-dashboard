import os
import glob
import json
import pickle
import numpy as np
import pandas as pd
import lightgbm as lgb
from sklearn.model_selection import train_test_split
from sklearn.metrics import roc_auc_score, accuracy_score

# Configuration
SHARDS_PATH = "c:/Users/manka/OneDrive/Desktop/Fintech Project/credit-risk-command-center/data/rows/shard-*.json"
MODELS_DIR = "c:/Users/manka/OneDrive/Desktop/Fintech Project AI/backend/models"
MODEL_PATH = os.path.join(MODELS_DIR, "credit_model.pkl")

# Ensure models directory exists
os.makedirs(MODELS_DIR, exist_ok=True)

def load_data():
    print("Locating sharded data files...")
    shard_files = glob.glob(SHARDS_PATH)
    if not shard_files:
        raise FileNotFoundError(f"No shard files found at {SHARDS_PATH}")
    print(f"Found {len(shard_files)} shards. Loading records...")
    
    data = []
    # Read all shards for comprehensive training
    for idx, f in enumerate(shard_files):
        with open(f, 'r', encoding='utf-8') as file:
            data.extend(json.load(file))
        if (idx + 1) % 5 == 0 or idx == len(shard_files) - 1:
            print(f"  Loaded {idx + 1}/{len(shard_files)} shards...")
            
    df = pd.DataFrame(data)
    print(f"Successfully loaded {len(df):,} customer records.")
    return df

def preprocess_and_train():
    df = load_data()
    
    # Map employment type to numeric values
    emp_mapping = {
        'Private — Salaried': 0,
        'Government Employee': 1,
        'Self-Employed (Business)': 2,
        'Self-Employed (Gig)': 3,
        'Retired / Pensioner': 4,
        'Student': 5
    }
    df['emp_code'] = df['employmentType'].map(emp_mapping).fillna(0).astype(int)
    
    # Synthesize existingLoans deterministically based on CIBIL and ID
    # to align with what the frontend expects
    np.random.seed(42)
    df['existingLoans'] = (df['id'] % 4) + (df['cibil'] > 700).astype(int)
    
    # Features & Target
    features = [
        'income',
        'loanAmount',
        'cibil',
        'creditUtil',
        'latePayments',
        'existingLoans',
        'emp_code'
    ]
    
    X = df[features]
    y = df['actualDefault']
    
    print("\nFeature statistics:")
    print(X.describe())
    print(f"\nTarget distribution (actualDefault):\n{y.value_counts(normalize=True)}")
    
    # Train-test split
    X_train, X_val, y_train, y_val = train_test_split(X, y, test_size=0.2, random_state=42, stratify=y)
    
    # LightGBM parameters
    params = {
        'objective': 'binary',
        'metric': 'auc',
        'boosting_type': 'gbdt',
        'learning_rate': 0.05,
        'num_leaves': 31,
        'max_depth': 6,
        'min_data_in_leaf': 20,
        'feature_fraction': 0.8,
        'verbose': -1,
        'random_state': 42
    }
    
    train_data = lgb.Dataset(X_train, label=y_train)
    val_data = lgb.Dataset(X_val, label=y_val, reference=train_data)
    
    print("\nTraining LightGBM model...")
    model = lgb.train(
        params,
        train_data,
        num_boost_round=300,
        valid_sets=[train_data, val_data],
        callbacks=[lgb.early_stopping(50), lgb.log_evaluation(50)]
    )
    
    # Evaluate
    preds = model.predict(X_val)
    auc_score = roc_auc_score(y_val, preds)
    acc_score = accuracy_score(y_val, (preds >= 0.15).astype(int)) # 15% threshold for risk scoring
    
    print(f"\nModel Evaluation:")
    print(f"  Validation AUC: {auc_score:.4f}")
    print(f"  Validation Accuracy (Threshold 15%): {acc_score:.4f}")
    
    # Save model and meta information
    payload = {
        'model': model,
        'features': features,
        'emp_mapping': emp_mapping
    }
    
    with open(MODEL_PATH, 'wb') as f_out:
        pickle.dump(payload, f_out)
        
    print(f"\nSUCCESS: Saved trained model and metadata payload to: {MODEL_PATH}")

if __name__ == "__main__":
    preprocess_and_train()
