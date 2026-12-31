"""Compare the generated dataset manifest with the committed model metadata.

    python /opt/datamind/db/check_dataset_identity.py <dataset-dir> <model-metadata.json>

The churn model was trained on dataset ``ds-6f4f387c9517``. The server regenerates that
dataset with the deterministic generator; this check proves the result is the same dataset
(version, content checksum, seed and as-of date) before the model scores it. Exit 0 on a
match, 1 on any difference. Prints counts only, never row content.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

# manifest key -> key in the "dataset" section of the model metadata
FIELDS = {
    "dataset_version": "dataset_version",
    "dataset_checksum": "dataset_checksum",
    "seed": "dataset_seed",
    "as_of_date": "as_of_date",
    "generator_version": "generator_version",
}


def main(argv: list[str]) -> int:
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    manifest = json.loads((Path(argv[1]) / "manifest.json").read_text(encoding="utf-8"))
    expected = json.loads(Path(argv[2]).read_text(encoding="utf-8"))["dataset"]
    differs = [
        key
        for key, meta_key in FIELDS.items()
        if str(manifest.get(key)) != str(expected.get(meta_key))
    ]
    if differs:
        print("dataset differs from the model metadata: " + ", ".join(differs))
        return 1
    counts = manifest["row_counts"]
    print(
        f"dataset {manifest['dataset_version']} matches the model metadata "
        f"(checksum {str(manifest['dataset_checksum'])[:12]}...): "
        f"{counts['customers']} customers, {counts['subscriptions']} subscriptions, "
        f"{counts['transactions']} transactions, {counts['activity_events']} events"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
