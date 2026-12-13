import { describe, expect, it } from 'vitest';
import type { AstNode } from './ast';
import { parseWithDiagnostics } from './parser';
import { analyzeFormula } from '@/ui/interpreter/analyze';

function codesOf(formula: string): string[] {
  return parseWithDiagnostics(formula).diagnostics.map((item) => item.code);
}

function astOf(formula: string): AstNode {
  const result = parseWithDiagnostics(formula);
  expect(result.ast).not.toBeNull();
  return result.ast as AstNode;
}

describe('L4 跨表区域两端各带表名：W418', () => {
  it('Sheet1!A1:Sheet2!B2 出解释 + 1 条 W418，无 error', async () => {
    const outcome = await analyzeFormula('=SUM(Sheet1!A1:Sheet2!B2)');
    const codes = outcome.diagnostics.map((item) => item.code);
    expect(codes.filter((code) => code === 'W418')).toHaveLength(1);
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(codes).not.toContain('E102');
    expect(outcome.result).not.toBeNull();
    expect(outcome.result?.steps.length ?? 0).toBeGreaterThan(0);
  });

  it('引用原文按原样保留，左右表名都记进 RefParts', () => {
    const ast = astOf('=SUM(Sheet1!A1:Sheet2!B2)');
    expect(ast.kind).toBe('call');
    if (ast.kind !== 'call') {
      return;
    }
    const range = ast.args[0];
    expect(range.kind).toBe('reference');
    if (range.kind !== 'reference') {
      return;
    }
    expect(range.text).toBe('Sheet1!A1:Sheet2!B2');
    expect(range.parts).toMatchObject({
      sheet: 'Sheet1',
      toSheet: 'Sheet2',
      kind: 'cell',
      from: 'A1',
      to: 'B2',
    });
  });

  it('3D 引用与同表区域不回归：既无 error 也无 W418', () => {
    expect(codesOf('=SUM(Sheet1:Sheet3!A1)')).toEqual([]);
    expect(codesOf('=SUM(Sheet1!A1:B2)')).toEqual([]);
    expect(codesOf('=SUM(A1:B2)')).toEqual([]);
  });

  it('带引号表名的两端写法也能解析', async () => {
    const outcome = await analyzeFormula("=SUM('My Sheet'!A1:'My Other'!B2)");
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.diagnostics.map((item) => item.code)).toContain('W418');
  });

  it('右端越界仍然报 E401', () => {
    expect(codesOf('=SUM(Sheet1!A1:Sheet2!B1048577)')).toContain('E401');
  });

  it('右段自己再连用区域：只报 E209，不再附 W418', () => {
    const codes = codesOf('=SUM(Sheet1!A1:Sheet2!B2:C3)');
    expect(codes).toEqual(['E209']);
  });
});

describe('L4 补：两端是外部工作簿的区域', () => {
  it('左右都带工作簿：出解释 + 1 条 W418，无 error', async () => {
    const outcome = await analyzeFormula('=SUM([Book1.xlsx]Sheet1!A1:[Book2.xlsx]Sheet2!B2)');
    expect(outcome.diagnostics.map((item) => item.code)).toEqual(['W418']);
    expect(outcome.diagnostics.filter((item) => item.severity === 'error')).toEqual([]);
    expect(outcome.result?.steps.length ?? 0).toBeGreaterThan(0);
  });

  it('右段带工作簿、左段只有表名：同样判 W418', () => {
    expect(codesOf('=SUM(Sheet1!A1:[Book2.xlsx]Sheet2!B2)')).toEqual(['W418']);
  });

  it('左段带工作簿、右段只有表名：同样判 W418', () => {
    expect(codesOf('=SUM([Book1.xlsx]Sheet1!A1:Sheet2!B2)')).toEqual(['W418']);
  });

  it('省略表名的工作簿引用也认：[Book]!A1:[Book]!B2', () => {
    expect(codesOf('=SUM([Book1.xlsx]!A1:[Book2.xlsx]!B2)')).toEqual(['W418']);
  });

  it('工作簿区域右端越界仍报 E401', () => {
    expect(codesOf('=SUM([Book1.xlsx]Sheet1!A1:[Book2.xlsx]Sheet2!B1048577)')).toEqual(['E401']);
  });

  it('右段再连用区域：只报 E209', () => {
    expect(codesOf('=SUM([Book1.xlsx]Sheet1!A1:[Book2.xlsx]Sheet2!A1:B2)')).toEqual(['E209']);
  });

  it('结构化引用的方括号不被当成工作簿：表名里没有 ! 就不进区域分支', () => {
    expect(codesOf('=SUM(表1[金额])')).toEqual(['W407']);
  });
});