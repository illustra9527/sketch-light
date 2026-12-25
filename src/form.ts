// 結構與透視：鏡頭怎麼擺、結構線和透視線怎麼畫。線是另外算的，疊在畫面上
import type { Kind, Put } from './scenes'

export type Vec = [number, number, number]
const add = (a: Vec, b: Vec, k = 1): Vec => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec) => add([0, 0, 0], a, 1 / Math.hypot(...a))

/**
 * 鏡頭。level：鏡頭保持水平，只把畫面往上或往下移，直立的線就不會歪，這是一點和兩點透視的畫法。
 * 算法要和 trace.wgsl 的 sight() 一致
 */
export interface Camera { eye: Vec; look: Vec; zoom: number; level: boolean }
/** 離得遠、視角窄，接近肉眼看靜物的比例，物件邊緣不會被拉歪 */
export const STILL: Camera = { eye: [0, 3.6, 12], look: [0, 1.05, 0], zoom: 0.4, level: false }

/** 直式畫面以寬度為準，物件才不會超出手機螢幕 */
const field = (c: Camera, { w, h }: Screen) => c.zoom * Math.max(1, 1.05 * h / w)

/** 物件的線：兩端的位置，或繞一圈的曲線。inner 是中心軸這類不在表面上的線 */
interface Line { points: Vec[]; inner?: boolean }
const arc = (middle: Vec, x: Vec, y: Vec, r: number, from = 0, to = 2 * Math.PI, steps = 72): Vec[] =>
  Array.from({ length: steps + 1 }, (_, i) => { const a = from + (to - from) * i / steps; return add(add(middle, x, r * Math.cos(a)), y, r * Math.sin(a)) })

/** 圓柱：兩端的圓、輪廓的兩條邊、中心軸 */
function tube(eye: Vec, a: Vec, b: Vec, r: number, cuts = 0): Line[] {
  const u = unit(add(b, a, -1)), e = add(eye, a, -1), flat = add(e, u, -dot(e, u)), far = Math.hypot(...flat), x = unit(flat), y = cross(u, x), t = Math.acos(Math.min(1, r / far))
  const side = [t, -t].map((k) => { const n = add(add([0, 0, 0], x, r * Math.cos(k)), y, r * Math.sin(k)); return { points: [add(a, n), add(b, n)] } })
  const rings = Array.from({ length: cuts }, (_, i) => ({ points: arc(add(a, add(b, a, -1), (i + 1) / (cuts + 1)), x, y, r), inner: true }))
  return [{ points: arc(a, x, y, r) }, { points: arc(b, x, y, r) }, ...far > r ? side : [], { points: [a, b], inner: true }, ...rings]
}
/** 圓錐：底圓、輪廓的兩條邊、中心軸 */
function spike(eye: Vec, base: Vec, h: number, r: number, cuts = 0): Line[] {
  const e = add(eye, base, -1), far = Math.hypot(e[0], e[2]), turn = Math.atan2(e[2], e[0]), k = r * (h - e[1]) / (h * far), top = add(base, [0, h, 0])
  const at = (a: number): Vec => add(base, [r * Math.cos(a), 0, r * Math.sin(a)])
  const rings = Array.from({ length: cuts }, (_, i) => { const y = (i + 1) / (cuts + 1); return { points: arc(add(base, [0, h * y, 0]), [1, 0, 0], [0, 0, 1], r * (1 - y)), inner: true } })
  return [{ points: arc(base, [1, 0, 0], [0, 0, 1], r) }, ...Math.abs(k) < 1 ? [1, -1].map((s) => ({ points: [at(turn + s * Math.acos(k)), top] })) : [], { points: [base, top], inner: true }, ...rings]
}
/** 球：輪廓、水平和前後的大圓 */
function globe(eye: Vec, middle: Vec, r: number): Line[] {
  const e = add(eye, middle, -1), far = Math.hypot(...e), n = unit(e), x = unit(cross(n, [0, 1, 0])), y = cross(x, n)
  return [{ points: arc(add(middle, n, r * r / far), x, y, r * Math.sqrt(1 - (r / far) ** 2)) }, { points: arc(middle, [1, 0, 0], [0, 0, 1], r), inner: true }, { points: arc(middle, [0, 1, 0], [0, 0, 1], r), inner: true }]
}
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
/** 方塊的八個角：半邊長 x、z，高 y */
const corners = ([x, y, z]: Vec): Vec[] => Array.from({ length: 8 }, (_, i) => [i & 1 ? x : -x, i & 2 ? y : 0, i & 4 ? z : -z])

// 尺寸要和 shapes.wgsl 一致
const CUBE: Vec = [0.85, 1.7, 0.85], SLAB: Vec = [1.1, 0.6, 0.55], CONE = [2.2, 0.95], PIPE = { y: 0.72, r: 0.34, x: 1.15 }
const box = ([x, y, z]: Vec) => (p: Vec) => Math.max(Math.abs(p[0]) - x, Math.abs(p[1] - y / 2) - y / 2, Math.abs(p[2]) - z)
const taper = (p: Vec) => Math.max((Math.hypot(p[0], p[2]) - CONE[1]) * 0.918 + p[1] * 0.3964, -p[1])
interface Form {
  /** 離表面多遠，內部為負 */
  gap: (p: Vec) => number
  lines: (eye: Vec, cuts: number) => Line[]
  tall: number
  size?: Vec
}
const cubic = (size: Vec): Form => ({ gap: box(size), tall: size[1], size, lines: () => EDGES.map(([a, b]) => ({ points: [corners(size)[a], corners(size)[b]] })) })
const SHAPES: Partial<Record<Kind, Form>> = {
  cube: cubic(CUBE),
  slab: cubic(SLAB),
  ball: { tall: 2, gap: (p) => Math.hypot(p[0], p[1] - 1, p[2]) - 1, lines: (eye) => globe(eye, [0, 1, 0], 1) },
  cylinder: { tall: 2, gap: (p) => Math.max(Math.hypot(p[0], p[2]) - 0.75, Math.abs(p[1] - 1) - 1), lines: (eye, cuts) => tube(eye, [0, 0, 0], [0, 2, 0], 0.75, cuts) },
  cone: { tall: CONE[0], gap: taper, lines: (eye, cuts) => spike(eye, [0, 0, 0], CONE[0], CONE[1], cuts) },
  pierced: {
    tall: CONE[0],
    gap: (p) => Math.min(taper(p), Math.max(Math.hypot(p[1] - PIPE.y, p[2]) - PIPE.r, Math.abs(p[0]) - PIPE.x)),
    lines(eye, cuts) {
      // 圓柱穿出圓錐的地方：在圓柱表面上繞一圈，找出離中軸多遠會碰到圓錐
      const seam = (side: number) => arc([0, PIPE.y, 0], [0, 1, 0], [0, 0, 1], PIPE.r).map(([, y, z]): Vec => [side * Math.sqrt(Math.max(0, (CONE[1] * (1 - y / CONE[0])) ** 2 - z * z)), y, z])
      return [...spike(eye, [0, 0, 0], CONE[0], CONE[1], cuts), ...tube(eye, [-PIPE.x, PIPE.y, 0], [PIPE.x, PIPE.y, 0], PIPE.r), { points: seam(1) }, { points: seam(-1) }]
    },
  },
}

/** 物件自己的座標和場景座標互換，算法要和 scenes.ts 的 pack() 一致 */
function placed(puts: Put[], spin: number, rise: number) {
  const s = spin * Math.PI / 180
  return puts.map(([kind, x, z, turn, scale, y = 0]) => {
    const a = turn * Math.PI / 180 + s, c = Math.cos(a), n = Math.sin(a), at: Vec = [x * Math.cos(s) + z * Math.sin(s), y + rise, z * Math.cos(s) - x * Math.sin(s)]
    return {
      form: SHAPES[kind]!, scale,
      out: ([px, py, pz]: Vec): Vec => add(at, [c * px + n * pz, py, c * pz - n * px], scale),
      in: (p: Vec): Vec => { const [qx, qy, qz] = add(p, at, -1); return [(c * qx - n * qz) / scale, qy / scale, (n * qx + c * qz) / scale] },
      way: [[c, 0, -n], [n, 0, c]] as Vec[],
    }
  })
}

/** 整組物件多高、最前面離中心多遠 */
const tall = (puts: Put[]) => Math.max(...puts.map(([kind, , , , scale, y = 0]) => y + SHAPES[kind]!.tall * scale))
const front = (puts: Put[]) => Math.max(...puts.map(([, , z]) => z))

/** 直式畫面最上面被標題和分頁蓋住的高度。物件往下移一點，字也要避開 */
export interface Screen { w: number; h: number; top: number }

/** 視線高低 v：1 俯視、0 平視、-1 仰視；near 越小離得越近、透視越強。仰視時把物件舉高，才看得到底面 */
export function aim(puts: Put[], v: number, near: number, wide: number, screen: Screen): { camera: Camera; rise: number } {
  const distance = near + front(puts), h = tall(puts), up = Math.max(v, 0), down = Math.max(-v, 0), rise = down * (3.1 - h), middle = rise + h / 2
  const camera: Camera = { eye: [0, h / 2 * (1 - down) + 0.3 * down + up * 0.7 * distance, distance], look: [0, middle, 0], zoom: 4.6 / distance * wide * (screen.top ? 1.06 : 1), level: true }
  if (screen.h) camera.look[1] += screen.top / 4 / screen.h * field(camera, screen) * distance
  return { rise, camera }
}

/** 全部由平面組成，沒有曲面 */
export const boxy = (puts: Put[]) => puts.every(([kind]) => SHAPES[kind]!.size)

export interface Words { horizon: string; vanish: string; outside: string }

/**
 * 線條的 SVG。outline：只畫看得到的邊；frame：加上被擋住的邊（虛線）和中心軸；view：再加視平線和消失點
 */
export function drawForm(puts: Put[], spin: number, rise: number, camera: Camera, show: 'outline' | 'frame' | 'view' | '', screen: Screen, words: Words) {
  const { w, h, top } = screen
  if (!show || !w || !h) return ''
  const { eye } = camera, zoom = field(camera, screen), ahead = add(camera.look, eye, -1), flat = Math.hypot(ahead[0], ahead[2])
  const f: Vec = [ahead[0] / flat, 0, ahead[2] / flat], right = cross(f, [0, 1, 0]), shift = ahead[1] / flat
  /** 某個方向落在畫面的哪裡；在背後的話 z 是負的 */
  const project = (d: Vec): Vec => { const z = dot(d, f); return [w / 2 + dot(d, right) / z / zoom * h, h / 2 - (d[1] / z - shift) / zoom * h, z] }
  const see = (p: Vec) => project(add(p, eye, -1))
  const things = placed(puts, spin, rise)
  /** 從這一點往眼睛看過去，有沒有被擋住 */
  const covered = (p: Vec) => {
    const d = unit(add(eye, p, -1)), far = Math.hypot(...add(eye, p, -1))
    return things.some((t) => {
      const o = t.in(p), q = t.in(add(p, d)), way = add(q, o, -1)          // 長度縮放過，走的步數也一起縮放
      for (let s = 0.02, n = 0; s < Math.min(far, 6) && n < 40; n++) { const g = t.form.gap(add(o, way, s)) * t.scale; if (g < -0.004) return true; s += Math.max(Math.abs(g), 0.02) }
      return false
    })
  }
  const path = (q: Vec[]) => q.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('')
  let solid = '', dashed = '', axis = '', rays = '', marks = ''
  for (const t of things) {
    for (const { points, inner } of t.form.lines(t.in(eye), show === 'view' ? 3 : 0)) {
      if (inner && show === 'outline') continue
      const fine = points.length > 2 ? points : Array.from({ length: 49 }, (_, i) => add(points[0], add(points[1], points[0], -1), i / 48))
      const world = fine.map(t.out), at = world.map(see)
      if (inner) { axis += path(at); continue }
      // 一小段一小段看中點有沒有被擋住，連續一樣的接成一條
      const hidden = world.slice(1).map((p, i) => covered(add(world[i], add(p, world[i], -1), 0.5)))
      for (let i = 0, from = 0; i < hidden.length; i++) if (hidden[i + 1] !== hidden[from]) {
        const run = path(at.slice(from, i + 2))
        if (hidden[from]) dashed += run; else solid += run
        from = i + 1
      }
    }
  }
  if (show === 'outline') dashed = ''
  if (show === 'view') {
    const y = see([eye[0], eye[1], eye[2] - 1])[1]
    const above = y - 26 > top, under = Math.max(y, top)      // 線的上面放不下字就放到下面
    if (y < 4) marks += `<text x="12" y="${top + 22}">↑ ${words.horizon}${words.outside}</text>`
    else if (y < h - 4) marks += `<path class="horizon" d="M0 ${y.toFixed(1)}H${w}"/><text x="12" y="${(above ? y - 9 : under + 20).toFixed(1)}">${words.horizon}</text>`
    const found: number[] = []
    for (const t of things) if (t.form.size) for (const [k, way] of t.way.entries()) {
      const d = way[2] > 0 ? add([0, 0, 0], way, -1) : way, v = project(d)
      if (v[2] < 0.06) continue                    // 幾乎和畫面平行，線不會交會
      const all = corners(t.form.size).map(t.out)
      for (const [a, b] of EDGES.slice(k ? 8 : 0, k ? 12 : 4)) { const near = see(all[a])[2] < see(all[b])[2] ? a : b; rays += path([see(all[near]), v]) }
      if (!found.some((x) => Math.abs(x - v[0]) < 3)) {
        found.push(v[0])
        const inside = v[0] > 0 && v[0] < w && y > 4 && y < h - 4, off = words.vanish + words.outside, x = Math.min(Math.max(v[0], 10), w - 10), end = x > w * 0.8 ? 'end' : x < w * 0.2 ? 'start' : 'middle'
        const ty = y < 4 ? top + (x < w * 0.2 ? 44 : 22) : Math.min(under + (above ? 26 : 42), h - 14)
        if (inside) marks += `<circle cx="${v[0].toFixed(1)}" cy="${v[1].toFixed(1)}" r="5"/>`
        marks += `<text class="vanish" x="${x.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${end}">${inside ? words.vanish : v[0] < 0 ? `← ${off}` : v[0] > w ? `${off} →` : `${y < 4 ? '↑' : '↓'} ${off}`}</text>`
      }
    }
  }
  return `<path class="rays" d="${rays}"/><path class="axis" d="${axis}"/><path class="hidden" d="${dashed}"/><path class="solid" d="${solid}"/>${marks}`
}
