import { describe, expect, it, vi } from 'vitest';
import { csvField, csvFileName, downloadCsv, toCsv } from './csv';

describe('CSV export', () => {
  it.each([
    ['plain', 'plain'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    [' padded', '" padded"'],
    // Formula injection: a leading =, +, -, @, tab or CR is neutralised.
    ['=HYPERLINK("http://x")', '"\'=HYPERLINK(""http://x"")"'],
    ['+1+1', "'+1+1"],
    ['-2+3', "'-2+3"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tcmd', "'\tcmd"],
  ])('escapes %j', (input, expected) => {
    expect(csvField(input)).toBe(expected);
  });

  it('writes numbers, booleans and missing values without formula guards', () => {
    expect(csvField(-12.5)).toBe('-12.5');
    expect(csvField(0.2991)).toBe('0.2991');
    expect(csvField(Number.NaN)).toBe('');
    expect(csvField(true)).toBe('true');
    expect(csvField(null)).toBe('');
    expect(csvField(undefined)).toBe('');
  });

  it('builds a header and rows with CRLF line ends', () => {
    const rows = [
      { a: 'x', b: 1 },
      { a: '=bad', b: null },
    ];
    expect(
      toCsv(
        [
          { header: 'A', value: (r: (typeof rows)[number]) => r.a },
          { header: 'B, number', value: (r: (typeof rows)[number]) => r.b },
        ],
        rows,
      ),
    ).toBe('A,"B, number"\r\nx,1\r\n\'=bad,\r\n');
  });

  it('makes safe file names', () => {
    expect(csvFileName('customers', 'page-2', '2026-12-23', 'live')).toBe(
      'customers-page-2-2026-12-23-live.csv',
    );
    expect(csvFileName('../../etc/passwd')).toBe('etc-passwd.csv');
    expect(csvFileName('')).toBe('export.csv');
  });

  it('downloads through a temporary object URL without a network request', () => {
    const create = vi.fn(() => 'blob:local/1');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    downloadCsv('x.csv', 'a\r\n');
    expect(create).toHaveBeenCalledWith(expect.any(Blob));
    expect(click).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:local/1');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
