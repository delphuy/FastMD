/**
 * 命令注册中心（功能清单#21「命令面板」）：命令条目结构与零依赖模糊匹配。
 *
 * - CommandItem 只是数据面（id / 分组 / i18n 词条 / 检索关键词），不含动作——
 *   Workbench 是唯一注册方：动作闭包留在 Workbench，面板选中后把 id 上抛回去执行；
 * - fuzzyMatchCommands 手写实现（零外部依赖，不引 fuse.js）：
 *   ① 空输入：原样全量返回（面板自行按分组展示）；
 *   ② 中文输入：命令名直接包含匹配，命中即高分，命中位置越前分越高；
 *   ③ 拉丁输入：命令名与 keywords 均做不区分大小写的子序列匹配
 *     （keywords 由注册方手动写入拼音首字母与英文同义词，不引拼音库）；
 *   ④ 权重规则：连续命中 > 分散命中、前缀命中 > 中间命中、命中位置越前分越高，
 *     keywords 命中比命令名直接命中略降权（同义词不该抢正主的排名）；
 *   ⑤ 排序：分数降序，同分按注册顺序兜底（稳定序，注册在前者优先）。
 */

/** 命令条目：纯数据，命令名一律走 labelKey（cmd.* 词条），严禁硬编码文案 */
export interface CommandItem {
  id: string;
  /** 分组 id：空输入时按 COMMAND_GROUP_ORDER 分组展示 */
  group: string;
  /** 命令名 i18n 词条（扁平键 cmd.*） */
  labelKey: string;
  /** 检索关键词：拼音首字母 + 英文同义词，注册方手动声明 */
  keywords?: string;
  /** 危险命令标记（本批无此类命令，契约字段保留） */
  danger?: boolean;
  /** 不可用时的提示词条（本批无此类命令，契约字段保留） */
  disabledHintKey?: string;
}

/** 空 query 时的分组顺序与组头词条（扁平键 commandPalette.*） */
export const COMMAND_GROUP_ORDER: { id: string; labelKey: string }[] = [
  { id: 'file', labelKey: 'commandPalette.groupFile' },
  { id: 'view', labelKey: 'commandPalette.groupView' },
  { id: 'find', labelKey: 'commandPalette.groupFind' },
  { id: 'edit', labelKey: 'commandPalette.groupEdit' },
  { id: 'export', labelKey: 'commandPalette.groupExport' },
  { id: 'appearance', labelKey: 'commandPalette.groupAppearance' },
];

/** 输入含 CJK 字符 → 走中文包含匹配；纯拉丁 → 走子序列匹配 */
const CJK_RE = /[\u4e00-\u9fff]/;

/** 单目标打分（target / query 均已小写）：返回 -1 表示不匹配 */
function scoreTarget(target: string, q: string): number {
  // 中文输入：直接包含匹配，命中即高分，位置越前越高（最前=100）
  if (CJK_RE.test(q)) {
    const at = target.indexOf(q);
    return at < 0 ? -1 : 100 - Math.min(at, 60);
  }
  // 拉丁输入：不区分大小写的子序列匹配
  let from = 0;
  let prev = -2;
  let score = 0;
  for (let i = 0; i < q.length; i++) {
    const at = target.indexOf(q[i], from);
    if (at < 0) return -1;
    score += at === prev + 1 ? 4 : 1; // 连续命中 > 分散命中
    if (i === 0 && at === 0) score += 24; // 前缀命中 > 中间命中
    score -= Math.min(at, 30) * 0.05; // 命中位置越前分越高
    prev = at;
    from = at + 1;
  }
  return score;
}

/** 模糊匹配命令：labelOf 由调用方注入词条解析（i18n 在组件层，本模块保持纯函数） */
export function fuzzyMatchCommands<T extends CommandItem>(
  items: T[],
  query: string,
  labelOf: (item: T) => string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  const hits: { item: T; score: number; idx: number }[] = [];
  items.forEach((item, idx) => {
    let score = scoreTarget(labelOf(item).toLowerCase(), q);
    if (item.keywords) {
      const kw = scoreTarget(item.keywords.toLowerCase(), q);
      // keywords 命中降 2 分：命令名直接命中优先于同义词命中
      if (kw >= 0) score = Math.max(score, kw - 2);
    }
    if (score >= 0) hits.push({ item, score, idx });
  });
  hits.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return hits.map((h) => h.item);
}
