import { toCsv } from '../../src/frontend/download';

describe('CSV export', () => {
  it('quotes, escapes and neutralizes formula injection', () => {
    const csv = toCsv(
      [
        { a: 'plain', b: 'has, comma', c: 'say "hi"' },
        { a: '=HYPERLINK("x")', b: ['e1', 'e2'], c: null },
      ],
      ['a', 'b', 'c'],
    );
    expect(csv.split('\r\n')).toEqual([
      'a,b,c',
      'plain,"has, comma","say ""hi"""',
      `"'=HYPERLINK(""x"")",e1 e2,`,
    ]);
  });
});
