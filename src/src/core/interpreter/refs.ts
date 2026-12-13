import type { RefParts } from './ast';

const CELL_RE = /^\$?[A-Za-z]{1,3}\$?\d+(?::\$?[A-Za-z]{1,3}\$?\d+)?$/;
const COLUMN_RE = /^\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}$/;
const ROW_RE = /^\$?\d+:\$?\d+$/;

/** Excel 的硬上限：16384 列（XFD）、1048576 行 */
const MAX_COLUMN = 16384;
const MAX_ROW = 1048576;

function compactRange(text: string): string {
  return text.replace(/\s*:\s*/g, ':');
}

function stripDollar(text: string): string {
  return text.replace(/\$/g, '');
}

/** 去掉表名两侧的单引号，并把内部 '' 还原成一个 ' */
function unquoteSheet(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/** 列字母 → 序号，A=1、XFD=16384；超出即越界 */
function columnIndex(letters: string): number {
  let index = 0;
  for (const char of stripDollar(letters).toUpperCase()) {
    index = index * 26 + (char.charCodeAt(0) - 'A'.charCodeAt(0) + 1);
  }
  return index;
}

function validateCell(text: string): 'column' | 'row' | null {
  const match = stripDollar(text).match(/^([A-Za-z]{1,3})(\d+)$/);
  if (match === null) {
    return null;
  }
  if (columnIndex(match[1]) > MAX_COLUMN) {
    return 'column';
  }
  const row = Number(match[2]);
  if (row < 1 || row > MAX_ROW) {
    return 'row';
  }
  return null;
}

function validateColumn(text: string): 'column' | null {
  return columnIndex(text) > MAX_COLUMN ? 'column' : null;
}

function validateRow(text: string): 'row' | null {
  const row = Number(stripDollar(text));
  return row < 1 || row > MAX_ROW ? 'row' : null;
}

function structuredParts(body: string, name: string): RefParts {
  const inner = body.slice(name.length);
  const segments = Array.from(inner.matchAll(/\[([^[\]]*)\]/g)).map((match) => match[1].trim());
  let special: string | undefined;
  let column: string | undefined;

  for (const segment of segments) {
    if (segment.startsWith('@')) {
      special = '@';
      const rest = segment.slice(1).trim();
      if (rest !== '') {
        column = rest;
      }
      continue;
    }
    if (segment.startsWith('#')) {
      special = segment;
      continue;
    }
    if (segment !== '' && !segment.startsWith('[')) {
      column = segment;
    }
  }

  return {
    kind: 'structured',
    from: body,
    table: { name, column, special },
  };
}

/**
 * 把一段「引用原文」拆成结构化信息。
 *
 * 支持：
 * - 普通单格 / 区域：A1、$A$1、A1:B2、A:A、1:1
 * - 跨表：Sheet1!A1、'My Sheet'!A1、Sheet1:Sheet3!A1
 * - 外部工作簿：[Book1.xlsx]Sheet1!A1
 * - 结构化：表1[金额]、[@金额]、表1[[#All],[列]]
 * - 动态数组：A1#、@A1:A3
 */
export function parseReference(text: string): RefParts | null {
  let raw = text.trim();
  if (raw === '') {
    return null;
  }

  let implicit = false;
  let spill = false;

  if (raw.startsWith('@')) {
    implicit = true;
    raw = raw.slice(1).trim();
  }
  if (raw.endsWith('#')) {
    spill = true;
    raw = raw.slice(0, -1).trim();
  }

  let sheet: string | undefined;
  let sheetKind: RefParts['sheetKind'];
  let body = raw;

  if (raw.startsWith("'")) {
    let cursor = 1;
    let name = '';
    let closed = false;
    while (cursor < raw.length) {
      if (raw[cursor] === "'") {
        if (raw[cursor + 1] === "'") {
          name += "'";
          cursor += 2;
          continue;
        }
        closed = true;
        cursor += 1;
        break;
      }
      name += raw[cursor];
      cursor += 1;
    }
    if (!closed || raw[cursor] !== '!') {
      return null;
    }
    sheet = name;
    sheetKind = name.includes(':') ? '3d' : 'quoted';
    body = raw.slice(cursor + 1).trim();
  } else if (raw.startsWith('[')) {
    const close = raw.indexOf(']');
    if (close < 0) {
      return null;
    }
    const after = raw.slice(close + 1);
    const bang = after.indexOf('!');
    if (bang >= 0) {
      sheet = raw.slice(0, close + 1 + bang);
      sheetKind = 'external';
      body = after.slice(bang + 1).trim();
    }
  } else {
    const bang = raw.indexOf('!');
    if (bang >= 0) {
      const prefix = raw.slice(0, bang);
      sheet = prefix;
      sheetKind = prefix.includes(':') ? '3d' : 'normal';
      body = raw.slice(bang + 1).trim();
    }
  }

  body = compactRange(body);
  if (body === '') {
    return null;
  }

  const base: RefParts = {
    from: body,
    kind: 'cell',
  };
  if (sheet !== undefined) {
    base.sheet = sheet;
    base.sheetKind = sheetKind;
  }
  if (spill) {
    base.spill = true;
  }
  if (implicit) {
    base.implicit = true;
  }

  // 跨表区域右端自带表名：Sheet1!A1:Sheet2!B2（左表已在上面剥掉，这里是 A1:Sheet2!B2）
  // 必须放在结构化引用判断之前：右端可能是 [Book2.xlsx]Sheet2!B2，那个 [ 不是表名
  const colon = body.indexOf(':');
  if (colon > 0) {
    const right = body.slice(colon + 1);
    const bang = right.indexOf('!');
    if (bang > 0) {
      const toSheet = unquoteSheet(right.slice(0, bang));
      const toBody = right.slice(bang + 1).trim();
      const fromBody = body.slice(0, colon).trim();
      // 右段自己又是一条连用区域（Sheet1!A1:Sheet2!B2:C3）：按连用处理
      if (toBody.includes(':')) {
        return { ...base, kind: 'cell', from: fromBody, to: toBody, toSheet, invalid: 'range-op' };
      }
      const invalid = validateCell(fromBody) ?? validateCell(toBody);
      const parts: RefParts = { ...base, kind: 'cell', from: fromBody, to: toBody, toSheet };
      if (invalid !== null) {
        parts.invalid = invalid;
      }
      return parts;
    }
  }

  const bracket = body.indexOf('[');
  if (bracket >= 0) {
    const tableName = body.slice(0, bracket).trim();
    return { ...base, ...structuredParts(body, tableName) };
  }

  // 区域运算符连用：A1:B2:C3（Excel 也不接受）
  const segments = body.split(':');
  if (segments.length > 2) {
    const from = segments[0].trim();
    const to = segments[segments.length - 1].trim();
    const parts: RefParts = { ...base, kind: 'cell', from, to, invalid: 'range-op' };
    return parts;
  }

  if (ROW_RE.test(body)) {
    const [from, to] = body.split(':');
    const invalid = validateRow(from) ?? validateRow(to);
    return invalid === null
      ? { ...base, kind: 'row' }
      : { ...base, kind: 'row', invalid };
  }
  if (COLUMN_RE.test(body)) {
    const [from, to] = body.split(':');
    const invalid = validateColumn(from) ?? validateColumn(to ?? '');
    return invalid === null
      ? { ...base, kind: 'column' }
      : { ...base, kind: 'column', invalid };
  }
  if (CELL_RE.test(body)) {
    const [from, to] = body.split(':');
    const invalid = validateCell(from) ?? (to === undefined ? null : validateCell(to));
    return invalid === null
      ? { ...base, kind: 'cell', from, to }
      : { ...base, kind: 'cell', from, to, invalid };
  }

  return null;
}
