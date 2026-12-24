"""P4-04: curated domain context and ``retrieve_domain_context`` (Req 6, OD-4, UI-5)."""

from __future__ import annotations

import json
import random
import re
import shutil
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest

from app.config.settings import ConfigurationError
from app.mcp.server import build_contract_server
from app.models.contract import RetrieveDomainContextArgs
from app.services.domain_context import (
    CONTENT_FILES,
    MODEL_VARIANTS_FILE,
    DomainContextIndex,
    tokens,
)
from tests.contract_schema import (
    compare,
    contract_arguments,
    contract_errors,
    contract_result,
)
from tests.fake_services import FakeToolServices
from tests.mcp_client import McpTestClient, error_body, live_mcp
from tests.prop import for_seeds

TOOL = "retrieve_domain_context"
REPO = Path(__file__).resolve().parents[2]
CONTENT_DIR = REPO / "server" / "app" / "domain_context"
DICTIONARY = (REPO / "docs" / "data" / "data-dictionary.md").read_text(encoding="utf-8")
MARKER = "zz-marker-0d5e"


def _files() -> dict[str, dict[str, Any]]:
    return {
        name: json.loads((CONTENT_DIR / name).read_text(encoding="utf-8"))
        for name in CONTENT_FILES
    }


def _entries() -> list[dict[str, Any]]:
    return [e for f in _files().values() for e in f["entries"]]


def _by_id(entry_id: str) -> dict[str, Any]:
    return next(e for e in _entries() if e["id"] == entry_id)


def _ask(query: str, topic: str | None = None) -> dict[str, Any]:
    args = {"query": query, **({"topic": topic} if topic else {})}
    return (
        DomainContextIndex.load()
        .search(RetrieveDomainContextArgs.model_validate(args))
        .model_dump(mode="json")
    )


# --- content ------------------------------------------------------------------------


def test_four_versioned_files_one_per_contract_topic() -> None:
    index = DomainContextIndex.load()
    assert set(index.versions) == {"churn", "schema", "metrics", "guardrails"}
    assert all(re.fullmatch(r"\d+\.\d+\.\d+", v) for v in index.versions.values())
    ids = index.entry_ids
    assert len(ids) == len(set(ids)) == len(_entries())
    for name, file in _files().items():
        assert name == f"{file['topic']}.json"
        for entry in file["entries"]:
            assert entry["id"].startswith(f"CTX-{file['topic'].upper()}-")
            assert 1 <= len(entry["title"]) <= 200
            assert 1 <= len(entry["content"]) <= 2000


def test_every_entry_cites_an_existing_approved_document() -> None:
    for entry in _entries():
        cited = re.findall(r"[\w./-]+\.(?:md|json)", entry["source"])
        assert cited, entry["id"]
        for path in cited:
            assert (REPO / path).is_file(), (entry["id"], path)


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def test_rule_v1_matches_the_data_dictionary_exactly() -> None:
    block = DICTIONARY.split("### 11.2 Rule_V1", 1)[1].split("```text", 1)[1]
    rules = [line for line in block.split("```", 1)[0].splitlines() if line.strip()]
    assert len(rules) == 3
    content = _normalise(_by_id("CTX-CHURN-01")["content"])
    for line in rules:
        assert _normalise(line) in content, line
    assert "high is tested first, then medium" in content


def test_churn_topic_separates_the_business_rule_from_ml() -> None:
    rule = _by_id("CTX-CHURN-01")["content"]
    assert "operational business rule" in rule
    assert "not a trained machine-learning prediction" in rule
    assert "not a probability" in rule and "not a model-derived risk band" in rule
    assert (
        "No trained churn model is available in this version."
        in _by_id("CTX-CHURN-02")["content"]
    )
    churn = " ".join(e["content"] for e in _files()["churn.json"]["entries"])
    assert not re.search(r"\d+(?:\.\d+)?\s*%", churn)  # no percentages
    assert not re.search(r"\b0?\.\d+\b", churn)  # no probability-like numbers
    assert "model_version" not in churn and "AUC" not in churn


def test_no_personal_data_credentials_or_internal_names() -> None:
    text = json.dumps(_files())
    for word in (
        "datamind_analytics_ro",
        "activity_reader",
        "datamind_owner",
        "datamind_loader",
        "password",
        "postgresql://",
        "mongodb://",
        "localhost",
    ):
        assert word not in text, word
    emails = re.findall(r"[\w.*+-]+@[\w.-]+\.\w+", text)
    assert emails == ["p***@example.com"]


# --- loader ---------------------------------------------------------------------------


def _broken(
    tmp_path: Path, name: str, mutate: Callable[[dict[str, Any]], object]
) -> Path:
    for file in (*CONTENT_FILES, MODEL_VARIANTS_FILE):
        shutil.copy(CONTENT_DIR / file, tmp_path / file)
    data = json.loads((tmp_path / name).read_text(encoding="utf-8"))
    mutate(data)
    (tmp_path / name).write_text(json.dumps(data), encoding="utf-8")
    return tmp_path


@pytest.mark.parametrize(
    ("name", "mutate", "where"),
    [
        ("churn.json", lambda d: d.update(extra=MARKER), "churn.json"),
        ("churn.json", lambda d: d["entries"][0].update(id="CTX-METRICS-01"), "churn"),
        (
            "metrics.json",
            lambda d: d["entries"][0].update(content=MARKER * 200),
            "metrics",
        ),
        ("schema.json", lambda d: d["entries"][0].update(title=""), "schema"),
        ("guardrails.json", lambda d: d.update(topic="churn"), "guardrails"),
        ("churn.json", lambda d: d.update(version="one"), "churn"),
        ("churn.json", lambda d: d["entries"][0].pop("source"), "churn"),
        (
            "metrics.json",
            lambda d: d["entries"].append({**d["entries"][0]}),
            "duplicate id",
        ),
    ],
)
def test_a_broken_file_stops_start_up_without_its_content(
    tmp_path: Path, name: str, mutate: Callable[[dict[str, Any]], object], where: str
) -> None:
    with pytest.raises(ConfigurationError) as info:
        DomainContextIndex.load(_broken(tmp_path, name, mutate))
    assert where in str(info.value) and MARKER not in str(info.value)


def test_missing_or_unreadable_files_are_named(tmp_path: Path) -> None:
    for file in CONTENT_FILES:
        shutil.copy(CONTENT_DIR / file, tmp_path / file)
    (tmp_path / "schema.json").unlink()
    with pytest.raises(ConfigurationError, match="schema.json is missing"):
        DomainContextIndex.load(tmp_path)
    (tmp_path / "schema.json").write_text("{not json", encoding="utf-8")
    with pytest.raises(ConfigurationError, match="schema.json is not readable JSON"):
        DomainContextIndex.load(tmp_path)


# --- matching -------------------------------------------------------------------------


def test_the_verifier_question_finds_rule_v1_first() -> None:
    out = _ask("what does high churn risk mean", "churn")
    assert out["topic"] == "churn" and out["query"] == "what does high churn risk mean"
    assert out["matches"][0]["id"] == "CTX-CHURN-01"
    assert contract_errors(contract_result(TOOL), out) == []


def test_topic_filter_limit_and_ordering() -> None:
    everything = _ask("churn risk status usage score limit filter event customer")
    assert everything["topic"] is None and len(everything["matches"]) == 5
    for topic in ("churn", "schema", "metrics", "guardrails"):
        out = _ask("churn risk status usage score limit filter event customer", topic)
        assert out["matches"] and {m["topic"] for m in out["matches"]} == {topic}
        assert len(out["matches"]) <= 5
    index = DomainContextIndex.load()
    query = "usage score points"
    ranked = index.search(RetrieveDomainContextArgs.model_validate({"query": query}))
    assert ranked.matches[0].id == "CTX-METRICS-02"


def test_no_match_gives_an_empty_list() -> None:
    assert _ask("zebra xylophone quokka")["matches"] == []
    assert _ask("the a of what")["matches"] == []  # stop words only


def test_tokenisation_is_normalised() -> None:
    assert tokens("ＵＳＡＧＥ_Score!") == frozenset({"usage_score"})
    assert tokens("a b of the") == frozenset()


def test_matching_is_deterministic_for_seeded_queries() -> None:
    vocabulary = sorted(
        {t for e in _entries() for t in tokens(e["title"] + " " + e["content"])}
    )
    first = DomainContextIndex.load()
    second = DomainContextIndex.load()
    for seed in for_seeds(200, "domain-context"):
        rng = random.Random(seed)
        query = " ".join(rng.choice(vocabulary) for _ in range(rng.randint(1, 8)))
        topic = rng.choice([None, "churn", "schema", "metrics", "guardrails"])
        args = RetrieveDomainContextArgs.model_validate(
            {"query": query, **({"topic": topic} if topic else {})}
        )
        a, b = first.search(args), second.search(args)
        assert a == b and a == first.search(args)
        ids = [m.id for m in a.matches]
        assert len(ids) <= 5 and len(set(ids)) == len(ids)


# --- the tool over MCP ----------------------------------------------------------------


@pytest.fixture(scope="module")
def mcp() -> Iterator[McpTestClient]:
    with live_mcp(build_contract_server(FakeToolServices())) as client:
        yield client


def test_advertised_with_contract_schemas(mcp: McpTestClient) -> None:
    tool = next(t for t in mcp.tools() if t["name"] == TOOL)
    assert tool["annotations"]["readOnlyHint"] is True
    assert tool["description"] == (
        "Business definitions: churn risk bands, schema fields, metric definitions "
        "and guardrails."
    )
    assert compare(tool["inputSchema"], contract_arguments(TOOL), result=False) == []
    assert compare(tool["outputSchema"], contract_result(TOOL), result=True) == []


@pytest.mark.parametrize("role", ["ADMIN", "DATA_ANALYST", "VIEWER"])
def test_every_role_may_call(mcp: McpTestClient, role: str) -> None:
    result = mcp.call(TOOL, {"query": "what is usage_score"}, role=role)
    data = result["structuredContent"]
    assert contract_errors(contract_result(TOOL), data) == []
    assert data["topic"] is None and data["matches"]


@pytest.mark.parametrize(
    "arguments",
    [
        {},
        {"query": ""},
        {"query": None},
        {"query": "q" * 501},
        {"query": "churn", "topic": "secrets"},
        {"query": "churn", "topic": None},
        {"query": "churn", "topic": MARKER},
        {"query": "churn", "path": "../../etc/passwd"},
        {"query": 5},
    ],
)
def test_invalid_arguments_are_refused(
    mcp: McpTestClient, arguments: dict[str, Any]
) -> None:
    body = error_body(mcp.call(TOOL, arguments))
    assert body["code"] == "INVALID_TOOL_ARGUMENTS"
    assert MARKER not in body["message"] and "passwd" not in body["message"]
