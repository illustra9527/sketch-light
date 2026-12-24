// 物件的形狀與材質。形狀用距離函式描述：回傳某一點離表面多遠（內部為負），底部放在 y = 0。
// shape_名稱、paint_名稱 對應 scenes.ts 的 KINDS；每次只會編譯目前場景用到的那幾種。p 是位置，q 是（離中軸的距離, 高度）。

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
fn stick(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let t = clamp(dot(p - a, b - a) / dot(b - a, b - a), 0.0, 1.0);
  return length(p - mix(a, b, t)) - r * (0.8 + 0.5 * t);
}
fn ellipsoid(p: vec3f, r: vec3f) -> f32 {
  let k = length(p / r);
  return k * (k - 1.0) / max(length(p / (r * r)), 1e-4);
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
// 蘋果
fn shape_apple(p: vec3f, q: vec2f) -> f32 {
  let y = (p.y - 0.84) / 1.4;
  let low = smoothstep(0.1, -0.6, y);
  let r = q.x / (1.0 + 0.2 * y) - 0.012 * low * cos(5.0 * atan2(p.z, p.x)) * smoothstep(0.0, 0.3, q.x);
  let body = (length(vec2f(r - 0.4, y)) - 0.6) * 0.82;
  return min(body, stick(p, vec3f(0.0, 1.4, 0.0), vec3f(0.12, 1.86, 0.03), 0.03));
}
// 梨子
fn shape_pear(p: vec3f, q: vec2f) -> f32 {
  let v = vec3f(p.x - 0.05 * p.y * p.y, p.y, p.z);
  let body = smin(length(v - vec3f(0.0, 0.62, 0.0)) - 0.62, length(v - vec3f(0.0, 1.34, 0.0)) - 0.3, 0.55);
  return min(body * 0.85, stick(p, vec3f(0.14, 1.58, 0.0), vec3f(0.3, 1.98, 0.05), 0.03));
}
// 檸檬
fn shape_lemon(p: vec3f, q: vec2f) -> f32 {
  let v = p - vec3f(0.0, 0.5, 0.0);
  let tips = length(vec3f(abs(v.x) - 0.72, v.yz)) - 0.1;
  return (smin(ellipsoid(v, vec3f(0.72, 0.5, 0.5)), tips, 0.28) - 0.012 * (noise(p * 17.0) - 0.5)) * 0.8;
}
// 香蕉
fn shape_banana(p: vec3f, q: vec2f) -> f32 {
  let c = vec2f(p.x, p.z + 1.25);
  let a = clamp(atan2(c.x, c.y), -0.95, 0.88);
  let u = abs(a) / 0.9;
  let v = vec2f(length(c - 1.45 * vec2f(sin(a), cos(a))) * sign(length(c) - 1.45), p.y - 0.235 - 0.2 * u * u * u);
  let r = mix(0.23, 0.065, smoothstep(0.5, 0.98, u)) + 0.012 * cos(5.0 * atan2(v.y, v.x)) * (1.0 - u);
  return (length(v) - r) * 0.7;
}
// 蛋
fn shape_egg(p: vec3f, q: vec2f) -> f32 {
  let v = p - vec3f(0.0, 0.505, 0.0);
  let r = length(v.yz) * (1.0 + 0.2 * v.x);
  return (length(vec2f(v.x * 0.76, r)) - 0.5) * 0.85;
}
// 陶罐
fn shape_jar(p: vec3f, q: vec2f) -> f32 {
  var d = smin(ellipsoid(p - vec3f(0.0, 0.72, 0.0), vec3f(0.82, 0.8, 0.82)), tube(q, 0.36, 0.8, 1.78, 0.03), 0.3);
  d = smin(d, length(q - vec2f(0.4, 1.76)) - 0.055, 0.08);
  d = smin(d, ring((p - vec3f(0.56, 1.3, 0.0)) * vec3f(1.0, 0.85, 1.0), 0.32, 0.06), 0.08);
  return max(max(d, -tube(q, 0.31, 0.9, 2.4, 0.1)), -p.y) * 0.85;
}
// 酒瓶
fn shape_bottle(p: vec3f, q: vec2f) -> f32 {
  let d = smin(tube(q, 0.42, 0.0, 1.75, 0.05), tube(q, 0.14, 1.0, 2.95, 0.02), 0.5);
  return min(d, tube(q, 0.175, 2.74, 2.9, 0.02)) * 0.9;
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
fn paint_apple(p: vec3f) -> Paint {
  let r = length(p.xz);
  let a = atan2(p.z, p.x);
  let around = vec3f(cos(a), 0.0, sin(a));
  if (p.y > 1.42 && r < 0.17) { return Paint(vec3f(0.13, 0.07, 0.03), 0.0); }
  let streak = noise(around * 14.0 + vec3f(0.0, p.y * 1.5, 0.0)) * 0.6 + noise(around * 34.0 + vec3f(0.0, p.y * 2.5, 0.0)) * 0.4;
  let red = mix(vec3f(0.42, 0.015, 0.015), vec3f(0.62, 0.1, 0.03), streak * streak);
  let pale = smoothstep(0.42, 0.08, r) * step(0.8, p.y) + 0.3 * smoothstep(0.45, 0.95, noise(p * 1.3 + 3.0)) * streak;
  return Paint(mix(red, vec3f(0.62, 0.42, 0.1), clamp(pale, 0.0, 1.0)), 0.3);
}
fn paint_pear(p: vec3f) -> Paint {
  if (p.y > 1.66) { return Paint(vec3f(0.13, 0.08, 0.04), 0.0); }
  let blush = smoothstep(0.35, 0.8, noise(p * 1.1 + 7.0));
  let dots = smoothstep(0.8, 0.95, noise(p * 38.0));
  return Paint(mix(mix(vec3f(0.48, 0.46, 0.08), vec3f(0.6, 0.3, 0.07), blush), vec3f(0.25, 0.16, 0.05), dots * 0.6), 0.42);
}
fn paint_lemon(p: vec3f) -> Paint {
  return Paint(mix(vec3f(0.8, 0.55, 0.03), vec3f(0.62, 0.52, 0.06), smoothstep(0.55, 0.82, abs(p.x))), 0.38);
}
fn paint_banana(p: vec3f) -> Paint {
  let u = atan2(p.x, p.z + 1.25);
  let tip = smoothstep(0.74, 0.86, abs(u + 0.02));
  let spots = smoothstep(0.72, 0.86, noise(p * 15.0)) * 0.45;
  return Paint(mix(mix(vec3f(0.78, 0.52, 0.05), vec3f(0.5, 0.47, 0.08), smoothstep(0.55, 0.8, abs(u))), vec3f(0.12, 0.06, 0.025), max(tip, spots)), 0.48);
}
fn paint_egg(p: vec3f) -> Paint {
  return Paint(vec3f(0.68, 0.45, 0.32) * (0.94 + 0.12 * noise(p * 22.0)), 0.6);
}
fn paint_jar(p: vec3f) -> Paint {
  let a = atan2(p.z, p.x);
  let around = vec3f(cos(a), 0.0, sin(a));
  let edge = p.y - 0.62 - 0.12 * noise(around * 2.5) - 0.05 * noise(around * 9.0);
  if (edge < 0.0) { return Paint(vec3f(0.36, 0.17, 0.09) * (0.85 + 0.3 * noise(p * 14.0)), 0.0); }
  return Paint(mix(vec3f(0.1, 0.2, 0.24), vec3f(0.2, 0.32, 0.33), noise(p * vec3f(3.0, 7.0, 3.0))), 0.22);
}
fn paint_bottle(p: vec3f) -> Paint {
  let r = length(p.xz);
  if (p.y > 0.45 && p.y < 1.3 && abs(atan2(p.x, p.z)) < 1.15 && r > 0.4) {
    let line = step(0.62, p.y) * step(p.y, 0.66) + step(0.98, p.y) * step(p.y, 1.13) * step(abs(atan2(p.x, p.z)), 0.6);
    return Paint(mix(vec3f(0.66, 0.6, 0.48), vec3f(0.25, 0.04, 0.03), min(line, 1.0)), 0.0);
  }
  if (p.y > 2.4) { return Paint(vec3f(0.2, 0.025, 0.03), 0.4); }
  return Paint(vec3f(0.012, 0.032, 0.016), 0.14);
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
