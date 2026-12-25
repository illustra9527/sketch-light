// 把 glTF 掃描模型轉成觀察台用的格式：public/scan/名稱.bin（頂點、三角形、加速用的分組）與貼圖
// 用法：node tools/scan.mjs <模型.gltf> <名稱> [選項]（需要 ffmpeg）
//   --mesh=2      檔案裡有好幾個物件時，用第幾個（從 0 開始）
//   --lay         直立的物件放倒，長邊朝左右，並轉到重心最低、真的放得穩的姿勢
//   --parts=a,b,glass  物件由好幾種材質組成時，用材質名稱的關鍵字列出要哪幾個（最多四個），貼圖會拼成一張。
//                 計算時不處理透明，所以 glass 會當成深色亮面，並去掉看不到的內壁
//   --smooth=80   整平的程度；亮面、表面本來就光滑的用大一點，有稜線或皺紋的用小一點
// 這幾個來自 polyhaven.com（CC0），用 2K 版本：
//   apple  food_apple_01 --smooth=80
//   lemon  lemon --lay --smooth=12
//   banana bananas --mesh=2 --smooth=2
//   pear   food_pears_asian_01 --mesh=2 --smooth=40
//   jug    jug_01 --smooth=0
//   bottle wine_bottles_01 --mesh=0 --parts=seal_cork,ftero_vinea_02,glass --smooth=0
// 三角形太多的先用 tools/slim.mjs 減量，來源和選項寫在該檔開頭：
//   pumpkin --smooth=15
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gzipSync } from 'node:zlib'

const [, , file, name, ...rest] = process.argv, option = Object.fromEntries(rest.map((o) => o.replace('--', '').split('='))), dir = dirname(file), OUT = 'public/scan'
const FF = process.env.FFMPEG ?? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg'
mkdirSync(OUT, { recursive: true })
const gltf = JSON.parse(readFileSync(file)), bin = readFileSync(join(dir, gltf.buffers[0].uri))
const read = (n) => {
  const a = gltf.accessors[n], v = gltf.bufferViews[a.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type]
  const from = bin.byteOffset + (v.byteOffset ?? 0) + (a.byteOffset ?? 0)
  return new { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType](bin.buffer.slice(from, from + a.count * size * (a.componentType === 5123 ? 2 : 4)))
}
const all = gltf.meshes[Number(option.mesh ?? 0)].primitives, keys = option.parts?.split(',')
const parts = keys ? keys.map((key) => all.find((p) => gltf.materials[p.material].name.includes(key))) : [all[0]]
const P = [], N = [], UV = [], isGlass = (cell) => keys?.[cell] === 'glass'
let I = []
parts.forEach(({ attributes, indices }, cell) => {
  const start = P.length / 3, p = read(attributes.POSITION), n = read(attributes.NORMAL), uv = read(attributes.TEXCOORD_0), list = read(indices)
  // 封口和酒標緊貼著瓶身，往外推一點點才不會互相穿插
  P.push(...p.map((v, i) => v + (keys && !isGlass(cell) ? 2.5e-4 : 0) * n[i]))
  N.push(...n)
  // 拼成 2×2 的一張貼圖；玻璃那格是單一顏色，縮在中間就好
  uv.forEach((v, i) => UV.push(!keys ? v : ((isGlass(cell) ? 0.4 + v * 0.2 : v) + (i % 2 ? cell >> 1 : cell & 1)) / 2))
  const high = Math.max(...p.filter((_, i) => i % 3 === 1))
  for (let t = 0; t < list.length; t += 3) {
    const c = [0, 1, 2].map((k) => list[t + k]), sum = (v, k) => c.reduce((s, i) => s + v[i * 3 + k], 0) / 3, r = Math.hypot(sum(p, 0), sum(p, 2))
    const inner = sum(n, 0) * sum(p, 0) + sum(n, 2) * sum(p, 2) < -0.1 * r || (sum(n, 1) > 0.5 && sum(p, 1) < high * 0.1)
    if (!isGlass(cell) || !inner) I.push(...c.map((i) => start + i))
  }
})
if ('lay' in option) {
  const turn = (v, a, x, y) => { const c = Math.cos(a), s = Math.sin(a); for (let i = 0; i < v.length; i += 3) [v[i + x], v[i + y]] = [c * v[i + x] - s * v[i + y], s * v[i + x] + c * v[i + y]] }
  for (const v of [P, N]) turn(v, -Math.PI / 2, 0, 1)
  const middle = [0, 1, 2].map((k) => { let s = 0; for (let i = k; i < P.length; i += 3) s += P[i]; return s / P.length * 3 })
  let best = [Infinity]
  for (let a = -40; a <= 40; a += 2) for (let b = 0; b < 360; b += 5) {
    const [ca, sa, cb, sb] = [Math.cos(a * Math.PI / 180), Math.sin(a * Math.PI / 180), Math.cos(b * Math.PI / 180), Math.sin(b * Math.PI / 180)]
    let low = 0      // 先繞長軸滾 b 度，再左右傾 a 度；重心離最低點越近越穩
    for (let i = 0; i < P.length; i += 3) { const [x, y, z] = [P[i] - middle[0], P[i + 1] - middle[1], P[i + 2] - middle[2]]; low = Math.min(low, sa * x + ca * (cb * y - sb * z)) }
    if (-low < best[0]) best = [-low, a, b]
  }
  for (const v of [P, N]) { turn(v, best[2] * Math.PI / 180, 1, 2); turn(v, best[1] * Math.PI / 180, 0, 1) }
  console.log('放倒：左右傾', best[1], '度，滾', best[2], '度')
}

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
const smooth = Number(option.smooth ?? 80)
for (let n = 0; n < smooth; n++) facing = even(facing, 0.6).map(unit)
for (let n = 0; n < smooth * 0.4; n++) places = even(even(places, 0.5), -0.52)      // 一縮一放，整平但不變小
// 果梗這種細的地方整平後方向會差很多，保留原樣。周圍一起平均，交接處才不會有接縫
let keep = facing.map((v, i) => [Math.min(1, Math.max(0, (0.97 - v[0] * was[i][0] - v[1] * was[i][1] - v[2] * was[i][2]) / 0.12))])
for (let n = 0; n < 12; n++) keep = even(keep, 0.5)
keep = keep.map(([v]) => Math.min(1, Math.max(0, (v - 0.25) / 0.3)))
// 只留下垂直表面的移動，頂點往旁邊跑的話貼圖會被拉歪
places = places.map((v, i) => { const n = facing[i], d = (1 - keep[i]) * v.reduce((s, c, k) => s + (c - before[i][k]) * n[k], 0); return before[i].map((c, k) => c + d * n[k]) })
facing = facing.map((v, i) => unit(v.map((c, k) => c + keep[i] * (was[i][k] - c))))
home.forEach((h, i) => { for (let k = 0; k < 3; k++) { P[i * 3 + k] = places[h][k]; N[i * 3 + k] = facing[h][k] } })

const count = P.length / 3

// 放到原點：底部貼地、水平置中、最寬處半徑 1（太高的瓶子以高度為準），和公式捏的物件同一個尺度
const low = [0, 1, 2].map((k) => Math.min(...P.filter((_, i) => i % 3 === k))), high = [0, 1, 2].map((k) => Math.max(...P.filter((_, i) => i % 3 === k)))
const size = Math.min(2 / Math.max(high[0] - low[0], high[2] - low[2]), 3.9 / (high[1] - low[1])), move = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2]
const sign = (v) => (v < 0 ? -1 : 1), xyz = [[], [], []], turned = [[], []]
for (let i = 0; i < count; i++) {
  for (let k = 0; k < 3; k++) xyz[k].push(Math.round((P[i * 3 + k] - move[k]) * size * 8192))
  const n = N.slice(i * 3, i * 3 + 3), l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2])
  let [x, y] = [n[0] / l, n[1] / l]
  if (n[2] < 0) [x, y] = [(1 - Math.abs(y)) * sign(x), (1 - Math.abs(x)) * sign(y)]
  turned[0].push(Math.round(x * 2047) * 16); turned[1].push(Math.round(y * 2047) * 16)
}

// 包圍盒樹：每次沿著最划算的方向切成兩半，直到每盒只剩一個三角形
const at = (t, c, k) => xyz[k][I[t * 3 + c]], tris = Array.from({ length: I.length / 3 }, (_, i) => i)
const box = (list) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const t of list) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], at(t, c, k)); b[k + 3] = Math.max(b[k + 3], at(t, c, k)) } return b }
const area = (b) => { const [x, y, z] = [b[3] - b[0], b[4] - b[1], b[5] - b[2]]; return x * y + y * z + z * x }
const nodes = [], order = []
let deepest = 0
function build(n, list, depth) {
  deepest = Math.max(deepest, depth)
  const b = box(list)
  if (list.length === 1) { nodes[n] = 32768 + order.length; order.push(list[0]); return }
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
  nodes[n] = child; nodes.push(null, null)
  build(child, best[1], depth + 1); build(child + 1, best[2], depth + 1)
}
nodes.push(null); build(0, tris, 0)
if (count > 65535 || nodes.length > 32768) throw new Error('模型太大：頂點要在 65535、三角形要在 16384 以內')
// 同一種數值排在一起，壓縮後比較小。展開的程式在 src/scan.ts
const columns = [new Uint32Array([count, order.length, nodes.length]), new Int16Array(xyz.flat()), new Int16Array(turned.flat()),
  new Uint16Array([0, 1].flatMap((k) => Array.from({ length: count }, (_, i) => Math.min(1, Math.max(0, UV[i * 2 + k])) * 65535))),
  new Uint16Array([0, 1, 2].flatMap((k) => order.map((t) => I[t * 3 + k]))), new Uint16Array(nodes)]
writeFileSync(`${OUT}/${name}.bin`, gzipSync(Buffer.concat(columns.map((a) => Buffer.from(a.buffer))), { level: 9 }))

// 每種貼圖：從材質裡取哪一張、玻璃那格用什麼顏色、輸出多大、最後怎麼處理
function webp(to, pick, glass, size, quality, each, last) {
  const cell = keys ? size / 2 : size, inputs = [], filters = []
  for (let i = 0; i < (keys ? 4 : 1); i++) {
    const texture = !isGlass(i) && parts[i] && pick(gltf.materials[parts[i].material])
    inputs.push(...texture ? ['-i', join(dir, gltf.images[gltf.textures[texture.index].source].uri)] : ['-f', 'lavfi', '-i', `color=${glass}:s=${cell}x${cell}`])
    filters.push(`[${i}]scale=${cell}:${cell}:flags=area,format=gbrp,setsar=1${texture ? each : ''}[c${i}]`)
  }
  filters.push(keys ? '[c0][c1][c2][c3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[all]' : '[c0]null[all]', `[all]${last}[out]`)
  execFileSync(FF, ['-v', 'error', '-y', ...inputs, '-filter_complex', filters.join(';'), '-map', '[out]', '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(quality), `${OUT}/${name}-${to}.webp`])
}
// 顏色有兩種大小：單獨擺放用大的，好幾個物件的組合用小的。酒標去背的地方是黑色，換成玻璃的顏色
for (const [to, size] of [['color', 2048], ['color-small', 1024]]) webp(to, (m) => m.pbrMetallicRoughness.baseColorTexture, '0x16221a', size, 82, keys ? ",lutrgb=r='max(val,22)':g='max(val,34)':b='max(val,26)'" : '', 'null')
// 整平過的模型，凹凸貼圖要減掉模糊的版本，只留細節；沒整平的保留全部，例如香蕉的稜線
webp('normal', (m) => m.normalTexture, '0x8080ff', 1024, 88, '', smooth > 5 ? "split[a][b];[b]gblur=sigma=10[c];[a][c]blend=all_mode=grainextract,lutrgb=r='128+(val-128)*0.7':g='128+(val-128)*0.7'" : 'null')
webp('rough', (m) => m.pbrMetallicRoughness.metallicRoughnessTexture, '0x1c1c1c', 1024, 75, '', 'extractplanes=g')

const h = (high[1] - low[1]) * size, far = Math.max(...xyz[0].map((x, i) => Math.hypot(x / 8192, xyz[1][i] / 8192 - h / 2, xyz[2][i] / 8192)))
console.log(name, { 三角形: tris.length, 樹深: deepest }, 'scenes.ts 要填：', { bound: +(far + 0.01).toFixed(3), lift: +(h / 2).toFixed(3) })
for (const f of ['.bin', '-color.webp', '-color-small.webp', '-normal.webp', '-rough.webp']) console.log(name + f, Math.round(statSync(`${OUT}/${name}${f}`).size / 1024), 'KB')
