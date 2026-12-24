"""Curated business rules served by ``retrieve_domain_context`` (D4, P4-04).

Content only: ``churn.json``, ``metrics.json``, ``schema.json`` and
``guardrails.json``, one versioned file per contract topic, loaded and matched by
``app.services.domain_context``. Every entry records the approved document it
comes from. Rule_V1 is described as an operational business rule, never as a
trained model prediction (OD-4, UI-5).
"""
