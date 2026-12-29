"""Churn training and evaluation entry points (Phase 5, OD-P5-2).

Run from ``server/``: ``python -m ml.eda`` (P5-01 report) and ``python -m
ml.train`` (P5-03 to P5-07). This package is the concrete location of the
"``ml/``" entry points of OD-P5-2. It uses the shared runtime code in
``app.ml`` and the Facts_Reader, and may use the training-only libraries
(pandas, matplotlib). Nothing under ``app/`` imports it.

Every connection is read-only (``datamind_analytics_ro`` and
``activity_reader``); nothing here writes to a database.
"""
