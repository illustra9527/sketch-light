// 把 glTF 掃描模型轉成觀察台用的格式：public/scan/名稱.bin（頂點、三角形、加速用的包圍盒樹）與三張貼圖
// 用法：node tools/scan.mjs <模型.gltf> <名稱>（需要 ffmpeg）
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

const [, , file, name] = process.argv, dir = dirname(file), OUT = 'public/scan'
const FF = process.env.FFMPEG ?? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
mkdirSync(OUT, { recursive: true })
const gltf = JSON.parse(readFileSync(file)), bin = readFileSync(join(dir, gltf.buffers[0].uri))
const read = (n) => {
  const a = gltf.accessors[n], v = gltf.bufferViews[a.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]
  const from = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
  return new { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType](bin.buffer.slice(from, from + a.count * size * (a.componentType === 5123 ? 2 : 4)))
}
const { attributes, indices, material } = gltf.meshes[0].primitives[0]
const P = [...read(attributes.POSITION)], N = [...read(attributes.NORMAL)], UV = [...read(attributes.TEXCOORD_0)]
let I = [...read(indices)]

// 掃描的表面帶有雜訊，明暗交界會變得坑坑疤疤。這裡把大曲面整平，只留大的形狀，細節交給凹凸貼圖。
// 貼圖接縫兩側是同一個位置的不同頂點，要一起處理，否則會裂開
const same = {}, home = []
for (let i = 0; i < P.length / 3; i++) { const key = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].map((v) => Math.round(v * 1e6)); home[i] = same[key] ??= i }
// 鄰點的份量依三角形的形狀算（cotangent 權重），三角形大小不一時才不會偏向密集的那邊
const near = home.map(() => new Map())
for (let t = 0; t < I.length; t += 3) for (let k = 0; k < 3; k++) {
  const [a, b, c] = [0, 1, 2].map((j) => home[I[t + (k + j) % 3]]), u = [0, 1, 2].map((j) => P[a * 3 + j] - P[c * 3 + j]), v = [0, 1, 2].map((j) => P[b * 3 + j] - P[c * 3 + j])
  const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
  const w = Math.min(5, Math.max(0.02, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (area || 1e-12)))
  near[a].set(b, (near[a].get(b) ?? 0) + w); near[b].set(a, (near[b].get(a) ?? 0) + w)
}
const weight = near.map((m) => [...m.values()].reduce((x, y) => x + y, 0))
const sums = home.map(() => [0, 0, 0])
home.forEach((h, i) => { for (let k = 0; k < 3; k++) sums[h][k] += N[i * 3 + k] })
const even = (v, share) => v.map((x, i) => near[i].size ? x.map((c, k) => { let s = 0; for (const [j, w] of near[i]) s += w * v[j][k]; return c + share * (s / weight[i] - c) }) : x)
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l) }
let places = home.map((_, i) => P.slice(i * 3, i * 3 + 3)), facing = sums.map(unit)
const before = places, was = facing
for (let n = 0; n < 80; n++) facing = even(facing, 0.6).map(unit)
for (let n = 0; n < 30; n++) places = even(even(places, 0.5), -0.52)      // 一縮一放，整平但不變小
// 果梗這種細的地方整平後方向會差很多，保留原樣。周圍一起平均，交接處才不會有接縫
let keep = facing.map((v, i) => [Math.min(1, Math.max(0, (0.97 - v[0] * was[i][0] - v[1] * was[i][1] - v[2] * was[i][2]) / 0.12))])
for (let n = 0; n < 12; n++) keep = even(keep, 0.5)
keep = keep.map(([v]) => Math.min(1, Math.max(0, (v - 0.25) / 0.3)))
// 只留下垂直表面的移動，頂點往旁邊跑的話貼圖會被拉歪
places = places.map((v, i) => { const n = facing[i], d = (1 - keep[i]) * v.reduce((s, c, k) => s + (c - before[i][k]) * n[k], 0); return before[i].map((c, k) => c + d * n[k]) })
facing = facing.map((v, i) => unit(v.map((c, k) => c + keep[i] * (was[i][k] - c))))
home.forEach((h, i) => { for (let k = 0; k < 3; k++) { P[i * 3 + k] = places[h][k]; N[i * 3 + k] = facing[h][k] } })

// 每個三角形切成四個，新的點順著兩端的法線往外推到曲面上，輪廓才不會有稜角
const middle = {}
const mid = (a, b) => middle[[Math.min(a, b), Math.max(a, b)]] ??= (() => {
  const k3 = [0, 1, 2], pa = k3.map((k) => P[a * 3 + k]), pb = k3.map((k) => P[b * 3 + k]), na = k3.map((k) => N[a * 3 + k]), nb = k3.map((k) => N[b * 3 + k])
  const m = k3.map((k) => (pa[k] + pb[k]) / 2), dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
  const da = dot(m.map((v, k) => v - pa[k]), na), db = dot(m.map((v, k) => v - pb[k]), nb), n = k3.map((k) => na[k] + nb[k]), l = Math.hypot(...n) || 1
  P.push(...m.map((v, k) => v - (da * na[k] + db * nb[k]) / 4))
  N.push(...n.map((v) => v / l))
  UV.push((UV[a * 2] + UV[b * 2]) / 2, (UV[a * 2 + 1] + UV[b * 2 + 1]) / 2)
  return P.length / 3 - 1
})()
const finer = []
for (let t = 0; t < I.length; t += 3) {
  const [a, b, c] = [I[t], I[t + 1], I[t + 2]], [x, y, z] = [mid(a, b), mid(b, c), mid(c, a)]
  finer.push(a, x, z, x, b, y, z, y, c, x, y, z)
}
I = finer
const count = P.length / 3

// 放到原點：底部貼地、水平置中、最寬處半徑 1，和公式捏的物件同一個尺度
const low = [0, 1, 2].map((k) => Math.min(...P.filter((_, i) => i % 3 === k))), high = [0, 1, 2].map((k) => Math.max(...P.filter((_, i) => i % 3 === k)))
const size = 2 / Math.max(high[0] - low[0], high[2] - low[2]), move = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2]
const verts = new ArrayBuffer(count * 32), vf = new Float32Array(verts), vs = new Int16Array(verts)
for (let i = 0; i < count; i++) {
  for (let k = 0; k < 3; k++) vf[i * 8 + k] = (P[i * 3 + k] - move[k]) * size
  const n = N.slice(i * 3, i * 3 + 3), l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]), sign = (v) => (v < 0 ? -1 : 1)
  let [x, y] = [n[0] / l, n[1] / l]
  if (n[2] < 0) [x, y] = [(1 - Math.abs(y)) * sign(x), (1 - Math.abs(x)) * sign(y)]
  vs.set([Math.round(x * 32767), Math.round(y * 32767)], i * 16 + 6)
  vf.set([UV[i * 2], UV[i * 2 + 1]], i * 8 + 4)
}

// 包圍盒樹：每次沿著最划算的方向切成兩半，直到每盒不超過 4 個三角形
const at = (t, c, k) => vf[I[t * 3 + c] * 8 + k], tris = Array.from({ length: I.length / 3 }, (_, i) => i)
const box = (list) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const t of list) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], at(t, c, k)); b[k + 3] = Math.max(b[k + 3], at(t, c, k)) } return b }
const area = (b) => { const [x, y, z] = [b[3] - b[0], b[4] - b[1], b[5] - b[2]]; return x * y + y * z + z * x }
const nodes = [], order = []
let deepest = 0
function build(n, list, depth) {
  deepest = Math.max(deepest, depth)
  const b = box(list)
  if (list.length <= 4) { nodes[n] = [b, order.length, list.length]; order.push(...list); return }
  let best = [Infinity]
  for (let k = 0; k < 3; k++) {
    const sorted = [...list].sort((p, q) => at(p, 0, k) + at(p, 1, k) + at(p, 2, k) - at(q, 0, k) - at(q, 1, k) - at(q, 2, k))
    for (let s = 1; s < 12; s++) {
      const cut = Math.round(list.length * s / 12)
      if (!cut || cut === list.length) continue
      const l = sorted.slice(0, cut), r = sorted.slice(cut), cost = area(box(l)) * l.length + area(box(r)) * r.length
      if (cost < best[0]) best = [cost, l, r]
    }
  }
  const child = nodes.length
  nodes[n] = [b, child, 0]; nodes.push(null, null)
  build(child, best[1], depth + 1); build(child + 1, best[2], depth + 1)
}
nodes.push(null); build(0, tris, 0)
const tree = new ArrayBuffer(nodes.length * 32), tf = new Float32Array(tree), tu = new Uint32Array(tree)
nodes.forEach(([b, first, n], i) => { tf.set(b.slice(0, 3), i * 8); tu[i * 8 + 3] = first; tf.set(b.slice(3), i * 8 + 4); tu[i * 8 + 7] = n })
const corners = new Uint32Array(order.flatMap((t) => [I[t * 3], I[t * 3 + 1], I[t * 3 + 2], 0]))
const h = (high[1] - low[1]) * size, bound = 0.01 + Math.max(...Array.from({ length: count }, (_, i) => Math.hypot(vf[i * 8], vf[i * 8 + 1] - h / 2, vf[i * 8 + 2])))
// 標頭：三角形、包圍盒樹從第幾格開始（一格 16 位元組），中心高度、半徑
const head = new ArrayBuffer(16)
new Uint32Array(head).set([1 + count * 2, 1 + count * 2 + tris.length])
new Float32Array(head).set([h / 2, bound], 2)
writeFileSync(`${OUT}/${name}.bin`, gzipSync(Buffer.concat([new Uint8Array(head), new Uint8Array(verts), corners, new Uint8Array(tree)].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))), { level: 9 }))

const m = gltf.materials[material], image = (t) => join(dir, gltf.images[gltf.textures[t.index].source].uri)
const webp = (from, to, q, filter = 'null') => execFileSync(FF, ['-v', 'error', '-y', '-i', from, '-vf', filter, '-c:v', 'libwebp', '-quality', String(q), `${OUT}/${name}-${to}.webp`])
webp(image(m.pbrMetallicRoughness.baseColorTexture), 'color', 82)
webp(image(m.normalTexture), 'normal', 88)
webp(image(m.pbrMetallicRoughness.metallicRoughnessTexture), 'rough', 75, 'format=gbrp,extractplanes=g')

console.log(name, { 頂點: count, 三角形: tris.length, 節點: nodes.length, 樹深: deepest, bound: +bound.toFixed(3), lift: +(h / 2).toFixed(3) })
for (const f of ['.bin', '-color.webp', '-normal.webp', '-rough.webp']) console.log(name + f, Math.round(statSync(`${OUT}/${name}${f}`).size / 1024), 'KB')
