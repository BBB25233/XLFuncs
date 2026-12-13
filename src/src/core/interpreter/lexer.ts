import type { ErrorValueCode, Token } from './ast';
import { createDiagnostic, sortDiagnostics, type Diagnostic } from './diagnostics';
import { FormulaParseError } from './errors';

/**
 * Excel 的错误值字面量。按长度从长到短排列，保证 #NAME? 不会被 #N/A 之类抢先切开。
 * 前 8 个是经典错误值，后 8 个来自 Excel 365/2021 的动态数组与联机数据。
 */
const ERROR_VALUES: ReadonlyArray<{ text: string; code: ErrorValueCode }> = [
  { text: '#GETTING_DATA', code: 'GETTING_DATA' },
  { text: '#BLOCKED!', code: 'BLOCKED' },
  { text: '#CONNECT!', code: 'CONNECT' },
  { text: '#UNKNOWN!', code: 'UNKNOWN' },
  { text: '#PYTHON!', code: 'PYTHON' },
  { text: '#DIV/0!', code: 'DIV0' },
  { text: '#VALUE!', code: 'VALUE' },
  { text: '#SPILL!', code: 'SPILL' },
  { text: '#FIELD!', code: 'FIELD' },
  { text: '#NAME?', code: 'NAME' },
  { text: '#NULL!', code: 'NULL' },
  { text: '#CALC!', code: 'CALC' },
  { text: '#BUSY!', code: 'BUSY' },
  { text: '#REF!', code: 'REF' },
  { text: '#NUM!', code: 'NUM' },
  { text: '#N/A', code: 'NA' },
];

/** 当前位置能否匹配一个错误值（大小写不敏感，返回规范写法） */
function matchErrorValue(start: number, source: string): { text: string; code: ErrorValueCode } | null {
  for (const item of ERROR_VALUES) {
    if (source.slice(start, start + item.text.length).toUpperCase() === item.text) {
      return item;
    }
  }
  return null;
}

/** 由错误值原文（任意大小写）取语义码；语法层用 */
export function errorValueOf(text: string): ErrorValueCode | null {
  const upper = text.toUpperCase();
  const hit = ERROR_VALUES.find((item) => item.text === upper);
  return hit === undefined ? null : hit.code;
}

/** 常见的全角符号 → 半角，用于给出「一键替换」建议 */
const FULLWIDTH_ASCII: Record<string, string> = {
  '（': '(',
  '）': ')',
  '，': ',',
  '；': ';',
  '：': ':',
  '＋': '+',
  '－': '-',
  '＊': '*',
  '／': '/',
  '％': '%',
  '＆': '&',
  '＜': '<',
  '＞': '>',
  '＝': '=',
};

export interface ScanResult {
  tokens: Token[];
  diagnostics: Diagnostic[];
}

const WORD_START = /[A-Za-z_\u4e00-\u9fa5]/;
const WORD_CHAR = /[A-Za-z0-9_.\u4e00-\u9fa5]/;
const CELL_BODY = /^\$?[A-Za-z]{1,3}\$?\d+(?:\s*:\s*\$?[A-Za-z]{1,3}\$?\d+)?/;
const COLUMN_BODY = /^\$?[A-Za-z]{1,3}\s*:\s*\$?[A-Za-z]{1,3}/;
const ROW_BODY = /^\$?\d+\s*:\s*\$?\d+/;

function readWord(source: string, start: number): number {
  let cursor = start;
  while (cursor < source.length && WORD_CHAR.test(source[cursor])) {
    cursor += 1;
  }
  return cursor;
}

/** 从 start 起匹配一个引用主体（单元格 / 整列 / 整行），返回结束位置 */
function matchBody(source: string, start: number): number | null {
  const rest = source.slice(start);
  const cell = rest.match(CELL_BODY);
  if (cell !== null) {
    const next = source[start + cell[0].length];
    // BIN2DEC / LOG10 这类函数名也长得像单元格；后面紧跟字母或左括号时按函数名处理
    if (
      next === undefined ||
      (next !== '(' && !/[A-Za-z0-9_\u4e00-\u9fa5$]/.test(next))
    ) {
      return start + cell[0].length;
    }
  }
  const column = rest.match(COLUMN_BODY);
  if (column !== null) {
    return start + column[0].length;
  }
  const row = rest.match(ROW_BODY);
  if (row !== null) {
    return start + row[0].length;
  }
  return null;
}

/**
 * 引用后面继续跟「:段」时把整条链吃下来（A1:B2:C3、A1:Sheet2!B2），
 * 交给 refs.ts 判「连用」或「右端带表名」。返回新的结束位置。
 */
function extendChain(source: string, end: number): number {
  let cursor = end;
  for (;;) {
    if (source[cursor] !== ':') {
      return cursor;
    }
    const body = matchBody(source, cursor + 1);
    if (body !== null) {
      cursor = body;
      continue;
    }
    const wordEnd = readWord(source, cursor + 1);
    if (wordEnd > cursor + 1 && source[wordEnd] === '!') {
      const tail = matchBody(source, wordEnd + 1);
      if (tail !== null) {
        cursor = tail;
        continue;
      }
    }
    // 右端是带引号的表名：A1:'My Other'!B2
    if (source[cursor + 1] === "'") {
      let quoteEnd = cursor + 2;
      let closed = false;
      while (quoteEnd < source.length) {
        if (source[quoteEnd] === "'") {
          if (source[quoteEnd + 1] === "'") {
            quoteEnd += 2;
            continue;
          }
          closed = true;
          quoteEnd += 1;
          break;
        }
        quoteEnd += 1;
      }
      if (closed && source[quoteEnd] === '!') {
        const tail = matchBody(source, quoteEnd + 1);
        if (tail !== null) {
          cursor = tail;
          continue;
        }
      }
    }
    // 右端是外部工作簿：[Book2.xlsx]Sheet2!B2 或 [Book2.xlsx]!B2
    if (source[cursor + 1] === '[') {
      const close = bracketEnd(source, cursor + 1);
      if (close !== null) {
        if (source[close] === '!') {
          const tail = matchBody(source, close + 1);
          if (tail !== null) {
            cursor = tail;
            continue;
          }
        }
        const insideEnd = readWord(source, close);
        if (insideEnd > close && source[insideEnd] === '!') {
          const tail = matchBody(source, insideEnd + 1);
          if (tail !== null) {
            cursor = tail;
            continue;
          }
        }
      }
    }
    return cursor;
  }
}

/** 从 [ 起找到配对的 ]，支持 Excel 结构化引用的嵌套方括号 */
function bracketEnd(source: string, start: number): number | null {
  let depth = 0;
  for (let cursor = start; cursor < source.length; cursor += 1) {
    if (source[cursor] === '[') {
      depth += 1;
    } else if (source[cursor] === ']') {
      depth -= 1;
      if (depth === 0) {
        return cursor + 1;
      }
    }
  }
  return null;
}

interface ReferenceMatch {
  end: number;
  text: string;
}

/**
 * 识别一段「引用」原文：普通引用、跨表、3D、外部工作簿、结构化、动态数组。
 * 返回 null 表示当前位置不是引用；调用方再尝试名称 / 函数名。
 */
function matchReference(source: string, start: number): ReferenceMatch | null {
  const first = source[start];
  if (first === undefined) {
    return null;
  }

  // @A1:A3 / @表1[列]
  if (first === '@') {
    const inner = matchReference(source, start + 1);
    if (inner === null) {
      return null;
    }
    return { end: inner.end, text: source.slice(start, inner.end) };
  }

  // 'My Sheet'!A1，内部 '' 代表一个单引号
  if (first === "'") {
    let cursor = start + 1;
    let closed = false;
    while (cursor < source.length) {
      if (source[cursor] === "'") {
        if (source[cursor + 1] === "'") {
          cursor += 2;
          continue;
        }
        closed = true;
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    if (!closed || source[cursor] !== '!') {
      return null;
    }
    const bodyEnd = matchBody(source, cursor + 1);
    if (bodyEnd === null) {
      return null;
    }
    const end = extendChain(source, bodyEnd);
    return { end, text: source.slice(start, end) };
  }

  // [Book1.xlsx]Sheet1!A1 或 [@金额] / [金额]
  if (first === '[') {
    const close = bracketEnd(source, start);
    if (close === null) {
      return null;
    }
    if (source[close] === '!') {
      const bodyEnd = matchBody(source, close + 1);
      if (bodyEnd !== null) {
        const end = extendChain(source, bodyEnd);
        return { end, text: source.slice(start, end) };
      }
    }
    const sheetEnd = readWord(source, close);
    if (sheetEnd > close && source[sheetEnd] === '!') {
      const bodyEnd = matchBody(source, sheetEnd + 1);
      if (bodyEnd !== null) {
        const end = extendChain(source, bodyEnd);
        return { end, text: source.slice(start, end) };
      }
    }
    return { end: close, text: source.slice(start, close) };
  }

  // 整行 1:1 / $1:$1
  if (/[0-9$]/.test(first)) {
    const row = source.slice(start).match(ROW_BODY);
    if (row !== null) {
      return { end: start + row[0].length, text: row[0] };
    }
  }

  // 普通引用 A1 / A:A / A1:B2 / $A$1
  const plain = matchBody(source, start);
  if (plain !== null && (WORD_START.test(first) || first === '$')) {
    let end = extendChain(source, plain);
    if (source[end] === '#') {
      end += 1;
    }
    return { end, text: source.slice(start, end) };
  }

  if (!WORD_START.test(first) && first !== '$') {
    return null;
  }

  // 名称 / 函数名 / 表名前缀 / 结构化引用
  const wordEnd = readWord(source, start);
  if (wordEnd === start) {
    return null;
  }

  // 表1[金额] / 表1[@金额] / 表1[[#All],[列]]
  if (source[wordEnd] === '[') {
    const close = bracketEnd(source, wordEnd);
    if (close === null) {
      return null;
    }
    return { end: close, text: source.slice(start, close) };
  }

  // Sheet1!A1
  if (source[wordEnd] === '!') {
    const bodyEnd = matchBody(source, wordEnd + 1);
    if (bodyEnd === null) {
      return null;
    }
    const end = extendChain(source, bodyEnd);
    return { end, text: source.slice(start, end) };
  }

  // Sheet1:Sheet3!A1：冒号在 ! 之前，归 3D 引用
  if (source[wordEnd] === ':') {
    const secondStart = wordEnd + 1;
    const secondEnd = readWord(source, secondStart);
    if (secondEnd > secondStart && source[secondEnd] === '!') {
      const bodyEnd = matchBody(source, secondEnd + 1);
      if (bodyEnd === null) {
        return null;
      }
      const end = extendChain(source, bodyEnd);
      return { end, text: source.slice(start, end) };
    }
  }

  return null;
}

/**
 * 宽容扫描：遇到问题记录诊断并尽量继续，绝不抛错。
 * 供诊断链路使用；需要「出错即停」的调用方请用 tokenize。
 *
 * 顺序很重要：先试字符串与引用，再试函数名。
 */
export function scanTokens(source: string): ScanResult {
  const tokens: Token[] = [];
  const diagnostics: Diagnostic[] = [];
  let index = 0;
  const length = source.length;
  let newlineReported = false;

  while (index < length) {
    const raw = source[index];

    if (raw === '　' || raw === ' ' || raw === '\t') {
      index += 1;
      continue;
    }

    if (raw === '\n' || raw === '\r') {
      if (!newlineReported) {
        diagnostics.push(
          createDiagnostic('W412', {
            start: index,
            end: index + 1,
            message: '公式里有换行，已按空白处理',
          }),
        );
        newlineReported = true;
      }
      index += 1;
      continue;
    }

    const mapped = FULLWIDTH_ASCII[raw];
    const char = mapped ?? raw;

    if (mapped !== undefined) {
      diagnostics.push(
        createDiagnostic('W405', {
          start: index,
          end: index + 1,
          message: `这里用了全角符号「${raw}」，Excel 不接受；点这里换成半角「${mapped}」`,
          fix: { label: `改成 ${mapped}`, start: index, end: index + 1, text: mapped },
        }),
      );
    }

    const start = index;

    if (char === '"') {
      index += 1;
      let value = '';
      let closed = false;
      while (index < length) {
        if (source[index] === '"') {
          if (source[index + 1] === '"') {
            value += '"';
            index += 2;
            continue;
          }
          index += 1;
          closed = true;
          break;
        }
        value += source[index];
        index += 1;
      }
      if (!closed) {
        diagnostics.push(
          createDiagnostic('E101', {
            start,
            end: index,
            fix: { label: '补上 "', start: index, end: index, text: '"' },
          }),
        );
      }
      tokens.push({ type: 'string', text: value, start, end: index });
      continue;
    }

    // 错误值字面量（#REF! 等）：必须在引用识别之后仍有独立的 # 才走到这里，
    // A1# 的 # 已在引用分支内被吃掉。
    if (char === '#') {
      const errorValue = matchErrorValue(index, source);
      if (errorValue !== null) {
        tokens.push({
          type: 'errorValue',
          text: errorValue.text,
          start,
          end: index + errorValue.text.length,
        });
        index += errorValue.text.length;
        continue;
      }
    }

    if (/[0-9]/.test(char)) {
      // 整行引用 1:1 必须在数字之前识别，否则会切成「数字 + 冒号」
      const row = matchReference(source, index);
      if (row !== null && row.text.includes(':')) {
        tokens.push({ type: 'reference', text: row.text, start, end: row.end });
        index = row.end;
        continue;
      }
    }

    if (/[0-9]/.test(char) || (char === '.' && /[0-9]/.test(source[index + 1] ?? ''))) {
      let cursor = index;
      while (cursor < length && /[0-9.]/.test(source[cursor])) {
        cursor += 1;
      }
      if (
        cursor < length &&
        (source[cursor] === 'e' || source[cursor] === 'E') &&
        (/[0-9]/.test(source[cursor + 1] ?? '') ||
          ((source[cursor + 1] === '+' || source[cursor + 1] === '-') &&
            /[0-9]/.test(source[cursor + 2] ?? '')))
      ) {
        cursor += 1;
        if (source[cursor] === '+' || source[cursor] === '-') {
          cursor += 1;
        }
        while (cursor < length && /[0-9]/.test(source[cursor])) {
          cursor += 1;
        }
      }
      const text = source.slice(index, cursor);
      if ((text.match(/\./g) ?? []).length > 1) {
        diagnostics.push(
          createDiagnostic('E103', {
            start,
            end: cursor,
            message: `数字写法有误：${text}`,
          }),
        );
      }
      tokens.push({ type: 'number', text, start, end: cursor });
      index = cursor;
      continue;
    }

    if (char === "'") {
      const reference = matchReference(source, index);
      if (reference !== null) {
        tokens.push({ type: 'reference', text: reference.text, start, end: reference.end });
        index = reference.end;
        continue;
      }
      diagnostics.push(
        createDiagnostic('E207', {
          start,
          end: Math.min(index + 1, length),
          message: '单引号表名没有闭合',
        }),
      );
      index += 1;
      continue;
    }

    if (WORD_START.test(char) || char === '$' || char === '@' || char === '[') {
      const reference = matchReference(source, index);
      if (reference !== null) {
        tokens.push({ type: 'reference', text: reference.text, start, end: reference.end });
        index = reference.end;
        continue;
      }

      const wordEnd = readWord(source, index);
      if (wordEnd > index) {
        const text = source.slice(index, wordEnd);
        tokens.push({ type: 'name', text, start, end: index + text.length });
        index += text.length;
        continue;
      }

      diagnostics.push(
        createDiagnostic('E102', { start, message: `无法识别的符号「${char}」` }),
      );
      index += 1;
      continue;
    }

    const pair = source.slice(index, index + 2);
    if (pair === '<=' || pair === '>=' || pair === '<>') {
      tokens.push({ type: 'operator', text: pair, start, end: index + 2 });
      index += 2;
      continue;
    }

    if ('+-*/^&=<>%'.includes(char)) {
      tokens.push({ type: 'operator', text: char, start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === '(') {
      tokens.push({ type: 'leftParen', text: '(', start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === ')') {
      tokens.push({ type: 'rightParen', text: ')', start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === '{') {
      tokens.push({ type: 'leftBrace', text: '{', start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === '}') {
      tokens.push({ type: 'rightBrace', text: '}', start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === ',' || char === '，') {
      tokens.push({ type: 'comma', text: ',', start, end: index + 1 });
      index += 1;
      continue;
    }

    if (char === ';' || char === '；') {
      tokens.push({ type: 'semicolon', text: ';', start, end: index + 1 });
      index += 1;
      continue;
    }

    diagnostics.push(createDiagnostic('E102', { start, message: `无法识别的字符「${raw}」` }));
    index += 1;
  }

  return { tokens, diagnostics: sortDiagnostics(diagnostics) };
}

/**
 * 严格切词：保留原有契约——遇到第一个错误即抛 FormulaParseError。
 * 既有调用方与单测都依赖这一行为。
 */
export function tokenize(source: string): Token[] {
  const { tokens, diagnostics } = scanTokens(source);
  const first = diagnostics.find((item) => item.severity === 'error');
  if (first !== undefined) {
    throw new FormulaParseError(first.message, first.start);
  }
  return tokens;
}
