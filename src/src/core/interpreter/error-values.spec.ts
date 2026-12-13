import { describe, expect, it } from 'vitest';
import type { ErrorValueCode } from './ast';
import { parseWithDiagnostics } from './parser';
import { analyzeFormula } from '@/ui/interpreter/analyze';

function codesOf(formula: string): string[] {
  return parseWithDiagnostics(formula).diagnostics.map((item) => item.code);
}

function errorsOf(formula: string): string[] {
  return parseWithDiagnostics(formula)
    .diagnostics.filter((item) => item.severity === 'error')
    .map((item) => item.code);
}

describe('T1 错误值 token 化', () => {
  const VALUES: Array<[string, string, ErrorValueCode]> = [
    ['#NULL!', '=#NULL!', 'NULL'],
    ['#DIV/0!', '=#DIV/0!', 'DIV0'],
    ['#VALUE!', '=#VALUE!', 'VALUE'],
    ['#REF!', '=#REF!', 'REF'],
    ['#NAME?', '=#NAME?', 'NAME'],
    ['#NUM!', '=#NUM!', 'NUM'],
    ['#N/A', '=#N/A', 'NA'],
    ['#GETTING_DATA', '=#GETTING_DATA', 'GETTING_DATA'],
    ['#SPILL!', '=#SPILL!', 'SPILL'],
    ['#CALC!', '=#CALC!', 'CALC'],
    ['#FIELD!', '=#FIELD!', 'FIELD'],
    ['#BLOCKED!', '=#BLOCKED!', 'BLOCKED'],
    ['#UNKNOWN!', '=#UNKNOWN!', 'UNKNOWN'],
    ['#CONNECT!', '=#CONNECT!', 'CONNECT'],
    ['#BUSY!', '=#BUSY!', 'BUSY'],
    ['#PYTHON!', '=#PYTHON!', 'PYTHON'],
  ];

  it.each(VALUES)('%s 识别为合法字面量，不再报 E102', (_label, formula, code) => {
    const result = parseWithDiagnostics(formula);
    expect(result.diagnostics.map((item) => item.code)).not.toContain('E102');
    expect(result.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(result.ast?.kind).toBe('errorValue');
    if (result.ast?.kind === 'errorValue') {
      expect(result.ast.code).toBe(code);
      expect(result.ast.text).toBe(_label);
    }
  });

  it('大小写不敏感，统一成规范写法', () => {
    const result = parseWithDiagnostics('=#ref!');
    expect(result.ast?.kind).toBe('errorValue');
    if (result.ast?.kind === 'errorValue') {
      expect(result.ast.text).toBe('#REF!');
    }
  });

  it('=A1+#REF! 不再被当成「无法识别字符」，只给 W415', async () => {
    const outcome = await analyzeFormula('=A1+#REF!');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes).not.toContain('E102');
    expect(codes).toContain('W415');
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.result).not.toBeNull();
    expect(outcome.diagnostics.filter((item) => item.code === 'W415')).toHaveLength(1);
  });

  it('新错误值参与运算：#SPILL! 只给 1 条 W415，不再报 E102', async () => {
    const outcome = await analyzeFormula('=A1+#SPILL!');
    expect(outcome.diagnostics.map((item) => item.code)).toEqual(['W415']);
    expect(outcome.diagnostics[0].message).toContain('溢出区域');
    expect(outcome.result).not.toBeNull();
  });

  it('=IFERROR(A1,#N/A) 没有 error，只有一条 W415', async () => {
    const outcome = await analyzeFormula('=IFERROR(A1,#N/A)');
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.diagnostics.filter((item) => item.code === 'W415')).toHaveLength(1);
    expect(outcome.result).not.toBeNull();
  });

  it('溢出引用 =SUM(A1#) 行为不变：W409、无 W415', () => {
    const codes = codesOf('=SUM(A1#)');
    expect(codes).toContain('W409');
    expect(codes).not.toContain('W415');
    expect(errorsOf('=SUM(A1#)')).toEqual([]);
  });

  it('字符串里的 #REF! 仍按文本处理', async () => {
    const outcome = await analyzeFormula('="#REF!"');
    expect(outcome.diagnostics).toEqual([]);
    expect(outcome.result).not.toBeNull();
  });

  it('紧跟在引用后面的 # 仍归溢出运算符', () => {
    const result = parseWithDiagnostics('=A1#');
    expect(result.ast?.kind).toBe('reference');
    expect(result.diagnostics.map((item) => item.code)).toContain('W409');
  });
});
