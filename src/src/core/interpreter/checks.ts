import type { AstNode, ErrorValueCode } from './ast';
import { createDiagnostic, sortDiagnostics, type Diagnostic, type DiagnosticFix } from './diagnostics';
import type { EntryMap } from './model';
import { suggestFunctionName } from './suggest';

type CallNode = Extract<AstNode, { kind: 'call' }>;

/** 错误值的成因，用于把 W415 说成人话 */
const ERROR_VALUE_CAUSE: Record<ErrorValueCode, string> = {
  NULL: '引用的两个区域没有交集',
  DIV0: '除数为 0',
  VALUE: '参数类型不匹配',
  REF: '来源单元格或区域已失效',
  NAME: '名称或函数名不存在',
  NUM: '数值超出可表示范围',
  NA: '找不到匹配值',
  GETTING_DATA: '数据还没取回来',
  SPILL: '溢出区域被其他内容挡住',
  CALC: '计算引擎报错，例如空数组或循环引用',
  FIELD: '引用的字段不存在',
  BLOCKED: '链接被阻止，内容暂时读不到',
  UNKNOWN: '遇到未知的数据类型',
  CONNECT: '数据源连接失败',
  BUSY: '数据暂时不可用，稍后重试',
  PYTHON: 'Python 计算出错',
};

export interface SemanticCheckOptions {
  /** 目录里全部函数名（大写），用于区分「不存在」与「存在但没加载到释义」 */
  knownFunctions: ReadonlySet<string>;
  /** 本次公式涉及到的条目 */
  entries: EntryMap;
  /** 原始公式文本；提供后才能为「补上 ,0」这类插入式修复定位 */
  source?: string;
}

const WHOLE_COLUMN = /^\$?[A-Z]{1,3}:\$?[A-Z]{1,3}$/;

/** 四个以上列字母 + 行号：像引用，但列号已超出 Excel 上限，只能按名称处理 */
const LOOKS_LIKE_OVERFLOW_REF = /^[A-Za-z]{4,}\d+$/;

/**
 * 语义检查：只看函数调用是否说得通，不计算、不联网。
 * 返回的诊断可与词法/语法诊断合并展示。
 */
export function checkSemantics(ast: AstNode, options: SemanticCheckOptions): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const candidates = Array.from(options.knownFunctions);

  const checkCall = (node: CallNode): void => {
    const range = { start: node.start, end: node.start + node.name.length };
    const entry = options.entries.get(node.name);

    if (entry === undefined) {
      if (!options.knownFunctions.has(node.name)) {
        // 短名字的编辑距离天然接近（IFNA 与 ISNA 只差 1），不足以判定拼写错误；
        // 只在名字足够长时给「是否想用 X」的硬错误，其余降级为「未收录」提示。
        const suggestion =
          node.name.length >= 5 ? suggestFunctionName(node.name, candidates) : null;
        // 只有「像某个已知函数的错拼」才算错误；完全不像的，很可能是我们没收录的真实函数，
        // 例如 EXP / LN / IFNA，判成错误会造成大量误报。
        if (suggestion !== null) {
          diagnostics.push(
            createDiagnostic('E301', {
              ...range,
              message: `没有这个函数「${node.name}」，是否想用 ${suggestion}？`,
              fix: {
                label: `改成 ${suggestion}`,
                start: range.start,
                end: range.end,
                text: suggestion,
              },
            }),
          );
        } else {
          diagnostics.push(
            createDiagnostic('W403', {
              ...range,
              message: `「${node.name}」不在收录范围内，仅按结构解释`,
            }),
          );
        }
      } else {
        diagnostics.push(createDiagnostic('W403', range));
      }
      return;
    }

    const declared = entry.syntax.args;
    const required = declared.filter((arg) => arg.required).length;
    const variadic =
      entry.syntax.patternEn.includes('...') || entry.syntax.patternCn.includes('…');

    if (node.args.length < required) {
      diagnostics.push(
        createDiagnostic('E302', {
          ...range,
          message: `「${node.name}」至少需要 ${required} 个参数，这里给了 ${node.args.length} 个`,
        }),
      );
    } else if (!variadic && node.args.length > declared.length) {
      diagnostics.push(
        createDiagnostic('W301', {
          ...range,
          message: `「${node.name}」最多接受 ${declared.length} 个参数，这里给了 ${node.args.length} 个`,
        }),
      );
    }

    if (node.name === 'VLOOKUP') {
      if (node.args.length === 3) {
        const source = options.source;
        let fix: DiagnosticFix | undefined;
        if (source !== undefined) {
          const close = source.lastIndexOf(')', node.end);
          const at = close >= node.start ? close : node.end;
          fix = { label: '补上 ,0', start: at, end: at, text: ',0' };
        }
        diagnostics.push(createDiagnostic('W401', { ...range, fix }));
      }
      const table = node.args[1];
      const matchMode = node.args[3];
      const exactMatch =
        matchMode !== undefined &&
        ((matchMode.kind === 'number' && matchMode.value === 0) ||
          (matchMode.kind === 'boolean' && matchMode.value === false));

      // 只有「近似匹配 + 整列引用」才同时存在排序与表头误命中的风险；
      // 精确匹配用整列只是写法不严谨，不值得告警。
      if (
        !exactMatch &&
        table !== undefined &&
        table.kind === 'reference' &&
        WHOLE_COLUMN.test(table.text)
      ) {
        diagnostics.push(
          createDiagnostic('W402', {
            start: table.start,
            end: table.end,
            message: '整列引用包含表头行，近似匹配时可能误命中',
          }),
        );
      }
    }
  };

  const visit = (node: AstNode): void => {
    switch (node.kind) {
      case 'errorValue':
        diagnostics.push(
          createDiagnostic('W415', {
            start: node.start,
            end: node.end,
            message: `公式引用了错误值 ${node.text}（${ERROR_VALUE_CAUSE[node.code]}），整条公式的结果也会是这个错误`,
          }),
        );
        break;
      case 'call':
        checkCall(node);
        node.args.forEach(visit);
        break;
      case 'name': {
        const start = node.start;
        const end = node.end;
        if (/^[0-9]/.test(node.text)) {
          diagnostics.push(
            createDiagnostic('E402', {
              start,
              end,
              message: `名称不能以数字开头：「${node.text}」`,
            }),
          );
        } else if (node.text.length > 255) {
          diagnostics.push(
            createDiagnostic('E402', {
              start,
              end,
              message: `名称最长 255 个字符，这里是 ${node.text.length} 个`,
            }),
          );
        } else if (LOOKS_LIKE_OVERFLOW_REF.test(node.text)) {
          diagnostics.push(
            createDiagnostic('W416', {
              start,
              end,
              message: `「${node.text}」看起来像引用，但列号超出 Excel 上限（最大 XFD），已按名称处理`,
            }),
          );
        }
        break;
      }
      case 'binary':
        visit(node.left);
        visit(node.right);
        break;
      case 'unary':
        visit(node.operand);
        break;
      case 'array':
        node.rows.forEach((row) => row.forEach(visit));
        break;
      case 'union':
        node.items.forEach(visit);
        break;
      case 'intersection':
        // Excel 的名称里不能有空格；两个名称仅以空白相邻，多半是把一个名称写成了两个词
        if (node.left.kind === 'name' && node.right.kind === 'name') {
          diagnostics.push(
            createDiagnostic('E402', {
              start: node.start,
              end: node.end,
              message: `名称里不能有空格：「${node.left.text} ${node.right.text}」`,
            }),
          );
        }
        visit(node.left);
        visit(node.right);
        break;
      case 'invoke':
        visit(node.callee);
        node.args.forEach(visit);
        break;
      default:
        break;
    }
  };

  visit(ast);
  return sortDiagnostics(diagnostics);
}
