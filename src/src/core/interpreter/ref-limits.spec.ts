import { describe, expect, it } from 'vitest';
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

describe('T2 引用越界校验', () => {
  it('列号超过 XFD 报 E401', () => {
    expect(errorsOf('=ZZZ1')).toEqual(['E401']);
    expect(codesOf('=ZZZ1')).not.toContain('W408');
    const message = parseWithDiagnostics('=ZZZ1').diagnostics[0].message;
    expect(message).toContain('XFD');
    expect(message).toContain('列');
  });

  it('行号超过 1048576 报 E401', () => {
    expect(errorsOf('=A1048577')).toEqual(['E401']);
    expect(parseWithDiagnostics('=A1048577').diagnostics[0].message).toContain('1048576');
  });

  it('行号 0 报 E401', () => {
    expect(errorsOf('=A0')).toEqual(['E401']);
  });

  it('区域终点越界同样报 E401', () => {
    expect(errorsOf('=SUM(A1:A1048577)')).toEqual(['E401']);
    expect(errorsOf('=SUM(A1:ZZZ9)')).toEqual(['E401']);
  });

  it('整行与整列引用也校验上限', () => {
    expect(errorsOf('=SUM(1048577:1048577)')).toEqual(['E401']);
    expect(errorsOf('=SUM(ZZZ:ZZZ)')).toEqual(['E401']);
  });

  it('跨表引用越界同样报 E401', () => {
    expect(errorsOf('=Sheet1!A1048577')).toEqual(['E401']);
  });

  it('合法右下角 XFD1048576 不报任何诊断', () => {
    expect(codesOf('=XFD1048576')).toEqual([]);
    expect(codesOf('=SUM(XFD1048576)')).toEqual([]);
    expect(codesOf('=SUM(A1:A3)')).toEqual([]);
  });

  it('AAAA1 仍按名称处理，只补 W416，不判 error 且仍出解释', async () => {
    const outcome = await analyzeFormula('=AAAA1');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes).toContain('W408');
    expect(codes).toContain('W416');
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.result).not.toBeNull();
  });

  it('越界引用会阻止出解释', async () => {
    const outcome = await analyzeFormula('=A1048577');
    expect(outcome.diagnostics.map((item) => item.code)).toContain('E401');
    expect(outcome.result).toBeNull();
  });
});
