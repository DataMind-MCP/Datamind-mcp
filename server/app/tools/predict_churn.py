"""``predict_churn`` (P5-09, D3): churn probability and band for 1 to 50 ids.

Registered only when a verified churn model is active (OD-P5-10); otherwise it
is not advertised and a call is ``UNKNOWN_TOOL`` (UI-7). The arguments are ids
only: a feature payload or any other key is refused by the strict contract
model, and the server loads the features itself. Unknown and already-churned
ids come back in ``not_found``. ADMIN and DATA_ANALYST may call it; VIEWER is
refused by the middleware before this runs (D1).
"""

from __future__ import annotations

from typing import Annotated, Any, Final

from fastmcp import FastMCP
from pydantic import Field

from app.models.contract import (
    MAX_CHURN_BATCH_SIZE,
    EntityId,
    PredictChurnArgs,
    PredictChurnOutput,
    json_schema,
)
from app.services.runtime import ToolServicesPort
from app.tools._common import READ_ONLY, invoke

NAME: Final = "predict_churn"
DESCRIPTION: Final = (
    "Churn probability and risk band for up to 50 customer ids. Pass ids only: "
    "the server loads the model features itself."
)


def register(server: FastMCP, services: ToolServicesPort) -> None:
    async def predict_churn(
        customer_ids: Annotated[
            list[EntityId],
            Field(
                min_length=1,
                max_length=MAX_CHURN_BATCH_SIZE,
                description="1-50 customer ids, for example from get_customer_metrics",
            ),
        ],
    ) -> dict[str, Any]:
        args = PredictChurnArgs.model_validate({"customer_ids": customer_ids})
        return await invoke(NAME, lambda: services.predict_churn(args))

    server.tool(
        predict_churn,
        name=NAME,
        description=DESCRIPTION,
        annotations=READ_ONLY,
        output_schema=json_schema(PredictChurnOutput),
    )
