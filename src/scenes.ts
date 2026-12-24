import scanCode from './scan.wgsl?raw'

/** 形狀：對應 shapes.wgsl 的 shape_名稱、paint_名稱。scale 是單獨擺放時的大小，bound／lift 是包住它的球的半徑與高度 */
const KINDS = {
  ball: { scale: 1, bound: 1.01, lift: 1 },
  cube: { scale: 1, bound: 1.49, lift: 0.85 },
  cylinder: { scale: 1, bound: 1.27, lift: 1 },
  cone: { scale: 1.1, bound: 1.34, lift: 0.9 },
  apple: { scale: 1.1, bound: 1.05, lift: 0.874 },
  pear: { scale: 0.95, bound: 1.69, lift: 1.59 },
  lemon: { scale: 1.2, bound: 1.05, lift: 0.72 },
  banana: { scale: 1.75, bound: 1.15, lift: 0.204 },
  egg: { scale: 1.55, bound: 0.75, lift: 0.5 },
  jug: { scale: 1.4, bound: 1.27, lift: 0.768 },
  bottle: { scale: 0.76, bound: 2, lift: 1.95 },
  mug: { scale: 1.5, bound: 1.12, lift: 0.65 },
}
export type Kind = keyof typeof KINDS
/** 這幾種是真實掃描的模型，資料在 public/scan/，由 tools/scan.mjs 產生 */
const SCANS: Kind[] = ['apple', 'lemon', 'banana', 'pear', 'jug', 'bottle']
/** 擺放：形狀、左右、前後、轉角（度）、大小 */
export type Put = [kind: Kind, x: number, z: number, turn: number, scale: number]

// 分享的網址記的是第幾組第幾個，新的要加在每組的最後面，順序也不能換，舊網址才打得開
const one = (kind: Kind, turn = 0): Put[] => [[kind, 0, 0, turn, KINDS[kind].scale]]
export const GROUPS: { title: string; items: Record<string, Put[]> }[] = [
  { title: '組合', items: {
    靜物組: [['bottle', -1.05, -0.9, 20, 0.76], ['jug', 0.75, -0.75, 20, 1.1], ['apple', -0.35, 0.75, 40, 0.6], ['lemon', 1.55, 0.75, 35, 0.51], ['pear', -1.75, 0.45, 160, 0.5]],
    水果組: [['apple', -1.35, -0.1, 0, 0.72], ['pear', 0.0, -0.5, 30, 0.62], ['pear', 0.95, -1.35, 200, 0.56], ['lemon', 1.45, -0.6, -25, 0.59], ['banana', 0.85, 0.7, 285, 1.2], ['apple', -0.85, 1.25, 120, 0.62]],
    石膏組: [['cylinder', -0.75, -0.9, 0, 1], ['cube', 0.95, -0.35, 32, 0.78], ['cone', -1.5, 0.75, 0, 0.62], ['ball', 0.05, 1.05, 0, 0.55]],
  } },
  { title: '石膏', items: { 球: one('ball'), 立方體: one('cube', 32), 圓柱: one('cylinder'), 圓錐: one('cone') } },
  { title: '水果', items: { 蘋果: one('apple'), 梨子: one('pear'), 檸檬: one('lemon', 25), 香蕉: one('banana', 285) } },
  { title: '器物', items: { 蛋: one('egg', 25), 水壺: one('jug', 20), 酒瓶: one('bottle', 15), 馬克杯: one('mug', 35) } },
]

const kindsIn = (puts: Put[]) => [...new Set(puts.map(([kind]) => kind))]

/** 這組物件用到的掃描模型，順序就是 scan.wgsl 的 slot */
export const scansIn = (puts: Put[]) => kindsIn(puts).filter((k) => SCANS.includes(k))

/** 沒用到掃描模型的場景用空殼代替，不必編譯和綁定那些資料 */
const NO_SCAN = `struct Skin { n: vec3f, g: vec3f, m: Paint }
fn scanHit(slot: i32, o: vec3f, d: vec3f, far: f32, any: bool) -> f32 { return -1.0; }
fn scanSkin(pixel: f32) -> Skin { return Skin(vec3f(0.0), vec3f(0.0), Paint(vec3f(0.0), 0.0)); }
`

/** 產生只包含這組物件的 shape()、paint()，沒用到的形狀不會被編譯 */
export function shader(puts: Put[]) {
  const pick = (call: (kind: Kind) => string) => {
    const kinds = kindsIn(puts), rest = kinds.pop()!
    return kinds.map((k, i) => `if (kind == ${i}u) { return ${call(k)}; }`).concat(`return ${call(rest)};`).join('\n  ')
  }
  const scans = scansIn(puts), slot = (k: Kind) => scans.indexOf(k)
  return `${scans.length ? scanCode : NO_SCAN}
/** 掃描模型的 slot，不是掃描的回傳 -1 */
fn scanned(kind: u32) -> i32 { ${pick((k) => String(slot(k)))} }
fn shape(kind: u32, p: vec3f, q: vec2f) -> f32 {\n  ${pick((k) => slot(k) >= 0 ? `coreLook(${slot(k)}, p).a` : `shape_${k}(p, q)`)}\n}
fn paint(kind: u32, p: vec3f) -> Paint {\n  ${pick((k) => slot(k) >= 0 ? `Paint(coreLook(${slot(k)}, p).rgb, 0.0)` : `paint_${k}(p)`)}\n}\n`
}

/** 把整組物件繞中心轉 spin 度，寫成 trace.wgsl 的 Thing 陣列（每個 48 位元組） */
export function pack(puts: Put[], spin: number, floats: Float32Array, uints: Uint32Array, from: number) {
  const s = spin * Math.PI / 180, kinds = kindsIn(puts)
  puts.forEach(([kind, x, z, turn, scale], i) => {
    const a = turn * Math.PI / 180 + s, k = KINDS[kind], n = from + i * 12
    floats.set([x * Math.cos(s) + z * Math.sin(s), 0, z * Math.cos(s) - x * Math.sin(s), scale, Math.cos(a), Math.sin(a), k.bound * scale, k.lift * scale], n)
    uints[n + 8] = kinds.indexOf(kind)
  })
}
