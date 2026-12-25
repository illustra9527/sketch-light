// 三角形太多的掃描檔（.glb）先用這個減量，再交給 tools/scan.mjs：三角形減到一萬多個，減掉的起伏改存成凹凸貼圖
// 用法：node tools/slim.mjs <模型.glb> <輸出資料夾> [選項]，再用 node tools/scan.mjs <輸出資料夾>/a.gltf <名稱> --smooth=0（需要 ffmpeg）
//   --faces=15000  留下幾個三角形
//   --skip=字      名稱有這個字的物件不要，例如一起掃進去的地板
//   --soft=8       大形的法線平均幾次：越大，石膏白和明暗交界越乾淨；有稜角的東西用小一點
//   --rough=0.5    粗糙度，越小越亮
//   --press=x,z,半徑,高度  把這個範圍裡高過這個高度的地方壓平（原始模型的座標），例如要換掉的蒂頭
// 目前用到的（CC BY 4.0，作者要寫在 README 最下面）。網址最後那串是編號，檔案從 Objaverse 資料集下載，貼圖是 1K：
//   pumpkin https://sketchfab.com/3d-models/pumpkin-5866a5b13bac4a01918d2b1eb80ad2ff --skip=Plane --soft=10 --rough=0.42 --press=0.038,0.055,0.12,1.03
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { MeshoptSimplifier } from 'meshoptimizer'

const [, , file, out, ...rest] = process.argv, option = Object.fromEntries(rest.map((o) => o.replace('--', '').split('=')))
const FF = process.env.FFMPEG ?? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg', SIZE = 2048
mkdirSync(out, { recursive: true })
const glb = readFileSync(file), head = 20 + glb.readUInt32LE(12), gltf = JSON.parse(glb.subarray(20, head)), bin = glb.subarray(head + 8)
const read = (n) => {
  const a = gltf.accessors[n], v = gltf.bufferViews[a.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type], Kind = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
  const from = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), step = v.byteStride ?? size * Kind.BYTES_PER_ELEMENT, to = new Kind(a.count * size)
  for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) to[i * size + k] = bin[{ 5123: 'readUInt16LE', 5125: 'readUInt32LE', 5126: 'readFloatLE' }[a.componentType]](from + i * step + k * Kind.BYTES_PER_ELEMENT)
  return to
}

// 把每個物件依擺放的位置轉好，合成一個；同一點、同一個貼圖位置的頂點併在一起
const P = [], N = [], UV = [], I = [], known = new Map()
let picture
const times = (a, b) => a.map((_, i) => [0, 1, 2, 3].reduce((s, k) => s + a[k * 4 + i % 4] * b[(i >> 2) * 4 + k], 0))
const matrix = ({ matrix: m, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }) => m ?? [
  (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
  2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, ...t, 1]
function walk(n, above) {
  const node = gltf.nodes[n], m = times(above, matrix(node)), mesh = gltf.meshes[node.mesh]
  if (mesh && !(option.skip && mesh.name.includes(option.skip))) for (const { attributes, indices, material } of mesh.primitives) {
    const p = read(attributes.POSITION), normal = read(attributes.NORMAL), uv = read(attributes.TEXCOORD_0), list = read(indices), { pbrMetallicRoughness: a, extensions: b } = gltf.materials[material]
    picture ??= a?.baseColorTexture ?? b?.KHR_materials_pbrSpecularGlossiness.diffuseTexture
    const turn = (v, i, move) => [0, 1, 2].map((r) => m[r] * v[i * 3] + m[4 + r] * v[i * 3 + 1] + m[8 + r] * v[i * 3 + 2] + (move ? m[12 + r] : 0))
    const to = Array.from({ length: p.length / 3 }, (_, i) => {
      const key = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]].join()
      if (!known.has(key)) { known.set(key, P.length / 3); P.push(...turn(p, i, true)); N.push(...turn(normal, i)); UV.push(uv[i * 2], uv[i * 2 + 1]) }
      return known.get(key)
    })
    for (let t = 0; t < list.length; t += 3) { const [x, y, z] = [to[list[t]], to[list[t + 1]], to[list[t + 2]]]; if (x !== y && y !== z && z !== x) I.push(x, y, z) }
  }
  for (const c of node.children ?? []) walk(c, m)
}
for (const n of gltf.scenes[gltf.scene ?? 0].nodes) walk(n, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])

if (option.press) {
  const [x, z, r, top] = option.press.split(',').map(Number)
  for (let i = 0; i < P.length; i += 3) if (Math.hypot(P[i] - x, P[i + 2] - z) < r && P[i + 1] > top) { P[i + 1] = top; N.splice(i, 3, 0, 1, 0) }
}

// 掃描常有飄在旁邊的碎屑，只留下最大的一塊
{
  const root = new Map(), at = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].map((c) => c.toFixed(6)).join(), find = (k) => { while (root.get(k) !== k) { root.set(k, root.get(root.get(k))); k = root.get(k) } return k }
  const keys = I.map(at), size = new Map()
  for (const k of keys) root.set(k, k)
  for (let t = 0; t < keys.length; t += 3) { root.set(find(keys[t + 1]), find(keys[t])); root.set(find(keys[t + 2]), find(keys[t])) }
  for (let t = 0; t < keys.length; t += 3) size.set(find(keys[t]), (size.get(find(keys[t])) ?? 0) + 1)
  const most = [...size].reduce((a, b) => (b[1] > a[1] ? b : a))[0], list = I.splice(0)
  for (let t = 0; t < list.length; t += 3) if (find(keys[t]) === most) I.push(list[t], list[t + 1], list[t + 2])
  console.log('去掉碎屑', size.size - 1, '塊')
}

// 大形的法線：和鄰點平均。貼圖接縫兩側是同一點，要一起算
const count = P.length / 3, spot = new Map(), home = Array.from({ length: count }, (_, i) => { const key = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]].join(); if (!spot.has(key)) spot.set(key, i); return spot.get(key) })
const unit = (v, i) => { const l = Math.hypot(v[i], v[i + 1], v[i + 2]) || 1; v[i] /= l; v[i + 1] /= l; v[i + 2] /= l }
const gather = (from, into) => { for (let i = 0; i < count; i++) if (home[i] !== i) for (let k = 0; k < 3; k++) into[home[i] * 3 + k] += from[i * 3 + k] }
const sharp = Float32Array.from(N)
gather(N, sharp)
for (let i = 0; i < count; i++) unit(sharp, i * 3)
let soft = sharp.slice()
for (let n = 0; n < Number(option.soft ?? 8); n++) {
  const next = soft.slice()
  for (let t = 0; t < I.length; t++) { const a = home[I[t]], b = home[I[t - t % 3 + (t + 1) % 3]]; for (let k = 0; k < 3; k++) { next[a * 3 + k] += soft[b * 3 + k]; next[b * 3 + k] += soft[a * 3 + k] } }
  for (let i = 0; i < count; i++) unit(next, i * 3)
  soft = next
}
for (const v of [sharp, soft]) for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) v[i * 3 + k] = v[home[i] * 3 + k]

await MeshoptSimplifier.ready
const [few, error] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(I), new Float32Array(P), 3, soft, 3, [0.3, 0.3, 0.3], null, Number(option.faces ?? 15000) * 3, 0.1)

// 凹凸貼圖：在貼圖上逐格比較「原本的法線」和「減量後的法線」，差多少就記多少
/** 把每個三角形畫到貼圖上，每一格呼叫 each(第幾格, 三個頂點, 三個頂點的份量) */
function paint(list, each) {
  for (let t = 0; t < list.length; t += 3) {
    const v = [list[t], list[t + 1], list[t + 2]], [ax, ay, bx, by, cx, cy] = v.flatMap((i) => [UV[i * 2] * SIZE - 0.5, UV[i * 2 + 1] * SIZE - 0.5]), area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
    if (!area) continue
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.7)); y <= Math.min(SIZE - 1, Math.max(ay, by, cy) + 0.7); y++) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.7)); x <= Math.min(SIZE - 1, Math.max(ax, bx, cx) + 0.7); x++) {
      const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area, slack = 0.7 / Math.sqrt(Math.abs(area))
      if (b > -slack && c > -slack && b + c < 1 + slack) each(y * SIZE + x, v, [1 - b - c, b, c])
    }
  }
}
const fine = new Float32Array(SIZE * SIZE * 3), tilt = new Uint8Array(SIZE * SIZE * 3).fill(128), done = new Uint8Array(SIZE * SIZE)
paint(I, (at, v, w) => { for (let k = 0; k < 3; k++) fine[at * 3 + k] = v.reduce((s, i, j) => s + sharp[i * 3 + k] * w[j], 0) })
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((c) => c / l) }
paint(few, (at, v, w) => {
  const d = [0, 1, 2].map((k) => fine[at * 3 + k])
  if (!dot(d, d)) return
  // 方向的算法要和 scan.wgsl 的 scanSkin 相同
  const p = v.map((i) => P.slice(i * 3, i * 3 + 3)), e1 = p[1].map((c, k) => c - p[0][k]), e2 = p[2].map((c, k) => c - p[0][k]), [u1, u2] = [1, 2].map((j) => [0, 1].map((k) => UV[v[j] * 2 + k] - UV[v[0] * 2 + k]))
  const side = Math.sign(u1[0] * u2[1] - u2[0] * u1[1]), n = norm([0, 1, 2].map((k) => v.reduce((s, i, j) => s + soft[i * 3 + k] * w[j], 0)))
  const flat = (a) => { const s = dot(n, a); return norm(a.map((c, k) => c - n[k] * s)) }
  const x = flat(e1.map((c, k) => (c * u2[1] - e2[k] * u1[1]) * side)), y = flat(e2.map((c, k) => (c * u1[0] - e1[k] * u2[0]) * side)), up = Math.max(dot(d, n), 0.2)
  const code = (c) => Math.round(Math.min(1, Math.max(-1, c / up)) * 127 + 128)
  tilt[at * 3] = code(dot(d, x)); tilt[at * 3 + 1] = code(-dot(d, y)); tilt[at * 3 + 2] = 255; done[at] = 1
})
// 貼圖邊緣往外補幾格，縮小時才不會混到空白
for (let n = 0; n < 12; n++) {
  const old = done.slice()
  for (let i = SIZE; i < SIZE * (SIZE - 1); i++) if (!old[i]) for (const j of [i - 1, i + 1, i - SIZE, i + SIZE]) if (old[j]) { tilt.copyWithin(i * 3, j * 3, j * 3 + 3); done[i] = 1; break }
}
const png = (name, size, data) => execFileSync(FF, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${size}x${size}`, '-i', '-', join(out, name)], { input: data })
png('normal.png', SIZE, tilt)
png('rough.png', 16, new Uint8Array(16 * 16 * 3).fill(Math.round(Number(option.rough ?? 0.5) * 255)))
const image = gltf.images[gltf.textures[picture.index].source], view = gltf.bufferViews[image.bufferView], color = `color.${image.mimeType.split('/')[1]}`
writeFileSync(join(out, color), bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength))

// 只留用得到的頂點，寫成 scan.mjs 讀得懂的 glTF
const kept = [...new Set(few)], place = new Map(kept.map((v, i) => [v, i])), take = (from, size) => Float32Array.from(kept.flatMap((v) => Array.from(from.slice(v * size, v * size + size))))
const parts = [take(P, 3), take(soft, 3), take(UV, 2), Uint32Array.from(few, (v) => place.get(v))], bytes = parts.map((a) => Buffer.from(a.buffer))
writeFileSync(join(out, 'a.bin'), Buffer.concat(bytes))
writeFileSync(join(out, 'a.gltf'), JSON.stringify({
  asset: { version: '2.0' }, buffers: [{ uri: 'a.bin', byteLength: bytes.reduce((s, b) => s + b.length, 0) }],
  bufferViews: bytes.map((b, i) => ({ buffer: 0, byteOffset: bytes.slice(0, i).reduce((s, x) => s + x.length, 0), byteLength: b.length })),
  accessors: parts.map((a, i) => ({ bufferView: i, componentType: i < 3 ? 5126 : 5125, count: a.length / [3, 3, 2, 1][i], type: ['VEC3', 'VEC3', 'VEC2', 'SCALAR'][i] })),
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
  materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 2 } }, normalTexture: { index: 1 } }],
  textures: [0, 1, 2].map((source) => ({ source })), images: [color, 'normal.png', 'rough.png'].map((uri) => ({ uri })),
}))
console.log('三角形', I.length / 3, '→', few.length / 3, '頂點', kept.length, '誤差', error)
