// 疊在畫面上的輔助線。格子：照著在紙上打一樣的格子；比例：整組物件的外框、1/2 和 1/4 線、寬高比
import { t as word } from './words'

const svg = document.getElementById('guides')!
const CELLS = 8                       // 短邊分成幾格
let last = ''

/** 整組物件在畫面上的範圍：左、上、右、下 */
export type Box = [number, number, number, number]

/** 換掉疊在畫面上的線 */
export function overlay(now: string) { if (now !== last) svg.innerHTML = last = now }

export function drawGuides(kind: string, width: number, height: number, box?: Box) {
  const down = (x: number, a: number, b: number) => `M${x.toFixed(1)} ${a.toFixed(1)}V${b.toFixed(1)}`
  const across = (y: number, a: number, b: number) => `M${a.toFixed(1)} ${y.toFixed(1)}H${b.toFixed(1)}`
  let thin = '', bold = '', text = ''
  if (kind === 'grid') {
    // 從正中央往外排，中線才會剛好在畫面中間
    const size = Math.min(width, height) / CELLS, cx = width / 2, cy = height / 2
    for (let d = size; d < cx; d += size) thin += down(cx - d, 0, height) + down(cx + d, 0, height)
    for (let d = size; d < cy; d += size) thin += across(cy - d, 0, width) + across(cy + d, 0, width)
    bold = down(cx, 0, height) + across(cy, 0, width)
  }
  if (kind === 'box' && box) {
    const [l, t, r, b] = box, w = r - l, h = b - t
    for (const k of [0, 1, 2, 3, 4]) {
      const line = down(l + w * k / 4, t, b) + across(t + h * k / 4, l, r)
      if (k % 2) thin += line; else bold += line
    }
    const ratio = w > h ? word('寬 {0}：高 1', (w / h).toFixed(1)) : word('寬 1：高 {0}', (h / w).toFixed(1))
    text = `<text x="${l.toFixed(1)}" y="${Math.min(b + 21, height - 8).toFixed(1)}">${ratio}</text>`
  }
  overlay(thin + bold ? `<path class="under" d="${thin}${bold}"/><path d="${thin}"/><path class="bold" d="${bold}"/>${text}` : '')
}
