import { describe, expect, it } from 'vitest';
import { analyzeFormula } from '@/ui/interpreter/analyze';

async function codesOf(formula: string): Promise<string[]> {
  return (await analyzeFormula(formula)).diagnostics.map((item) => item.code);
}

describe('T3 名称合法性校验（只判写法，不判存在性）', () => {
  it('数字开头的名称判 E402 并阻止出解释', async () => {
    const outcome = await analyzeFormula('=1abc+1');
    expect(outcome.diagnostics.map((item) => item.code)).toContain('E402');
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toHaveLength(1);
    expect(outcome.result).toBeNull();
  });

  it('名称里带空格判 E402', async () => {
    const outcome = await analyzeFormula('=单价 数量');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes).toContain('E402');
    expect(outcome.result).toBeNull();
  });

  it('超过 255 个字符的名称判 E402', async () => {
    const codes = await codesOf(`=${'a'.repeat(256)}`);
    expect(codes).toContain('E402');
  });

  it('合法但未知的名称仍是 W408，文案说明无法确认是否存在', async () => {
    const outcome = await analyzeFormula('=单价*数量');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes).toContain('W408');
    expect(codes).not.toContain('E402');
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.result).not.toBeNull();
    const warning = outcome.diagnostics.find((item) => item.code === 'W408');
    expect(warning?.message).toContain('无法确认此名称是否存在');
  });

  it('英文名称与 255 字符边界不受影响', async () => {
    expect(await codesOf('=rate*2')).toContain('W408');
    const boundary = await codesOf(`=${'a'.repeat(255)}`);
    expect(boundary).not.toContain('E402');
  });

  it('引用之间的空白仍是交集，不判 E402', async () => {
    const outcome = await analyzeFormula('=SUM(A1:A3 B2:B5)');
    expect(outcome.diagnostics.map((item) => item.code)).not.toContain('E402');
    expect(outcome.result).not.toBeNull();
  });
});
