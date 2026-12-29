import type { ChurnRiskSource, Role } from '../../api/schemas/common';
import { formatProbability } from '../../lib/format';

/**
 * The churn probability of one customer, per its own source (OD-P6-11):
 * - `model`: the stored prediction of the active model, or "hidden" where the
 *   field rules null it for the role (VIEWER);
 * - `rule`: a Rule_V1 band. It has no probability, and none is shown.
 */
export function probabilityText(
  source: ChurnRiskSource,
  probability: number | null,
  role: Role,
): string {
  if (source === 'rule') return 'Rule_V1 band';
  if (probability === null) return role === 'VIEWER' ? 'Hidden for your role' : 'Not available';
  return formatProbability(probability);
}

export function ChurnProbability({
  source,
  probability,
  role,
}: {
  readonly source: ChurnRiskSource;
  readonly probability: number | null;
  readonly role: Role;
}) {
  const text = probabilityText(source, probability, role);
  return source === 'model' && probability !== null ? (
    <span className="font-mono tabular">{text}</span>
  ) : (
    <span className="text-body-sm text-fg-muted">{text}</span>
  );
}
