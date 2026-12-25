// 把畫面分成五大調。依「光怎麼照到」來分，不是看亮度，所以深色的東西也分得對

import { t } from './words'

/** 順序就是編號（1 起算，0 是不屬於任何一調）。最後的暗面不在五大調裡，標的是暗面中沒有反光的部分 */
export const TONES = [
  { name: t('亮面'), hue: '#f2d64b', why: t('正對著燈，最亮。') },
  { name: t('灰面'), hue: '#63c48f', why: t('光斜斜照過來，慢慢變暗。') },
  { name: t('明暗交界線'), hue: '#ff7d5e', why: t('緊貼亮部、剛好照不到燈，通常最暗。') },
  { name: t('反光'), hue: '#6fc0f5', why: t('照不到燈，但被旁邊彈回來的光照亮。') },
  { name: t('投影'), hue: '#c49af0', why: t('燈被擋住，影子落在這裡。') },
  { name: t('暗面'), hue: '#a8a8a8', why: '' },
]
export const FIVE = TONES.slice(0, 5)
const [LIGHT, HALF, EDGE, BOUNCE, CAST, DARK] = [1, 2, 3, 4, 5, 6]
export const TABLE = 14               // 物件編號 0～13，14 是桌面、15 是背景布
const LIT = 1, AWAY = 2               // 燈照的情形，見 trace.wgsl 的 quick
const FAINT = 0.036                   // 彈回來的光要超過這個量才看得出反光；房間本身的微光約 0.03

/** 每格 4×4 個像素。zone 是第幾調，thing 是哪個物件，depth 是離這一區的邊緣幾格。marks 是交給 trace.wgsl 的 zones */
export interface Tones { width: number; height: number; zone: Uint8Array; thing: Uint8Array; depth: Float32Array; marks: Uint32Array }

// 拖動時每一格畫面都要重算，一次約十萬格。下面幾個迴圈刻意不建立陣列、跳過用不到的格子，才不會拖慢

/** 每一格離起點（0 的格子）多遠，只在同一個物件裡走 */
function spread(far: Float32Array, thing: Uint8Array, width: number) {
  const n = far.length
  for (const s of [-1, 1]) {
    for (let k = width + 1; k < n - width - 1; k++) {
      const i = s < 0 ? k : n - 1 - k
      let d = far[i]
      if (d === 0) continue
      const t = thing[i], a = i + s, b = i + s * width, c = b - 1, e = b + 1
      if (thing[a] === t && far[a] + 1 < d) d = far[a] + 1
      if (thing[b] === t && far[b] + 1 < d) d = far[b] + 1
      if (thing[c] === t && far[c] + Math.SQRT2 < d) d = far[c] + Math.SQRT2
      if (thing[e] === t && far[e] + Math.SQRT2 < d) d = far[e] + Math.SQRT2
      far[i] = d
    }
  }
}

/** 由小到大排到第 part 的值有多大 */
function rank(count: Uint32Array, part: number) {
  let left = count.reduce((a, b) => a + b) * part, k = 0
  while (k < count.length - 1 && (left -= count[k]) > 0) k++
  return (k + 0.5) / count.length
}

/** 最亮的那一面。一整面的值都一樣，會集中在同一格；圓角的值很分散，不算 */
function face(count: Uint32Array) {
  const all = count.reduce((a, b) => a + b)
  let k = count.length - 1
  while (k > 0 && count[k] < 0.04 * all) k--
  return k / count.length
}

/** 彈光只用少量光線算，帶有雜訊。和同一片暗面上的鄰居平均幾次，反光的邊界才會平順 */
function soften(v: Float32Array, cells: number[], raw: Uint32Array, width: number) {
  for (const step of [4, 2, 1, 3]) {
    const old = v.slice()
    for (const i of cells) {
      const same = raw[i] & 63
      let sum = old[i], n = 1
      for (let k = 0; k < 4; k++) {
        const j = i + (k < 2 ? step : step * width) * (k & 1 ? 1 : -1)
        if ((raw[j] & 63) === same) { sum += old[j]; n++ }
      }
      v[i] = sum / n
    }
  }
}

/** raw 來自 trace.wgsl 的 measure：低 4 位元是物件，接著 2 位元是燈照的情形，10 位元是面向燈的程度，16 位元是彈光。
 * crisp：全是平面的物件，最正對燈的那一面整面是亮面，其他照得到的都是灰面 */
export function sortTones(raw: Uint32Array, width: number, height: number, crisp: boolean): Tones {
  const n = raw.length, zone = new Uint8Array(n), thing = new Uint8Array(n), depth = new Float32Array(n), back = new Float32Array(n)
  const area = new Uint32Array(16), tally = () => Array.from({ length: 16 }, () => new Uint32Array(64)), lit = tally(), dark = tally(), away: number[] = []
  for (let i = 0; i < n; i++) {
    const v = raw[i], t = thing[i] = v & 15, how = v >> 4 & 3
    area[t]++
    if (t >= TABLE) continue
    if (how === LIT) lit[t][v >> 10 & 63]++
    else depth[i] = Infinity
    if (how === AWAY) { back[i] = (v >>> 16) / 65536; away.push(i) }
  }
  soften(back, away, raw, width)
  for (const i of away) dark[thing[i]][back[i] * 64 | 0]++
  // 都和同一個物件比：接近最正對燈的角度是亮面；暗面裡彈光夠多的是反光。取 97%、95% 的位置，才不會被一兩格決定
  const bright = lit.map((c) => crisp ? face(c) - 0.02 : 0.8 * Math.max(rank(c, 0.97), 0.55)), glow = dark.map((c) => Math.max(0.35 * rank(c, 0.95), FAINT))
  spread(depth, thing, width)
  for (let i = 0; i < n; i++) {
    const v = raw[i], t = v & 15, how = v >> 4 & 3
    if (how === 0) zone[i] = CAST
    else if (t >= TABLE) continue
    else if (how === LIT) zone[i] = (v >> 6 & 1023) / 1024 > bright[t] ? LIGHT : HALF
    else if (how === AWAY) zone[i] = depth[i] < 0.1 * Math.sqrt(area[t]) ? EDGE : back[i] > glow[t] ? BOUNCE : DARK
  }
  // 只有一小塊剛好過門檻的，畫面上看不出來，不算反光
  const glowing = new Uint32Array(16), all = new Uint32Array(16)
  for (const i of away) { all[thing[i]]++; if (zone[i] === BOUNCE) glowing[thing[i]]++ }
  for (const i of away) if (zone[i] === BOUNCE && glowing[thing[i]] < 0.06 * all[thing[i]]) zone[i] = DARK
  for (let i = 0; i < n; i++) {
    const z = zone[i], t = thing[i], a = i - 1, b = i + 1, c = i - width, d = i + width
    if (z === 0) depth[i] = 0
    else if (i % width === 0 || b % width === 0) depth[i] = 0.5
    else depth[i] = zone[a] === z && zone[b] === z && zone[c] === z && zone[d] === z && thing[a] === t && thing[b] === t && thing[c] === t && thing[d] === t ? Infinity : 0.5
  }
  spread(depth, thing, width)
  const marks = new Uint32Array(n)
  for (let i = 0; i < n; i++) marks[i] = zone[i] | (thing[i] < TABLE ? bright[thing[i]] * 1023 << 8 : 0)
  return { width, height, zone, thing, depth, marks }
}

/** 每個物件的每一調，離邊緣最遠的是哪一格 */
function deepest({ zone, thing, depth }: Tones) {
  const best = Array.from({ length: 16 }, () => new Int32Array(7).fill(-1))
  for (let i = 0; i < zone.length; i++) if (zone[i]) {
    const b = best[thing[i]], k = zone[i]
    if (b[k] < 0 || depth[i] > depth[b[k]]) b[k] = i
  }
  return best
}

/** 名字放哪裡：main 是主要標的物件，cells 是每一調的格子，-1 是這一調沒有或太小 */
export interface Spots { main: number; cells: number[] }
/** 盡量標在同一個物件上。上次的位置還適合就不動，拖動時名字才不會跳來跳去 */
export function findSpots(t: Tones, last?: Spots): Spots {
  const best = deepest(t), deep = (i: number) => i < 0 ? 0 : t.depth[i]
  const score = best.map((b, thing) => thing < TABLE ? [LIGHT, HALF, EDGE, BOUNCE].reduce((sum, k) => sum + Math.min(deep(b[k]), 8), 0) * (thing === last?.main ? 1.2 : 1) : 0)
  const main = score.indexOf(Math.max(...score))
  const cells = TONES.map((_, n) => {
    const k = n + 1, all = best.map((b) => b[k])
    let cell = k !== CAST && deep(best[main][k]) >= 2.5 ? best[main][k] : all.reduce((a, b) => deep(b) > deep(a) ? b : a)
    if (deep(cell) < 2.5 || (k === DARK && deep(cell) < 6)) return -1
    const old = last?.cells[n] ?? -1
    if (old >= 0 && t.zone[old] === k && t.thing[old] === t.thing[cell] && deep(old) > 0.75 * deep(cell)) cell = old
    return cell
  })
  return { main, cells }
}

/** 出題：先隨機選一調，再從那一區的中間選一格，不選邊界，答案才沒有爭議。只用 from～to 列，避開被文字蓋住的地方 */
export function pickCell(t: Tones, from: number, to: number) {
  const best = deepest(t), cells = FIVE.map(() => [] as number[])
  for (let i = Math.ceil(from) * t.width; i < Math.floor(to) * t.width; i++) {
    const k = t.zone[i]
    if (k && k <= FIVE.length && t.depth[i] >= Math.max(3.5, 0.65 * t.depth[best[t.thing[i]][k]])) cells[k - 1].push(i)
  }
  const some = cells.filter((c) => c.length), any = <T>(list: T[]) => list[Math.floor(Math.random() * list.length)]
  return some.length ? any(any(some)) : -1
}
