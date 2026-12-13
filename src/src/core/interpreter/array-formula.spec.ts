import { describe, expect, it } from 'vitest';
import { parseWithDiagnostics } from './parser';
import { analyzeFormula } from '@/ui/interpreter/analyze';
import { checkFormulaInput } from './validation';

function codesOf(formula: string): string[] {
  return parseWithDiagnostics(formula).diagnostics.map((item) => item.code);
}

describe('L2 数组公式 {=…} 的输入形态', () => {
  it('{=SUM(A1:A3*B1:B3)} 出解释，只有 1 条 W417，无 error', async () => {
    const outcome = await analyzeFormula('{=SUM(A1:A3*B1:B3)}');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes).toEqual(['W417']);
    expect(outcome.result).not.toBeNull();
    expect(outcome.result?.steps.length ?? 0).toBeGreaterThan(0);
    expect(outcome.diagnostics[0].message).toContain('数组公式');
  });

  it('入口校验放行数组公式形态，不再报 E001', () => {
    expect(checkFormulaInput('{=SUM(A1:A3)}')).toEqual([]);
    expect(codesOf('{=SUM(A1:A3)}')).not.toContain('E001');
  });

  it('花括号不闭合报 E207（带补 } 的修复），不再是 E001', () => {
    const list = parseWithDiagnostics('{=SUM(A1:A3)').diagnostics;
    const codes = list.map((item) => item.code);
    expect(codes).toContain('E207');
    expect(codes).not.toContain('E001');
    const e207 = list.find((item) => item.code === 'E207');
    expect(e207?.message).toContain('右花括号');
    expect(e207?.fix?.text).toBe('}');
  });

  it('不带花括号时行为不变', async () => {
    const outcome = await analyzeFormula('=SUM(A1:A3*B1:B3)');
    expect(outcome.diagnostics).toEqual([]);
    expect(outcome.result).not.toBeNull();
  });

  it('剥壳后诊断下标仍落在原文字符上（不切字符串）', () => {
    const list = parseWithDiagnostics('{=SUM(1.2.3)}').diagnostics;
    const e103 = list.find((item) => item.code === 'E103');
    expect(e103?.start).toBe('{=SUM(1.2.3)}'.indexOf('1.2.3'));
  });

  it('数组常量 {1,2} 缺 = 仍按 E001 处理', () => {
    expect(checkFormulaInput('{1,2}').map((item) => item.code)).toEqual(['E001']);
  });

  it('花括号后面还跟着内容：只报 W417 + E205，不误报 E207', () => {
    const codes = codesOf('{=SUM(A1:A3)}extra');
    expect(codes).toContain('W417');
    expect(codes).toContain('E205');
    expect(codes).not.toContain('E207');
  });

  it('全角等号形态 {＝SUM(A1)} 同样放行，并保留 W405', () => {
    const codes = codesOf('{＝SUM(A1)}');
    expect(codes).toContain('W405');
    expect(codes).toContain('W417');
    expect(codes).not.toContain('E001');
  });
});
