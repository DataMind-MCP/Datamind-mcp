import type { DataMode } from '../../api/schemas/common';
import { Badge } from '../ui/Badge';

/**
 * The `dataMode` every business response carries. Demo is always labelled;
 * live is labelled too, so a screenshot never leaves the source ambiguous.
 * The only live source is the D8 synthetic development dataset, so live data
 * says both: a real database connection, and a synthetic dataset behind it.
 */
export function DataModeBadge({ mode }: { readonly mode: DataMode | undefined }) {
  if (mode === undefined) return null;
  return mode === 'demo' ? (
    <Badge tone="warning" mono>
      Demo data
    </Badge>
  ) : (
    <LiveDataBadges />
  );
}

/** "Live" means a live database connection to the synthetic (D8) dataset, never real company data. */
export function LiveDataBadges() {
  return (
    <>
      <Badge tone="success" mono>
        Live database connection
      </Badge>
      <Badge tone="warning" mono>
        Synthetic dataset
      </Badge>
    </>
  );
}
