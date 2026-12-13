import { describe, expect, it } from 'vitest';
import { parseWithDiagnostics } from './parser';
import { analyzeFormula } from '@/ui/interpreter/analyze';

describe('L5 DDE 公式：只报一条 E210', () => {
  it('=Excel|Sheet1!R1C1 只给 1 条 E210，没有 E402 与多余警告', async () => {
    const outcome = await analyzeFormula('=Excel|Sheet1!R1C1');
    expect(outcome.diagnostics.map((item) => item.code)).toEqual(['E210']);
    expect(outcome.diagnostics[0].message).toContain('DDE');
    expect(outcome.result).toBeNull();
  });

  it('不再误报「名称里不能有空格」（E402 数量为 0）', () => {
    const codes = parseWithDiagnostics('=Excel|Sheet1!R1C1').diagnostics.map((item) => item.code);
    expect(codes.filter((code) => code === 'E402')).toHaveLength(0);
    expect(codes).toHaveLength(1);
  });

  it('字符串里的 | 不受影响', async () => {
    expect((await analyzeFormula('="a|b"')).diagnostics).toEqual([]);
    expect((await analyzeFormula('=IF(A1="x|y",1,0)')).diagnostics).toEqual([]);
  });

  it('任何位置出现 | 都只报一条，且位置准确', () => {
    const list = parseWithDiagnostics('=Sheet1!A1|').diagnostics;
    expect(list.map((item) => item.code)).toEqual(['E210']);
    expect(list[0].start).toBe('=Sheet1!A1|'.indexOf('|'));
  });
});
