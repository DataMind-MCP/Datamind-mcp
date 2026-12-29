"""Data plane for administrator-managed external read-only sources (Phase 6).

A library only: nothing here is wired into the running server yet. Modules:

* :mod:`app.datasources.config`: structured, URL-free source configs and the
  driver keyword arguments built from them;
* :mod:`app.datasources.errors`: :class:`SourceError` with fixed codes and the
  driver-exception classifiers;
* :mod:`app.datasources.inspect`: one-shot read-only and conformance checks;
* :mod:`app.datasources.registry`: the thread-safe handle registry;
* :mod:`app.datasources.binding`: the per-context source binding.
"""
