// 透明的杯子。光線照實際的折射率彎折、反射，酒和水會吸光。只有場景用到杯子時才會編進來（見 scenes.ts 的 shader()）。
// 杯子的形狀由 shapes.wgsl 的 cup_名稱 描述。石膏白模式不走這裡，當成一般的白色物件。
//
// 沒有算的：杯子的影子只看光有多少能直直穿過去，被杯子聚在一起、落在桌上的亮斑沒有算。

@group(0) @binding(15) var<storage, read_write> bent: array<vec4f>;  // 每個像素穿過玻璃後看到的位置，w 是玻璃上的亮點；-1 表示這個像素沒有玻璃

fn glassAt(i: u32) -> bool { return isCup(s.thing[i].kind) && s.plaster == 0u; }

const AIR = 0u;
const GLASS = 1u;
const LIQUID = 2u;
const BEND = array(1.0, 1.5, 1.34);                 // 折射率
const GLASS_TINT = vec3f(0.3, 0.1, 0.18);           // 厚的地方帶一點綠
const NUDGE = 1.2e-3;                               // 穿過表面時往前推多少，要比杯壁薄得多

fn flat(p: vec3f) -> vec2f { return vec2f(length(p.xz), p.y); }
fn inside(c: vec3f) -> u32 {
  if (c.x > 0.0) { return AIR; }
  if (c.y > 0.0) { return GLASS; }
  return select(AIR, LIQUID, c.z < 0.0);
}
/** 還要走多遠才會碰到另一種東西 */
fn room(c: vec3f, now: u32) -> f32 {
  if (now == GLASS) { return min(-c.x, c.y); }
  if (now == LIQUID) { return min(-c.y, -c.z); }
  return hull(c);
}
/** 表面的法線。離哪個面最近就用哪個 */
fn wall(kind: u32, p: vec3f) -> vec3f {
  let q = flat(p);
  let c = cup(kind, q);
  let a = abs(c);
  if (c.y < 0.0 && a.z < min(a.x, a.y)) { return vec3f(0.0, 1.0, 0.0); }
  let e = vec2f(1e-3, 0.0);
  let x = cup(kind, q + e.xy) - cup(kind, q - e.xy);
  let y = cup(kind, q + e.yx) - cup(kind, q - e.yx);
  let g = select(vec2f(x.x, y.x), vec2f(x.y, y.y), a.y < a.x);
  let out = p.xz / max(q.x, 1e-5) * g.x;
  return normalize(vec3f(out.x, g.y, out.y));
}

/** 算玻璃上的亮點時，燈在哪裡、亮點多大；w 是 0 就不算 */
var<private> gleam: vec4f;

/** 出來的位置和方向、被吸掉後剩多少、表面反射掉後剩多少、亮點 */
struct Way { p: vec3f, d: vec3f, keep: vec3f, left: f32, glow: f32 }
/** 從 from 往 toward 走，穿過第 i 個物件。pick：依機率選擇反射或折射（精確版），否則一律折射。
    whole：離開後如果又碰到同一個杯子就繼續穿，算影子時用；否則一離開就回傳，讓外面檢查有沒有別的物件擋在中間 */
fn through(i: u32, start: vec3f, toward: vec3f, pick: bool, whole: bool) -> Way {
  let it = s.thing[i];
  var p = toLocal(i, start);
  var d = toLocal(i, it.at + toward) * it.scale;
  var now = inside(cup(it.kind, flat(p)));
  var way = Way(start, toward, vec3f(1.0), 1.0, 0.0);
  for (var k = 0; k < 14; k++) {
    var t = 0.0;
    var met = false;
    for (var n = 0; n < 64; n++) {
      let q = p + d * t;
      if (now == AIR && distance(q, vec3f(0.0, it.lift / it.scale, 0.0)) > it.bound / it.scale && dot(q - vec3f(0.0, it.lift / it.scale, 0.0), d) > 0.0) { break; }
      let h = room(cup(it.kind, flat(q)), now);
      if (h < 4e-4) { met = true; break; }
      t += h;
    }
    p += d * t;
    if (now != AIR) { way.keep *= exp(-t * select(liquid(it.kind), GLASS_TINT, now == GLASS)); }
    if (!met) { break; }

    var n = wall(it.kind, p);
    if (dot(n, d) > 0.0) { n = -n; }
    let next = inside(cup(it.kind, flat(p - n * NUDGE)));
    if (next == now) { p += d * NUDGE; continue; }
    let eta = BEND[now] / BEND[next];
    let a = -dot(n, d);
    let b2 = 1.0 - eta * eta * (1.0 - a * a);
    var mirror = 1.0;                                  // 有多少比例被反射
    if (b2 > 0.0) {
      let b = sqrt(b2);
      let r = vec2f((eta * a - b) / (eta * a + b), (eta * b - a) / (eta * b + a));
      mirror = 0.5 * dot(r, r);
    }
    if (now == AIR && gleam.w > 0.0) {
      let at = it.at + fromLocal(it.turn, p) * it.scale;
      let g = fromLocal(it.turn, n);
      let l = normalize(gleam.xyz - at);
      let shine = min(mirror * gloss(g, -fromLocal(it.turn, d), l, gleam.w), 20.0) * shed(at, g, gleam.xyz);
      if (shine > 2e-3 && !blocked(at + g * 2e-3, l, distance(gleam.xyz, at))) { way.glow += shine * way.left * way.keep.g; }
    }
    if (b2 <= 0.0 || (pick && chance() < mirror)) {
      d = reflect(d, n);
      p += n * NUDGE;
    } else {
      d = normalize(eta * d + (eta * a - sqrt(b2)) * n);
      p -= n * NUDGE;
      way.left *= 1.0 - mirror;
      now = next;
    }
    let c = cup(it.kind, flat(p));
    if (now == AIR && c.y > 0.0 && !whole) { break; }     // 到了杯子外面，不是杯子裡的空處
  }
  way.p = it.at + fromLocal(it.turn, p) * it.scale;
  way.d = fromLocal(it.turn, d);
  return way;
}

/** 從 o 往燈的方向，光有多少能穿過杯子。被折射到別的方向的就照不到這裡，所以厚的地方和杯緣的影子比較深 */
fn filtered(o: vec3f, d: vec3f) -> vec3f {
  var light = vec3f(1.0);
  gleam = vec4f(0.0);
  for (var i = 0u; i < s.things; i++) {
    if (!glassAt(i)) { continue; }
    let v = s.thing[i].at + vec3f(0.0, s.thing[i].lift, 0.0) - o;
    let b = dot(v, d);
    if (b < -s.thing[i].bound || dot(v, v) - b * b > s.thing[i].bound * s.thing[i].bound) { continue; }
    let w = through(i, o, d, false, true);
    light *= w.keep * w.left * smoothstep(0.94, 0.995, dot(w.d, d));
  }
  return light;
}

fn placeOf(pixel: vec2u, t: f32) -> vec3f {
  let b = bent[pixel.y * s.size.x + pixel.x];
  if (b.w >= 0.0) { return b.xyz; }
  return s.eye + sight(vec2f(pixel) + 0.5) * t;
}
fn remember(at: u32, v: vec4f) { bent[at] = v; }
fn sparkle(at: u32) -> f32 { return bent[at].w; }
