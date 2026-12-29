import { MISSING } from './format';

const MASKED = /^[^\s@]\*\*\*@[^\s@]+\.[^\s@]+$/;
const EMAIL = /^([^\s@])[^\s@]*@([^\s@]+\.[^\s@]+)$/;

/**
 * Customer contact emails are masked by the server (`x***@domain`, REST
 * contract `MaskedEmail`) and the schema rejects anything else. This is a
 * second line of defence for display: an already masked value is shown as is,
 * a full address is masked again, anything else is not shown.
 */
export function maskEmail(value: string | null | undefined): string {
  if (!value) return MISSING;
  if (MASKED.test(value)) return value;
  const match = EMAIL.exec(value);
  if (!match) return MISSING;
  const [, first = '', domain = ''] = match;
  return `${first}***@${domain}`;
}

/**
 * Customer ids are business identifiers (`CUST-0001`), not personal data, and
 * are shown in full. Anything that does not look like one is not shown.
 */
export function displayCustomerId(value: string | null | undefined): string {
  return value && /^CUST-[0-9]{4,}$/.test(value) ? value : MISSING;
}
