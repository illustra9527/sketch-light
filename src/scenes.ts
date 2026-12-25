import scanCode from './scan.wgsl?raw'
import glassCode from './glass.wgsl?raw'

/** 形狀：對應 shapes.wgsl 的 shape_名稱、paint_名稱。scale 是單獨擺放時的大小，bound／lift 是包住它的球的半徑與高度 */
export const KINDS = {
  ball: { scale: 1, bound: 1.01, lift: 1 },
  cube: { scale: 1, bound: 1.49, lift: 0.85 },
  cylinder: { scale: 1, bound: 1.27, lift: 1 },
  cone: { scale: 1.1, bound: 1.34, lift: 0.9 },
  slab: { scale: 1.25, bound: 1.28, lift: 0.3 },
  pierced: { scale: 1.1, bound: 1.34, lift: 0.9 },
  apple: { scale: 1.1, bound: 1.05, lift: 0.874 },
  pear: { scale: 0.95, bound: 1.69, lift: 1.59 },
  lemon: { scale: 1.2, bound: 1.05, lift: 0.72 },
  banana: { scale: 1.75, bound: 1.15, lift: 0.204 },
  egg: { scale: 1.55, bound: 0.75, lift: 0.5 },
  jug: { scale: 1.4, bound: 1.27, lift: 0.768 },
  bottle: { scale: 0.76, bound: 2, lift: 1.95 },
  mug: { scale: 1.5, bound: 1.12, lift: 0.65 },
  goblet: { scale: 1.25, bound: 1.24, lift: 1.14 },
  tumbler: { scale: 1.35, bound: 0.93, lift: 0.75 },
  pot: { scale: 1, bound: 1.28, lift: 0.87 },
  plate: { scale: 1, bound: 0.96, lift: 0.08 },
  knife: { scale: 1, bound: 1.22, lift: 0.08 },
  cloth: { scale: 1, bound: 1.16, lift: 0.471 },
  pumpkin: { scale: 1.3, bound: 1.035, lift: 0.674 },
  stem: { scale: 1.3, bound: 0.27, lift: 0.18 },
  wood: { scale: 1.15, bound: 1.31, lift: 0.58 },
}
export type Kind = keyof typeof KINDS
/** 這幾種是三角形模型，資料在 public/scan/，由 tools/scan.mjs 產生。布是 tools/cloth.mjs 模擬的，其他是真實掃描 */
const SCANS: Kind[] = ['apple', 'lemon', 'banana', 'pear', 'jug', 'bottle', 'cloth', 'pumpkin']
/** 透明的杯子，對應 shapes.wgsl 的 cup_名稱、liquid_名稱 */
const CUPS: Kind[] = ['goblet', 'tumbler']
/** 擺放：形狀、左右、前後、轉角（度）、大小、離桌面多高 */
export type Put = [kind: Kind, x: number, z: number, turn: number, scale: number, y?: number]

// 分享的網址記的是第幾組第幾個，新的要加在每組的最後面，順序也不能換，舊網址才打得開
const one = (kind: Kind, turn = 0): Put[] => [[kind, 0, 0, turn, KINDS[kind].scale]]
export const GROUPS: { title: string; items: Record<string, Put[]> }[] = [
  { title: '組合', items: {
    靜物組: [['bottle', -1.05, -0.9, 20, 0.76], ['jug', 0.75, -0.75, 20, 1.1], ['apple', -0.35, 0.75, 40, 0.6], ['lemon', 1.55, 0.75, 35, 0.51], ['pear', -1.75, 0.45, 160, 0.5]],
    水果組: [['apple', -1.35, -0.1, 0, 0.72], ['pear', 0.0, -0.5, 30, 0.62], ['pear', 0.95, -1.35, 200, 0.56], ['lemon', 1.45, -0.6, -25, 0.59], ['banana', 0.85, 0.7, 285, 1.2], ['apple', -0.85, 1.25, 120, 0.62]],
    石膏組: [['cylinder', -0.75, -0.9, 0, 1], ['cube', 0.95, -0.35, 32, 0.78], ['cone', -1.5, 0.75, 0, 0.62], ['ball', 0.05, 1.05, 0, 0.55]],
    // 布是照這裡的位置模擬的，移動鍋子、盤子或左邊的蘋果要重跑 tools/cloth.mjs
    襯布組: [['pot', -0.8, -0.85, -38, 1], ['cloth', 1.0596, 0.6664, 0, 2.2096, 0.012], ['plate', 0.8, 0.62, 0, 1, 0.1], ['pear', 0.42, 0.55, 60, 0.47, 0.15], ['apple', 1.22, 0.72, 200, 0.48, 0.15], ['apple', -1.72, 0.6, 40, 0.6], ['knife', -1.22, 1.8, 8, 0.88]],
  } },
  { title: '石膏', items: { 球: one('ball'), 立方體: one('cube', 32), 圓柱: one('cylinder'), 圓錐: one('cone') } },
  { title: '水果', items: { 蘋果: one('apple'), 梨子: one('pear'), 檸檬: one('lemon', 25), 香蕉: one('banana', 285), 南瓜: [...one('pumpkin'), ['stem', 0.065, 0.0975, 0, 1.3, 1.47]] } },
  { title: '器物', items: { 蛋: one('egg', 25), 水壺: one('jug', 20), 酒瓶: one('bottle', 15), 馬克杯: one('mug', 35), 酒杯: one('goblet'), 水杯: one('tumbler'), 木頭: one('wood', 45) } },
]

/** 結構與透視用的物件，線的畫法在 form.ts。同樣只能加在最後面 */
export const FORMS: Record<string, Put[]> = {
  立方體: one('cube', 35),
  長方體: one('slab', 30),
  圓柱: one('cylinder'),
  圓錐: one('cone'),
  球: one('ball'),
  圓錐穿插圓柱: one('pierced', 25),
  兩塊木塊: [['slab', 0, 0, 28, 1.1], ['slab', 0.1, 0.05, -40, 1.1, 0.66]],
  兩排方塊: [-1.2, 1.2].flatMap((x) => [1.5, 0, -1.5].map((z): Put => ['cube', x, z, 0, 0.5])),
}

const kindsIn = (puts: Put[]) => [...new Set(puts.map(([kind]) => kind))]

/** 這組物件用到的掃描模型，順序就是 scan.wgsl 的 slot */
export const scansIn = (puts: Put[]) => kindsIn(puts).filter((k) => SCANS.includes(k))

/** 沒用到掃描模型的場景用空殼代替，不必編譯和綁定那些資料 */
const NO_SCAN = `struct Skin { n: vec3f, g: vec3f, m: Paint }
fn scanHit(slot: i32, o: vec3f, d: vec3f, far: f32, any: bool) -> f32 { return -1.0; }
const HAS_SHEET = false;
fn isSheet(slot: i32) -> bool { return false; }
fn scanSkin(pixel: f32) -> Skin { return Skin(vec3f(0.0), vec3f(0.0), Paint(vec3f(0.0), 0.0)); }
`

/** 沒有杯子的場景：沒有東西是透明的 */
const NO_GLASS = `struct Way { p: vec3f, d: vec3f, keep: vec3f, left: f32, glow: f32 }
var<private> gleam: vec4f;
fn glassAt(i: u32) -> bool { return false; }
fn through(i: u32, start: vec3f, toward: vec3f, pick: bool, whole: bool) -> Way { return Way(start, toward, vec3f(1.0), 1.0, 0.0); }
fn filtered(o: vec3f, d: vec3f) -> vec3f { return vec3f(1.0); }
fn placeOf(pixel: vec2u, t: f32) -> vec3f { return s.eye + sight(vec2f(pixel) + 0.5) * t; }
fn remember(at: u32, v: vec4f) {}
fn sparkle(at: u32) -> f32 { return -1.0; }
`

/** 有沒有透明的杯子；是不是只有透明的杯子 */
export const hasGlass = (puts: Put[]) => puts.some(([kind]) => CUPS.includes(kind))
export const onlyGlass = (puts: Put[]) => puts.every(([kind]) => CUPS.includes(kind))

/** 產生只包含這組物件的 shape()、paint()，沒用到的形狀不會被編譯 */
export function shader(puts: Put[]) {
  const pick = (call: (kind: Kind) => string) => {
    const kinds = kindsIn(puts), rest = kinds.pop()!
    return kinds.map((k, i) => `if (kind == ${i}u) { return ${call(k)}; }`).concat(`return ${call(rest)};`).join('\n  ')
  }
  const scans = scansIn(puts), slot = (k: Kind) => scans.indexOf(k), clear = (k: Kind) => CUPS.includes(k)
  const cups = `fn isCup(kind: u32) -> bool { ${pick((k) => String(clear(k)))} }
fn cup(kind: u32, q: vec2f) -> vec3f { ${pick((k) => clear(k) ? `cup_${k}(q)` : 'vec3f(0.0)')} }
fn liquid(kind: u32) -> vec3f { ${pick((k) => clear(k) ? `liquid_${k}` : 'vec3f(0.0)')} }
`
  const sheet = `const HAS_SHEET = ${scans.includes('cloth')};\nfn isSheet(slot: i32) -> bool { return slot == ${slot('cloth')} && slot >= 0; }\n`
  return `${scans.length ? scanCode + sheet : NO_SCAN}${hasGlass(puts) ? glassCode + cups : NO_GLASS}
/** 掃描模型的 slot，不是掃描的回傳 -1 */
fn scanned(kind: u32) -> i32 { ${pick((k) => String(slot(k)))} }
fn shape(kind: u32, p: vec3f, q: vec2f) -> f32 {\n  ${pick((k) => slot(k) >= 0 ? `coreLook(${slot(k)}, p).a` : `shape_${k}(p, q)`)}\n}
fn paint(kind: u32, p: vec3f) -> Paint {\n  ${pick((k) => slot(k) >= 0 ? `Paint(coreLook(${slot(k)}, p).rgb, 0.0)` : `paint_${k}(p)`)}\n}\n`
}

/** 把整組物件繞中心轉 spin 度、抬高 rise，寫成 trace.wgsl 的 Thing 陣列（每個 48 位元組） */
export function pack(puts: Put[], spin: number, rise: number, floats: Float32Array, uints: Uint32Array, from: number) {
  const s = spin * Math.PI / 180, kinds = kindsIn(puts)
  puts.forEach(([kind, x, z, turn, scale, y = 0], i) => {
    const a = turn * Math.PI / 180 + s, k = KINDS[kind], n = from + i * 12
    floats.set([x * Math.cos(s) + z * Math.sin(s), y + rise, z * Math.cos(s) - x * Math.sin(s), scale, Math.cos(a), Math.sin(a), k.bound * scale, k.lift * scale], n)
    uints[n + 8] = kinds.indexOf(kind)
  })
}
