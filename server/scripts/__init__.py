"""Command-line maintenance scripts (Phase 3): ``python -m scripts.<name>``.

Run from ``server/``. Scripts never run inside the web server. They read
script-only credentials from ``server/.env.scripts`` (see ``_config``) and never
print passwords or connection URLs.
"""
