type Vec = [number, number, number]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (v: Vec): Vec => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }

/**
 * 把 public/scan/ 的模型檔（tools/scan.mjs 產生）展開成 scan.wgsl 讀的格式。
 * 檔案只存粗的模型，下載才快；在這裡把每個三角形切成四個，新的點順著法線推到曲面上，輪廓才不會有稜角。
 */
export function unpackScan(file: ArrayBuffer) {
  const [points, faces, count] = new Uint32Array(file, 0, 3)
  let from = 12
  const next = (Type: Int16ArrayConstructor | Uint16ArrayConstructor, n: number) => { const a = new Type(file, from, n); from += n * 2; return a }
  const xyz = next(Int16Array, points * 3), facing = next(Int16Array, points * 2), uvs = next(Uint16Array, points * 2)
  const corner = next(Uint16Array, faces * 3), tree = next(Uint16Array, count)

  const P: Vec[] = [], N: Vec[] = [], UV: [number, number][] = []
  for (let i = 0; i < points; i++) {
    P.push([xyz[i] / 8192, xyz[points + i] / 8192, xyz[points * 2 + i] / 8192])
    const x = facing[i] / 32767, y = facing[points + i] / 32767, z = 1 - Math.abs(x) - Math.abs(y)
    N.push(unit(z < 0 ? [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1), z] : [x, y, z]))
    UV.push([uvs[i] / 65535, uvs[points + i] / 65535])
  }
  const made = new Map<number, number>()
  const middle = (a: number, b: number) => {
    const key = Math.min(a, b) * 65536 + Math.max(a, b), old = made.get(key)
    if (old !== undefined) return old
    const at = (f: (k: number) => number): Vec => [f(0), f(1), f(2)], m = at((k) => (P[a][k] + P[b][k]) / 2)
    const da = dot(at((k) => m[k] - P[a][k]), N[a]), db = dot(at((k) => m[k] - P[b][k]), N[b])
    P.push(at((k) => m[k] - (da * N[a][k] + db * N[b][k]) / 4))
    N.push(unit(at((k) => N[a][k] + N[b][k])))
    UV.push([(UV[a][0] + UV[b][0]) / 2, (UV[a][1] + UV[b][1]) / 2])
    made.set(key, P.length - 1)
    return P.length - 1
  }
  const small: number[] = []
  for (let t = 0; t < faces; t++) {
    const a = corner[t], b = corner[faces + t], c = corner[faces * 2 + t], x = middle(a, b), y = middle(b, c), z = middle(c, a)
    small.push(a, x, z, 0, x, b, y, 0, z, y, c, 0, x, y, z, 0)
  }

  // 一格 16 位元組：標頭 1 格、每個頂點 2 格、每個三角形 1 格、每個包圍盒 2 格
  const faceAt = 1 + P.length * 2, treeAt = faceAt + small.length / 4
  const out = new ArrayBuffer((treeAt + count * 2) * 16), f = new Float32Array(out), u = new Uint32Array(out), h = new Int16Array(out)
  P.forEach((p, i) => {
    const n = N[i], l = Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]), x = n[0] / l, y = n[1] / l, o = 4 + i * 8
    f.set(p, o)
    h.set((n[2] < 0 ? [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)] : [x, y]).map((v) => Math.round(v * 32767)), (o + 3) * 2)
    f.set(UV[i], o + 4)
  })
  u.set(small, faceAt * 4)
  // 子節點一定排在後面，倒著走就能由下往上算出每個盒子
  for (let i = count - 1; i >= 0; i--) {
    const o = (treeAt + i * 2) * 4, leaf = tree[i] >= 32768, first = leaf ? (tree[i] - 32768) * 4 : tree[i]
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]
    const cover = (a: number, b: number) => { for (let k = 0; k < 3; k++) { low[k] = Math.min(low[k], f[a + k]); high[k] = Math.max(high[k], f[b + k]) } }
    if (leaf) for (let j = first * 4; j < (first + 4) * 4; j++) { if (j % 4 < 3) { const v = 4 + small[j] * 8; cover(v, v) } }
    else for (const j of [first, first + 1]) { const c = (treeAt + j * 2) * 4; cover(c, c + 4) }
    f.set(low, o); u[o + 3] = first
    f.set(high, o + 4); u[o + 7] = leaf ? 4 : 0
  }
  const lift = f[treeAt * 4 + 5] / 2
  u.set([faceAt, treeAt])
  f.set([lift, 0.01 + Math.max(...P.map((p) => Math.hypot(p[0], p[1] - lift, p[2])))], 2)
  return out
}
