// 物件的形狀與材質。形狀用距離函式描述：回傳某一點離表面多遠（內部為負），底部放在 y = 0。
// shape_名稱、paint_名稱 對應 scenes.ts 的 KINDS；每次只會編譯目前場景用到的那幾種。其他物件是掃描的模型，在 scan.wgsl。p 是位置，q 是（離中軸的距離, 高度）。

const PI = 3.14159265;

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
/** 直立圓柱：半徑 r、從 y0 到 y1、邊緣圓角 e */
fn tube(q: vec2f, r: f32, y0: f32, y1: f32, e: f32) -> f32 {
  let v = vec2f(q.x - r, abs(q.y - 0.5 * (y0 + y1)) - 0.5 * (y1 - y0)) + e;
  return length(max(v, vec2f(0.0))) + min(max(v.x, v.y), 0.0) - e;
}
fn ring(p: vec3f, major: f32, minor: f32) -> f32 { return length(vec2f(length(p.xy) - major, p.z)) - minor; }

// 球
fn shape_ball(p: vec3f, q: vec2f) -> f32 {
  return length(p - vec3f(0.0, 1.0, 0.0)) - 1.0;
}
// 立方體
fn shape_cube(p: vec3f, q: vec2f) -> f32 {
  let v = abs(p - vec3f(0.0, 0.85, 0.0)) - 0.835;
  return length(max(v, vec3f(0.0))) + min(max(v.x, max(v.y, v.z)), 0.0) - 0.015;
}
// 圓柱
fn shape_cylinder(p: vec3f, q: vec2f) -> f32 {
  return tube(q, 0.75, 0.0, 2.0, 0.015);
}
// 圓錐
fn shape_cone(p: vec3f, q: vec2f) -> f32 {
  return max(dot(q - vec2f(0.0, 2.2), vec2f(0.918, 0.3964)), -q.y);
}
// 蛋
fn shape_egg(p: vec3f, q: vec2f) -> f32 {
  let v = p - vec3f(0.0, 0.505, 0.0);
  let r = length(v.yz) * (1.0 + 0.2 * v.x);
  return (length(vec2f(v.x * 0.76, r)) - 0.5) * 0.85;
}
// 馬克杯
fn shape_mug(p: vec3f, q: vec2f) -> f32 {
  let cup = smin(tube(q, 0.6, 0.0, 1.3, 0.04), ring((p - vec3f(0.6, 0.66, 0.0)) * vec3f(1.0, 0.9, 0.8), 0.34, 0.07), 0.1);
  return max(cup, -tube(q, 0.53, 0.09, 2.0, 0.08)) * 0.9;
}

fn hash(p: vec3f) -> f32 {
  let v = vec3u(vec3i(p) + 4096) * vec3u(73856093u, 19349663u, 83492791u);
  var h = v.x ^ v.y ^ v.z;
  h = (h ^ (h >> 13u)) * 1274126177u;
  return f32((h ^ (h >> 16u)) & 65535u) / 65535.0;
}
fn noise(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let k = vec2f(0.0, 1.0);
  return mix(
    mix(mix(hash(i), hash(i + k.yxx), u.x), mix(hash(i + k.xyx), hash(i + k.yyx), u.x), u.y),
    mix(mix(hash(i + k.xxy), hash(i + k.yxy), u.x), mix(hash(i + k.xyy), hash(i + k.yyy), u.x), u.y), u.z);
}

/** 固有色與粗糙度；rough 0 表示完全沒有光澤 */
struct Paint { color: vec3f, rough: f32 }

fn paint_ball(p: vec3f) -> Paint { return Paint(vec3f(0.8), 0.0); }
fn paint_cube(p: vec3f) -> Paint { return Paint(vec3f(0.8), 0.0); }
fn paint_cylinder(p: vec3f) -> Paint { return Paint(vec3f(0.8), 0.0); }
fn paint_cone(p: vec3f) -> Paint { return Paint(vec3f(0.8), 0.0); }
fn paint_egg(p: vec3f) -> Paint {
  return Paint(vec3f(0.68, 0.45, 0.32) * (0.94 + 0.12 * noise(p * 22.0)), 0.6);
}
fn paint_mug(p: vec3f) -> Paint {
  let r = length(p.xz);
  let band = step(0.9, p.y) * step(p.y, 1.06) * step(0.57, r) * step(r, 0.605);
  return Paint(mix(vec3f(0.74, 0.7, 0.62), vec3f(0.06, 0.13, 0.27), band), 0.2);
}

fn tablePaint(table: u32, p: vec3f) -> Paint {
  switch table {
    case 1u: { return Paint(vec3f(0.8), 0.0); }
    case 2u: { return Paint(vec3f(0.35), 0.0); }
    case 3u: { return Paint(vec3f(0.04), 0.0); }
    default: {
      let z = p.z / 1.7 + 0.35;
      let plank = floor(z);
      let g = vec3f(p.x * 0.55 + plank * 17.0, plank * 5.0, p.z * 5.0);
      let ripple = noise(g + vec3f(0.0, 0.0, 1.5 * noise(g * 0.6)));
      let grain = 0.55 * ripple + 0.45 * noise(g * vec3f(3.0, 1.0, 9.0));
      let seam = smoothstep(0.0, 0.012, min(fract(z), 1.0 - fract(z)));
      return Paint(mix(vec3f(0.13, 0.06, 0.028), vec3f(0.36, 0.2, 0.1), grain) * (0.85 + 0.3 * hash(vec3f(plank, 1.0, 2.0))) * (0.3 + 0.7 * seam), 0.5);
    }
  }
}
