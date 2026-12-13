/** 公式解析的 AST 定义。所有节点都带字符区间，用于原文与图节点双向定位。 */

export type BinaryOperator =
  | '+'
  | '-'
  | '*'
  | '/'
  | '^'
  | '&'
  | '='
  | '<>'
  | '<'
  | '>'
  | '<='
  | '>=';

export type UnaryOperator = '-' | '+' | '%';

export interface SourceRange {
  /** 在原始公式串中的起始下标（含） */
  start: number;
  /** 在原始公式串中的结束下标（不含） */
  end: number;
}

/** 引用拆解结果。text 保留原文切片，parts 供解释、结构树与语义检查使用。 */
export interface RefParts {
  /** 工作表名，已去掉引号并反转义 */
  sheet?: string;
  sheetKind?: 'normal' | 'quoted' | '3d' | 'external';
  /** 起始地址，如 A1 / $A$1 / A / 1 */
  from: string;
  /** 区域终点；缺省表示单格 / 单列 / 单行 */
  to?: string;
  kind: 'cell' | 'column' | 'row' | 'structured';
  /** 结构化引用：表名、列名、特殊项（@ / #All 等） */
  table?: { name: string; column?: string; special?: string };
  /** A1# 溢出引用 */
  spill?: boolean;
  /** @A1 隐式交集 */
  implicit?: boolean;
  /** 引用问题：行列越界、或区域运算符连用 */
  invalid?: 'column' | 'row' | 'range-op';
  /** 跨表区域右端的表名：Sheet1!A1:Sheet2!B2 里的 Sheet2 */
  toSheet?: string;
}

/** Excel 的错误值字面量；与溢出运算符 A1# 的 # 是两回事 */
export type ErrorValueCode =
  | 'NULL'
  | 'DIV0'
  | 'VALUE'
  | 'REF'
  | 'NAME'
  | 'NUM'
  | 'NA'
  | 'GETTING_DATA'
  | 'SPILL'
  | 'CALC'
  | 'FIELD'
  | 'BLOCKED'
  | 'UNKNOWN'
  | 'CONNECT'
  | 'BUSY'
  | 'PYTHON';

export type AstNode =
  | ({ kind: 'number'; value: number } & SourceRange)
  | ({ kind: 'string'; value: string } & SourceRange)
  | ({ kind: 'boolean'; value: boolean } & SourceRange)
  | ({ kind: 'errorValue'; code: ErrorValueCode; text: string } & SourceRange)
  | ({ kind: 'reference'; text: string; parts?: RefParts } & SourceRange)
  | ({ kind: 'name'; text: string } & SourceRange)
  | ({ kind: 'array'; rows: AstNode[][] } & SourceRange)
  | ({ kind: 'missing' } & SourceRange)
  | ({ kind: 'union'; items: AstNode[] } & SourceRange)
  | ({ kind: 'intersection'; left: AstNode; right: AstNode } & SourceRange)
  | ({ kind: 'invoke'; callee: AstNode; args: AstNode[] } & SourceRange)
  | ({ kind: 'unary'; op: UnaryOperator; operand: AstNode } & SourceRange)
  | ({ kind: 'binary'; op: BinaryOperator; left: AstNode; right: AstNode } & SourceRange)
  | ({ kind: 'call'; name: string; args: AstNode[]; rawName?: string } & SourceRange);

export type TokenType =
  | 'number'
  | 'string'
  | 'reference'
  | 'name'
  | 'errorValue'
  | 'operator'
  | 'leftParen'
  | 'rightParen'
  | 'leftBrace'
  | 'rightBrace'
  | 'comma'
  | 'semicolon';

export interface Token {
  type: TokenType;
  /** 词法层面的原始文本；数字在语法阶段再转成 number */
  text: string;
  start: number;
  end: number;
}
