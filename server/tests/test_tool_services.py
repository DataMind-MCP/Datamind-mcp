"""Tool_Services: composition, async bridge, timeouts and errors (Req 3).

No database: the Phase 3 services are replaced by small fakes, and
``build_tool_services`` is checked on an unopened ``DatabaseConnections``.
"""

from __future__ import annotations

import asyncio
import threading
import time
from typing import Any

import pytest

from app.config.settings import load_settings
from app.main import create_app
from app.models.contract import GetCustomerMetricsArgs, SearchActivityLogsArgs
from app.repositories.connections import DatabaseConnections
from app.services.activity import ActivityService
from app.services.customers import CustomerMetricsResult, CustomerService
from app.services.domain_context import DomainContextIndex
from app.services.errors import ServiceError
from app.services.runtime import ToolServices, build_tool_services, call_budget_s
from tests.conftest import TEST_SECRET
from tests.fake_services import SAMPLE_INFO, FakeToolServices
from tests.test_contract_models import SAMPLE_RESULTS

METRICS = FakeToolServices().results["get_customer_metrics"]


class FakeCustomers:
    def __init__(self, delay: float = 0.0, error: Exception | None = None) -> None:
        self.kwargs: list[dict[str, Any]] = []
        self.delay = delay
        self.error = error
        self.finished = threading.Event()

    def get_customer_metrics(self, **kwargs: Any) -> CustomerMetricsResult:
        self.kwargs.append(kwargs)
        time.sleep(self.delay)
        self.finished.set()
        if self.error:
            raise self.error
        from app.models.contract import CustomerMetricsOutput

        return CustomerMetricsResult(
            CustomerMetricsOutput.model_validate(METRICS), {"CUST-0001": "rule"}
        )


class FakeActivity:
    def __init__(self) -> None:
        self.kwargs: list[dict[str, Any]] = []

    def search_activity_logs(self, **kwargs: Any) -> Any:
        from app.models.contract import ActivityLogsOutput

        self.kwargs.append(kwargs)
        return ActivityLogsOutput.model_validate(SAMPLE_RESULTS["search_activity_logs"])


def _services(
    customers: Any = None,
    activity: Any = None,
    budget: float = 5.0,
    metadata: Any = None,
) -> Any:
    fake_customers: Any = customers or FakeCustomers()
    fake_activity: Any = activity or FakeActivity()
    return ToolServices(
        customers=fake_customers,
        activity=fake_activity,
        domain_context=DomainContextIndex.load(),
        metadata=metadata or FakeMetadata(),
        budget_s=budget,
    )


class FakeMetadata:
    def __init__(self, error: Exception | None = None, delay: float = 0.0) -> None:
        self.error = error
        self.delay = delay

    def get_dataset_info(self) -> Any:
        time.sleep(self.delay)
        if self.error:
            raise self.error
        return SAMPLE_INFO


def _settings(**kw: Any) -> Any:
    return load_settings(_env_file=None, internal_service_secret=TEST_SECRET, **kw)


def test_budget_formula() -> None:
    assert call_budget_s(_settings()) == 21.0
    assert (
        call_budget_s(
            _settings(
                db_pool_timeout_ms=1000,
                db_connect_timeout_ms=2000,
                mongodb_server_selection_timeout_ms=500,
                db_query_timeout_ms=1000,
            )
        )
        == 6.0
    )


def test_customer_arguments_are_passed_as_supplied_and_sources_dropped() -> None:
    customers = FakeCustomers()
    args = GetCustomerMetricsArgs.model_validate(
        {"filter_params": {"status": "active"}, "date_range": {"start": "2026-01-01"}}
    )
    output = asyncio.run(_services(customers).get_customer_metrics(args))
    assert customers.kwargs == [
        {
            "filter_params": {"status": "active"},
            "date_range": {"start": "2026-01-01"},
            "limit": None,
        }
    ]
    assert output.model_dump(mode="json") == METRICS
    assert "churn_risk_source" not in output.model_dump_json()
    asyncio.run(
        _services(customers).get_customer_metrics(
            GetCustomerMetricsArgs.model_validate({"limit": 7, "date_range": {}})
        )
    )
    assert customers.kwargs[-1] == {
        "filter_params": None,
        "date_range": {},
        "limit": 7,
    }


def test_activity_arguments_are_passed_as_supplied() -> None:
    activity = FakeActivity()
    args = SearchActivityLogsArgs.model_validate(
        {
            "user_id": "CUST-0001",
            "event_types": ["login"],
            "timestamp_range": {"end": "2026-01-01T00:00:00Z"},
        }
    )
    asyncio.run(_services(activity=activity).search_activity_logs(args))
    assert activity.kwargs == [
        {
            "user_id": "CUST-0001",
            "event_types": ["login"],
            "timestamp_range": {"end": "2026-01-01T00:00:00Z"},
            "limit": None,
        }
    ]
    asyncio.run(
        _services(activity=activity).search_activity_logs(
            SearchActivityLogsArgs.model_validate(
                {"user_id": "CUST-0002", "timestamp_range": {}, "limit": 5}
            )
        )
    )
    assert activity.kwargs[-1]["timestamp_range"] == {}
    assert activity.kwargs[-1]["event_types"] is None


def test_timeout_gives_a_timeout_service_error_without_killing_the_worker() -> None:
    customers = FakeCustomers(delay=0.5)
    elapsed: list[float] = []
    services = _services(customers, budget=0.05)
    args = GetCustomerMetricsArgs.model_validate({})

    async def timed() -> None:
        # Only the awaited call: event-loop start-up and teardown are not the
        # timeout's latency (they made this flaky on a loaded machine).
        started = time.monotonic()
        try:
            await services.get_customer_metrics(args)
        finally:
            elapsed.append(time.monotonic() - started)

    with pytest.raises(ServiceError) as info:
        asyncio.run(timed())
    assert info.value.category == "timeout"
    assert elapsed[0] < 0.45
    # The worker thread is not killed; its own (driver) timeout ends it.
    assert customers.finished.wait(2)


def test_service_errors_and_other_exceptions_propagate_unchanged() -> None:
    args = GetCustomerMetricsArgs.model_validate({})
    with pytest.raises(ServiceError) as info:
        asyncio.run(
            _services(
                FakeCustomers(error=ServiceError("unavailable"))
            ).get_customer_metrics(args)
        )
    assert info.value.category == "unavailable"
    with pytest.raises(KeyError):
        asyncio.run(
            _services(FakeCustomers(error=KeyError("x"))).get_customer_metrics(args)
        )


def test_cancellation_is_not_swallowed() -> None:
    async def scenario() -> None:
        task = asyncio.create_task(
            _services(FakeCustomers(delay=0.3)).get_customer_metrics(
                GetCustomerMetricsArgs.model_validate({})
            )
        )
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(scenario())


def test_build_tool_services_uses_the_given_connections() -> None:
    settings = _settings()
    connections = DatabaseConnections(settings)
    services = build_tool_services(connections, settings)
    assert isinstance(services.customers, CustomerService)
    assert isinstance(services.activity, ActivityService)
    assert services.budget_s == call_budget_s(settings)
    customer_repo = getattr(services.customers, "_customers")
    activity_repo = getattr(services.activity, "_activity")
    assert getattr(customer_repo, "_connections") is connections
    assert getattr(activity_repo, "_connections") is connections
    assert getattr(activity_repo, "_timeout_ms") == settings.db_query_timeout_ms


def test_create_app_wires_one_set_of_connections(valid_env: pytest.MonkeyPatch) -> None:
    app = create_app(_settings())
    services = app.state.tool_services
    assert isinstance(services, ToolServices)
    metadata = getattr(services.customers, "_metadata")
    assert getattr(metadata, "_connections") is app.state.connections


def test_no_store_configured_is_a_tool_failure_not_a_start_failure(
    valid_env: pytest.MonkeyPatch,
) -> None:
    """Without database URLs the service starts; a call fails as not_configured."""
    app = create_app(_settings())
    services: ToolServices = app.state.tool_services
    with pytest.raises(ServiceError) as info:
        asyncio.run(
            services.get_customer_metrics(GetCustomerMetricsArgs.model_validate({}))
        )
    assert info.value.category == "not_configured"
