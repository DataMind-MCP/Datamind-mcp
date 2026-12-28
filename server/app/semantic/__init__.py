"""Semantic analytics over mapped sources (External Data Sources Extension).

The LLM chooses a business metric and approved dimensions; this package
resolves them into parameterized PostgreSQL queries or allowlisted MongoDB
pipelines from a validated mapping. No component runs SQL or a pipeline
written by a model.
"""
