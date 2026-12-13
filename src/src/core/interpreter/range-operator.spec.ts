import { describe, expect, it } from 'vitest';
import { parseWithDiagnostics } from './parser';
import { analyzeFormula } from '@/ui/interpreter/analyze';

function diagnosticsOf(formula: string) {
  return parseWithDiagnostics(formula).diagnostics;
}

describe('L1 区域运算符连用：E209', () => {
  it('A1:B2:C3 只报 1 条 E209，不再出现 E102', () => {
    const list = diagnosticsOf('=SUM(A1:B2:C3)');
    expect(list.map((item) => item.code)).toEqual(['E209']);
    expect(list[0].message).toContain('不能连用');
    expect(list[0].severity).toBe('error');
  });

  it('E209 的区间覆盖整段连用区域，并给「改成 A1:C3」的修复', () => {
    const [diagnostic] = diagnosticsOf('=SUM(A1:B2:C3)');
    expect(diagnostic.start).toBe(5);
    expect(diagnostic.end).toBe(13);
    expect(diagnostic.fix).toMatchObject({ label: '改成 A1:C3', text: 'A1:C3' });
  });

  it('正常区域与跨表区域不受影响', () => {
    expect(diagnosticsOf('=SUM(A1:B2)')).toEqual([]);
    expect(diagnosticsOf('=SUM(A1:C3)')).toEqual([]);
    expect(diagnosticsOf('=SUM(Sheet1!A1:B2)')).toEqual([]);
    expect(diagnosticsOf('=SUM(Sheet1:Sheet3!A1)')).toEqual([]);
    expect(diagnosticsOf('=SUM(A:A)')).toEqual([]);
    expect(diagnosticsOf('=SUM(1:1)')).toEqual([]);
  });

  it('四段连用同样只报一条，并保留表名前缀', () => {
    const list = diagnosticsOf('=SUM(A1:B2:C3:D4)');
    expect(list.map((item) => item.code)).toEqual(['E209']);
    expect(list[0].fix?.text).toBe('A1:D4');
  });

  it('连用区域阻止出解释', async () => {
    const outcome = await analyzeFormula('=SUM(A1:B2:C3)');
    expect(outcome.result).toBeNull();
    expect(outcome.diagnostics.map((item) => item.code)).toEqual(['E209']);
  });
});
