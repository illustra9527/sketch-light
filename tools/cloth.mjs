// 模擬「襯布組」的布：一塊布掉下來，蓋住鍋子右半邊、攤在桌上，再把盤子壓上去。
// 用法：node tools/cloth.mjs <輸出資料夾>，再用 node tools/scan.mjs <輸出資料夾>/a.gltf cloth --smooth=0 轉成觀察台的格式
// 鍋子、盤子的形狀要和 src/shapes.wgsl 的 shape_pot、shape_plate 一致，位置要和 src/scenes.ts 一致
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const OUT = process.argv[2]
mkdirSync(OUT, { recursive: true })
const POT = [-0.8, 0, -0.85], PLATE = [0.8, 0.1, 0.62], APPLE = [-1.72, 0.5, 0.6, 0.62]        // 最後一個是左邊的蘋果，布不能跑到那裡
const REST = 0.0455, N = 96, K = 80, M = N * K, LONG = (N - 1) * REST, WIDE = (K - 1) * REST, THICK = 0.032      // N×K 個點，垂下的方向比較長

// 距離函式，和 shapes.wgsl 相同
const tube = (r, y, R, y0, y1, e) => { const a = r - R + e, b = Math.abs(y - 0.5 * (y0 + y1)) - 0.5 * (y1 - y0) + e; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - e }
const line = (r, y, ax, ay, bx, by) => { const x = r - ax, z = y - ay, u = bx - ax, v = by - ay, k = Math.min(1, Math.max(0, (x * u + z * v) / (u * u + v * v))); return Math.hypot(x - k * u, z - k * v) }
const pot = (r, y) => Math.min(line(r, y, 0.7, 0.03, 0.836, 1.7) - 0.025, tube(r, y, 0.71, 0, 0.05, 0.02), Math.hypot(r - 0.845, y - 1.7) - 0.04)
const full = (r, y) => Math.min(pot(r, y), tube(r, y, 0.8, 0, 1.52, 0.1))       // 鍋口當成有東西托著，布才不會整塊掉進鍋裡
const plate = (r, y) => Math.min(tube(r, y, 0.52, 0, 0.05, 0.02), line(r, y, 0.5, 0.035, 0.92, 0.15) - 0.022)

const p = new Float64Array(M * 3), q = new Float64Array(M * 3)
// 像擺靜物那樣：一邊捏出幾道褶，壓在鍋口固定，其餘的往右前方垂到桌上。FROM 是壓在鍋口的那一條離布邊多遠
const AIM = 38 * Math.PI / 180, FROM = 0.4, LIP = 0.86, dir = [Math.cos(AIM), Math.sin(AIM)], pins = []
for (let j = 0; j < K; j++) for (let i = 0; i < N; i++) {
  const s = i * REST - FROM, b = (j / (K - 1) - 0.5) * WIDE, far = Math.min(1, Math.max(0, s / (LONG - FROM)))
  const tight = 0.5 + 0.2 * far, w = b * tight, wave = Math.sin(9.2 * b + 0.9 * Math.sin(1.7 * b + 1)) * (0.17 - 0.04 * far) + 0.05 * far * Math.sin(5.5 * s + 1.3 * b)
  const out = s < 0 ? LIP + s * 0.75 : LIP + s * 0.76, y = (s < 0 ? 1.86 : 1.86 - 1.45 * far) + wave
  p.set([POT[0] + dir[0] * out - dir[1] * w, y, POT[2] + dir[1] * out + dir[0] * w], (j * N + i) * 3)
}
for (let k = -4; k <= 4; k++) {
  const b = k * 0.23, a = k * 0.145 + AIM, j = Math.round((b / WIDE + 0.5) * (K - 1)), n = j * N + Math.round(FROM / REST)
  pins.push([n * 3, POT[0] + 0.845 * Math.cos(a), 1.7 + 0.04 + THICK + (k % 2 ? 0.05 : 0), POT[2] + 0.845 * Math.sin(a)])
}
q.set(p)
const links = []
const link = (a, b, k, long = 1) => links.push([a, b, REST * long, k])
for (let j = 0; j < K; j++) for (let i = 0; i < N; i++) {
  const n = j * N + i
  if (i + 1 < N) link(n, n + 1, 1)
  if (j + 1 < K) link(n, n + N, 1)
  if (i + 1 < N && j + 1 < K) { link(n, n + N + 1, 0.35, Math.SQRT2); link(n + 1, n + N, 0.35, Math.SQRT2) }
  // 隔幾格的彈簧讓布有一點硬度，摺痕才圓
  for (const [k, hard] of [[2, 0.12], [4, 0.05]]) { if (i + k < N) link(n, n + k, hard, k); if (j + k < K) link(n, n + k * N, hard, k) }
}
const LA = Int32Array.from(links, (l) => l[0] * 3), LB = Int32Array.from(links, (l) => l[1] * 3), LL = Float64Array.from(links, (l) => l[2]), LK = Float64Array.from(links, (l) => l[3])

/** 推出一個旋轉體；碰到的地方有摩擦力 */
function push(i, center, shape, grip) {
  const x = p[i] - center[0], y = p[i + 1] - center[1], z = p[i + 2] - center[2], r = Math.hypot(x, z)
  if (r > 1.1 || y > 1.9 || y < -0.2) return
  const d = shape(r, y) - THICK
  if (d >= 0) return
  const e = 1e-4, gr = (shape(r + e, y) - shape(r - e, y)) / (2 * e), gy = (shape(r, y + e) - shape(r, y - e)) / (2 * e), l = Math.hypot(gr, gy) || 1
  p[i] -= d * gr / l * x / (r || 1); p[i + 1] -= d * gy / l; p[i + 2] -= d * gr / l * z / (r || 1)
  for (let k = 0; k < 3; k++) q[i + k] += (p[i + k] - q[i + k]) * grip
}
const cells = new Map()
/** 布不能穿過自己 */
function apart() {
  const size = REST * 1.05
  cells.clear()
  const key = (x, y, z) => (Math.floor(x / size) + 512) * 1048576 + (Math.floor(y / size) + 512) * 1024 + Math.floor(z / size) + 512
  for (let i = 0; i < M; i++) { const k = key(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]), c = cells.get(k); if (c) c.push(i); else cells.set(k, [i]) }
  for (let i = 0; i < M; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) {
      const list = cells.get(key(x + a * size, y + b * size, z + c * size))
      if (list) for (const j of list) {
        if (j <= i || (Math.abs(i % N - j % N) < 3 && Math.abs(Math.floor(i / N) - Math.floor(j / N)) < 3)) continue
        const u = p[j * 3] - p[i * 3], v = p[j * 3 + 1] - p[i * 3 + 1], w = p[j * 3 + 2] - p[i * 3 + 2], d = Math.hypot(u, v, w)
        if (d >= size || d < 1e-9) continue
        const f = 0.5 * (size - d) / d
        p[i * 3] -= u * f; p[i * 3 + 1] -= v * f; p[i * 3 + 2] -= w * f
        p[j * 3] += u * f; p[j * 3 + 1] += v * f; p[j * 3 + 2] += w * f
      }
    }
  }
}
const FALL = 900, PRESS = 500, REST_STEPS = 500, high = [PLATE[0], 9, PLATE[2]]
for (let step = 0; step < FALL + PRESS + REST_STEPS; step++) {
  if (step >= FALL) high[1] = Math.max(PLATE[1], 1.1 - (step - FALL) / PRESS * (1.1 - PLATE[1]))
  const slow = step < 200 ? 0.99 : 0.97
  for (let i = 0; i < M * 3; i++) {
    let v = (p[i] - q[i]) * slow
    if (i % 3 === 1) v -= 0.0009
    v = Math.max(-0.02, Math.min(0.02, v))
    q[i] = p[i]; p[i] += v
  }
  for (let n = 0; n < 24; n++) {
    for (let k = 0; k < LL.length; k++) {
      const a = LA[k], b = LB[k], x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], d = Math.sqrt(x * x + y * y + z * z) || 1e-9, f = 0.5 * LK[k] * (d - LL[k]) / d
      p[a] += x * f; p[a + 1] += y * f; p[a + 2] += z * f
      p[b] -= x * f; p[b + 1] -= y * f; p[b + 2] -= z * f
    }
    for (const [i, x, y, z] of pins) { p[i] = x; p[i + 1] = y; p[i + 2] = z }
    if (n % 6 === 5) apart()
    if (n % 3 === 2) for (let i = 0; i < M * 3; i += 3) {
      push(i, POT, full, 0.4)
      if (high[1] < 2) push(i, high, plate, 0.2)
      const x = p[i] - APPLE[0], y = p[i + 1] - APPLE[1], z = p[i + 2] - APPLE[2], d = Math.hypot(x, y, z)
      if (d < APPLE[3] + THICK) { const f = (APPLE[3] + THICK) / d; p[i] = APPLE[0] + x * f; p[i + 1] = APPLE[1] + y * f; p[i + 2] = APPLE[2] + z * f }
      if (p[i + 1] < 0.012) { p[i + 1] = 0.012; for (const k of [0, 2]) p[i + k] -= (p[i + k] - q[i + k]) * 0.6 }      // 貼到桌面就不太會滑，皺摺才留得住
    }
  }
  if (step % 100 === 0) { let m = 0, y = 0; for (let i = 0; i < M * 3; i++) { m = Math.max(m, Math.abs(p[i] - q[i])); if (i % 3 === 1) y = Math.max(y, p[i]) } console.log(step, '移動最多', m.toFixed(4), '最高', y.toFixed(2)) }
}

// 最後磨平一點點，去掉模擬留下的小鋸齒，然後再推出鍋子和盤子
for (let n = 0; n < 2; n++) {
  const old = p.slice()
  for (let j = 1; j < K - 1; j++) for (let i = 1; i < N - 1; i++) for (let k = 0; k < 3; k++) {
    const at = (j * N + i) * 3 + k
    p[at] = 0.6 * old[at] + 0.1 * (old[at - 3] + old[at + 3] + old[at - N * 3] + old[at + N * 3])
  }
}
for (let i = 0; i < M * 3; i += 3) { push(i, POT, pot, 0); push(i, PLATE, plate, 0); p[i + 1] = Math.max(p[i + 1], 0.012) }

const normal = new Float32Array(M * 3), uv = new Float32Array(M * 2), index = []
for (let j = 0; j < K - 1; j++) for (let i = 0; i < N - 1; i++) { const n = j * N + i; index.push(n, n + N, n + 1, n + 1, n + N, n + N + 1) }
for (let t = 0; t < index.length; t += 3) {
  const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3], u = [0, 1, 2].map((k) => p[b + k] - p[a + k]), v = [0, 1, 2].map((k) => p[c + k] - p[a + k])
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  for (const o of [a, b, c]) for (let k = 0; k < 3; k++) normal[o + k] += n[k]
}
for (let i = 0; i < M * 3; i += 3) { const l = Math.hypot(normal[i], normal[i + 1], normal[i + 2]) || 1; for (let k = 0; k < 3; k++) normal[i + k] /= l }
for (let i = 0; i < M; i++) uv.set([i % N / (N - 1), Math.floor(i / N) / (K - 1)], i * 2)

/** 最簡單的 PNG */
function png(file, size, at) {
  const raw = Buffer.alloc((size * 3 + 1) * size)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set(at(x, y).map((v) => Math.max(0, Math.min(255, Math.round(v)))), y * (size * 3 + 1) + 1 + x * 3)
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]); let c = 0xffffffff; for (const v of b) c = table[(c ^ v) & 255] ^ (c >>> 8); const head = Buffer.alloc(4), tail = Buffer.alloc(4); head.writeUInt32BE(data.length); tail.writeUInt32BE((c ^ 0xffffffff) >>> 0); return Buffer.concat([head, b, tail]) }
  const info = Buffer.alloc(13); info.writeUInt32BE(size, 0); info.writeUInt32BE(size, 4); info.set([8, 2], 8)
  writeFileSync(join(OUT, file), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', info), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]))
}
// 亞麻布：每條紗的粗細深淺都不一樣，靠邊有縫線
const SIZE = 2048, THREADS = 256, yarn = () => Float32Array.from({ length: THREADS }, () => Math.random()), warp = yarn(), weft = yarn(), step = SIZE / THREADS
const hem = (x, y) => { const d = Math.min(x, y, SIZE - 1 - x, SIZE - 1 - y); return d > 38 && d < 44 ? 0.86 : 1 }
png('color.png', SIZE, (x, y) => { const v = (0.965 + 0.05 * (warp[Math.floor(x / step)] + weft[Math.floor(y / step)] - 1)) * hem(x, y); return [214 * v, 205 * v, 188 * v] })
png('normal.png', 1024, (x, y) => { const s = 1024 / THREADS, a = Math.floor(x / s), b = Math.floor(y / s), over = (a + b) % 2, u = (x % s + 0.5) / s - 0.5, v = (y % s + 0.5) / s - 0.5; return [128 + (over ? 60 : 24) * u * 2, 128 + (over ? 24 : 60) * v * 2, 250] })
png('rough.png', 64, () => [0, 242, 0])

const parts = [Buffer.from(new Float32Array(p).buffer), Buffer.from(normal.buffer), Buffer.from(uv.buffer), Buffer.from(new Uint32Array(index).buffer)]
let from = 0
const bufferViews = parts.map((b) => { const v = { buffer: 0, byteOffset: from, byteLength: b.length }; from += b.length; return v })
writeFileSync(join(OUT, 'a.bin'), Buffer.concat(parts))
writeFileSync(join(OUT, 'a.gltf'), JSON.stringify({
  asset: { version: '2.0' }, buffers: [{ uri: 'a.bin', byteLength: from }], bufferViews,
  accessors: [['VEC3', M, 5126], ['VEC3', M, 5126], ['VEC2', M, 5126], ['SCALAR', index.length, 5125]].map(([type, count, componentType], bufferView) => ({ type, count, componentType, bufferView })),
  images: ['color', 'normal', 'rough'].map((n) => ({ uri: n + '.png' })), textures: [0, 1, 2].map((source) => ({ source })),
  materials: [{ name: 'cloth', normalTexture: { index: 1 }, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 2 } } }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
}))
const low = [0, 1, 2].map((k) => { let m = Infinity; for (let i = k; i < M * 3; i += 3) m = Math.min(m, p[i]); return m }), top = [0, 1, 2].map((k) => { let m = -Infinity; for (let i = k; i < M * 3; i += 3) m = Math.max(m, p[i]); return m })
console.log('scenes.ts 要填的位置：', { x: +((low[0] + top[0]) / 2).toFixed(4), z: +((low[2] + top[2]) / 2).toFixed(4), y: +low[1].toFixed(4), scale: +(Math.max(top[0] - low[0], top[2] - low[2]) / 2).toFixed(4) }, '範圍', low.map((v) => v.toFixed(2)), top.map((v) => v.toFixed(2)))
