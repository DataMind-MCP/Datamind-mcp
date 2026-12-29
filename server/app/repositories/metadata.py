"""Metadata_Repository: the As_Of_Date and dataset identifiers (design 11.2).

Reads ``dataset_metadata`` only, through the P3-08 pool (Analytics_Role,
read-only). No row means ``no_dataset``; there is no wall-clock fallback.
"""

from __future__ import annotations

from typing import Final

import psycopg

from app.repositories.connections import DatabaseConnections
from app.repositories.errors import RepositoryError, pg_error
from app.repositories.records import DatasetInfo

METADATA_SQL: Final = (
    "SELECT as_of_date, dataset_version, generator_version, seed, snapshot_date, "
    "customer_count, dataset_checksum, generated_at FROM dataset_metadata LIMIT 2"
)


class MetadataRepository:
    def __init__(self, connections: DatabaseConnections) -> None:
        self._connections = connections

    def get_dataset_info(self) -> DatasetInfo:
        pool = self._connections.postgres
        if pool is None:
            raise RepositoryError("not_configured")
        try:
            with pool.connection() as conn:
                rows = conn.execute(METADATA_SQL).fetchall()
        except psycopg.Error as exc:
            raise pg_error(exc) from None
        except Exception as exc:  # pool timeout and similar
            raise pg_error(exc) from None
        if not rows:
            raise RepositoryError("no_dataset")
        if len(rows) > 1:
            raise RepositoryError("database_error")
        r = rows[0]
        return DatasetInfo(
            as_of_date=r[0],
            dataset_version=str(r[1]),
            generator_version=str(r[2]),
            seed=int(r[3]),
            snapshot_date=r[4],
            customer_count=int(r[5]),
            dataset_checksum=str(r[6]),
            generated_at=r[7],
        )
