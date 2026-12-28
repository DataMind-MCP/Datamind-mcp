/**
 * Digits inside identifiers are not figures, whichever hyphen the model writes
 * (live Groq openai/gpt-oss-120b writes "CUST‑0259" with U+2011). En and em
 * dashes are punctuation: the figure after them is still checked.
 */
import { extractFigures, verifySummaryNumbersAgainstData } from '../src/domain/analytics/numberVerification.js';

describe('number verification and identifiers', () => {
  it.each(['CUST-0259', 'CUST\u20100259', 'CUST\u20110259'])('ignores the digits of %s', (id) => {
    expect(extractFigures(`Orchid Enterprises (${id}) is at risk.`)).toEqual([]);
    const result = verifySummaryNumbersAgainstData(`Orchid Enterprises (${id}) is at risk.`, []);
    expect(result.summary).not.toContain('[unverified]');
  });

  it('still checks a figure after an en or em dash, and flags an invented one', () => {
    const summary = 'Orchid Enterprises (CUST\u20110259) \u2013$998.75 per month; Oakline \u2014 $123.45.';
    expect(extractFigures(summary).map((f) => f.value)).toEqual([998.75, 123.45]);
    const result = verifySummaryNumbersAgainstData(summary, [998.75]);
    expect(result.unsupportedFigures).toEqual(['$123.45']);
    expect(result.summary).toContain('$123.45 [unverified]');
    expect(result.summary).not.toContain('0259 [unverified]');
  });
});
