import { describe, expect, it } from 'vitest';
import type { FunctionEntry } from '@/types';
import { checkSemantics } from './checks';
import type { Diagnostic, DiagnosticFix } from './diagnostics';
import { checkFormulaInput } from './validation';
import { parseWithDiagnostics } from './parser';

function applyFix(source: string, fix: DiagnosticFix): string {
  return source.slice(0, fix.start) + fix.text + source.slice(fix.end);
}

function firstFix(list: Diagnostic[]): DiagnosticFix {
  const item = list.find((diagnostic) => diagnostic.fix !== undefined);
  if (item?.fix === undefined) {
    throw new Error('没有可用的修复方案');
  }
  return item.fix;
}

function noErrors(source: string): void {
  const list = parseWithDiagnostics(source).diagnostics;
  expect(list.filter((item) => item.severity === 'error')).toEqual([]);
}

describe('一键修复后必须能重新解析', () => {
  it('E001 补上 =', () => {
    const source = 'SUM(A1:A3)';
    const fixed = applyFix(source, firstFix(checkFormulaInput(source)));
    expect(fixed).toBe('=SUM(A1:A3)');
    noErrors(fixed);
  });

  it('W405 全角等号转半角', () => {
    const source = '＝SUM(A1:A3)';
    const fixed = applyFix(source, firstFix(parseWithDiagnostics(source).diagnostics));
    expect(fixed).toBe('=SUM(A1:A3)');
    noErrors(fixed);
  });

  it('E003 删掉多余的 =', () => {
    const source = '==SUM(A1:A3)';
    const fixed = applyFix(source, firstFix(checkFormulaInput(source)));
    noErrors(fixed);
  });

  it('E201 补上右括号', () => {
    const source = '=SUM(A1:A3';
    const fixed = applyFix(source, firstFix(parseWithDiagnostics(source).diagnostics));
    expect(fixed).toBe('=SUM(A1:A3)');
    noErrors(fixed);
  });

  it('E202 删掉多余的右括号', () => {
    const source = '=SUM(A1:A3))';
    const fixed = applyFix(source, firstFix(parseWithDiagnostics(source).diagnostics));
    expect(fixed).toBe('=SUM(A1:A3)');
    noErrors(fixed);
  });

  it('E101 补上右引号', () => {
    const source = '="abc';
    const fixed = applyFix(source, firstFix(parseWithDiagnostics(source).diagnostics));
    expect(fixed).toBe('="abc"');
    noErrors(fixed);
  });

  it('空参数不再需要修复，只提示 W414', () => {
    const source = '=SUM(,A1)';
    const result = parseWithDiagnostics(source);
    expect(result.diagnostics.map((item) => item.code)).toContain('W414');
    expect(result.diagnostics.every((item) => item.severity === 'warning')).toBe(true);
  });

  it('E102 全角运算符转半角', () => {
    const source = '=1＋2';
    const fixed = applyFix(source, firstFix(parseWithDiagnostics(source).diagnostics));
    expect(fixed).toBe('=1+2');
    noErrors(fixed);
  });
});

describe('语义修复', () => {
  const vlookup = {
    id: 'vlookup',
    enName: 'VLOOKUP',
    zhName: 'VLOOKUP',
    oneLiner: '示例',
    syntax: {
      patternCn: '=VLOOKUP()',
      patternEn: '=VLOOKUP()',
      args: [
        { key: 'a', zh: '甲', en: 'a', required: true, desc: '' },
        { key: 'b', zh: '乙', en: 'b', required: true, desc: '' },
        { key: 'c', zh: '丙', en: 'c', required: true, desc: '' },
        { key: 'd', zh: '丁', en: 'd', required: false, desc: '' },
      ],
    },
  } as unknown as FunctionEntry;

  const entries = new Map([['VLOOKUP', vlookup]]);
  const known = new Set(['VLOOKUP']);

  const analyze = (source: string): Diagnostic[] => {
    const parsed = parseWithDiagnostics(source);
    if (parsed.ast === null) {
      throw new Error('AST 为空');
    }
    return checkSemantics(parsed.ast, { knownFunctions: known, entries, source });
  };

  it('E301 改成建议的函数名后可以解析', () => {
    const source = '=VLOKUP(A1,B1:C9,2)';
    const fixed = applyFix(source, firstFix(analyze(source)));
    expect(fixed).toBe('=VLOOKUP(A1,B1:C9,2)');
    noErrors(fixed);
  });

  it('W401 补上 ,0 后变成四个参数', () => {
    const source = '=VLOOKUP(A1,B1:C9,2)';
    const fixed = applyFix(source, firstFix(analyze(source)));
    expect(fixed).toBe('=VLOOKUP(A1,B1:C9,2,0)');
    noErrors(fixed);
  });
});

describe('W405 全角标点：保留警告 + 一键修复', () => {
  const applyAll = (source: string, fixes: DiagnosticFix[]): string =>
    fixes.reduce((current, fix) => applyFix(current, fix), source);

  const fixesOf = (source: string): DiagnosticFix[] =>
    parseWithDiagnostics(source)
      .diagnostics.filter((item) => item.code === 'W405')
      .map((item) => {
        if (item.fix === undefined) {
          throw new Error('W405 缺少一键修复');
        }
        return item.fix;
      });

  it('全角括号与逗号：3 条警告，逐条修复后诊断全部消失', () => {
    const source = '=SUM（1，2）';
    const list = parseWithDiagnostics(source).diagnostics;
    const warnings = list.filter((item) => item.code === 'W405');
    expect(warnings).toHaveLength(3);
    for (const warning of warnings) {
      expect(warning.severity).toBe('warning');
      expect(warning.message).toContain('Excel 不接受');
      expect(warning.message).toContain('换成半角');
    }
    const fixed = applyAll(source, fixesOf(source));
    expect(fixed).toBe('=SUM(1,2)');
    expect(parseWithDiagnostics(fixed).diagnostics).toEqual([]);
  });

  it('中文逗号：一条警告，修复后诊断消失', () => {
    const source = '=SUM(1,2，3)';
    expect(fixesOf(source)).toHaveLength(1);
    const fixed = applyAll(source, fixesOf(source));
    expect(fixed).toBe('=SUM(1,2,3)');
    expect(parseWithDiagnostics(fixed).diagnostics).toEqual([]);
  });

  it('全角等号：一条警告，修复后可以正常解析', () => {
    const source = '＝SUM(A1)';
    expect(fixesOf(source)).toHaveLength(1);
    const fixed = applyAll(source, fixesOf(source));
    expect(fixed).toBe('=SUM(A1)');
    expect(parseWithDiagnostics(fixed).diagnostics).toEqual([]);
  });
});
