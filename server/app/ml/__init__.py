"""Shared churn-model runtime code (Phase 5, OD-P5-2).

Training (``server/ml``), batch scoring (``scripts/score_batch.py``) and the
Prediction_Service all use these modules: the raw facts (``facts``), the one
Feature_Builder and Feature_Schema (``features``), the preprocessing pipeline
(``pipeline``), the scoring rules (``scoring``) and the Model_Loader
(``artifact``). Nothing here imports pandas or matplotlib (OD-P5-11).
"""
