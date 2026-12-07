/**
 * 逐行 diff（功能组3-11「任意两版可比较差异」，坑12 §2.3：手写 Myers，零依赖）。
 * 输出统一按行序排列的 eq/del/add 序列，渲染端 del 配红、add 配绿即可成统一对比视图。
 */

/** 单条结果：eq 两版相同行 / del 仅旧版有 / add 仅新版有 */
export interface DiffLine {
  kind: 'eq' | 'del' | 'add';
  text: string;
}

/** 变更区规模兜底：前后缀裁剪后仍超过该行数（超大文档整篇重写）时，
 *  退化为「整块删除 + 整块新增」——Myers 的 trace 快照随 D×(N+M) 涨，
 *  不设上限时极端场景内存失控；正常编辑的变更区远低于此，走精确 Myers */
const MYERS_MAX_CELLS = 2000;

/** 按 \r?\n 切行并丢掉行尾符：CRLF / LF 文档比较口径一致，渲染端自行换行 */
function splitLines(s: string): string[] {
  if (s === '') return [];
  return s.split(/\r?\n/);
}

/** Myers O(ND) 最短编辑脚本（James Coglan 移植版）+ 回溯翻译。
 *  trace[d] 是第 d 轮开始前的 V 快照，回溯按快照里的历史值判定每步走向 */
function myersMiddle(a: string[], b: string[], out: DiffLine[]): void {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let dFinal = 0;
  outer: for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[off + k] = x;
      if (x >= n && y >= m) {
        dFinal = d;
        break outer;
      }
    }
  }
  // 回溯产出每条边的起点（末序），反转后相邻两点即一条边
  const moves: Array<[number, number]> = [];
  let x = n;
  let y = m;
  for (let d = dFinal; d >= 0; d--) {
    const tv = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && tv[off + k - 1] < tv[off + k + 1]) ? k + 1 : k - 1;
    const prevX = tv[off + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      moves.push([x - 1, y - 1]);
      x--;
      y--;
    }
    if (d > 0) moves.push([prevX, prevY]);
    x = prevX;
    y = prevY;
  }
  moves.reverse();
  // 正向翻译：边的终点是下一点的起点（最后一条边终于 (n, m)）。
  // x 不变 = 竖直边（add 新版行）；y 不变 = 水平边（del 旧版行）；双进 = 相同行
  for (let i = 0; i < moves.length; i++) {
    const [sx, sy] = moves[i];
    const nx = i + 1 < moves.length ? moves[i + 1][0] : n;
    const ny = i + 1 < moves.length ? moves[i + 1][1] : m;
    if (nx === sx) out.push({ kind: 'add', text: b[sy] });
    else if (ny === sy) out.push({ kind: 'del', text: a[sx] });
    else out.push({ kind: 'eq', text: a[sx] });
  }
}

/** 比较两段文本，返回逐行 diff（公共前后缀先裁剪，只对变更区跑 Myers） */
export function diffLines(aText: string, bText: string): DiffLine[] {
  const a = splitLines(aText);
  const b = splitLines(bText);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;

  const out: DiffLine[] = [];
  for (let i = 0; i < pre; i++) out.push({ kind: 'eq', text: a[i] });

  const midA = a.slice(pre, a.length - suf);
  const midB = b.slice(pre, b.length - suf);
  if (midA.length === 0 && midB.length === 0) {
    // 无变更
  } else if (midA.length === 0) {
    for (const t of midB) out.push({ kind: 'add', text: t });
  } else if (midB.length === 0) {
    for (const t of midA) out.push({ kind: 'del', text: t });
  } else if (midA.length + midB.length > MYERS_MAX_CELLS) {
    for (const t of midA) out.push({ kind: 'del', text: t });
    for (const t of midB) out.push({ kind: 'add', text: t });
  } else {
    myersMiddle(midA, midB, out);
  }

  for (let i = a.length - suf; i < a.length; i++) out.push({ kind: 'eq', text: a[i] });
  return out;
}
