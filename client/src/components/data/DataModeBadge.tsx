import type { DataMode } from '../../api/schemas/common';
import { Badge } from '../ui/Badge';

/**
 * The `dataMode` every business response carries. Demo is always labelled;
 * live is labelled too, so a screenshot never leaves the source ambiguous.
 */
export function DataModeBadge({ mode }: { readonly mode: DataMode | undefined }) {
  if (mode === undefined) return null;
  return mode === 'demo' ? (
    <Badge tone="warning" mono>
      Demo data
    </Badge>
  ) : (
    <Badge tone="success" mono>
      Live data
    </Badge>
  );
}
