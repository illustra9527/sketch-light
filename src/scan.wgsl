// 真實掃描的模型：三角形＋貼圖。只有場景用到掃描模型時才會編進來（見 scenes.ts 的 shader()）。
// 直接看到的輪廓和影子用三角形算；反光用的 3D 格子改查 core，它是載入時算好的「離表面多遠＋顏色」。

// 一個場景可以有好幾種模型，這裡叫「第幾個 slot」。最前面每個 slot 一格，寫著它的資料從哪裡開始（base）。
// 每個模型的第一格是標頭（三角形起點、包圍盒樹起點、中心高度、半徑），接著是頂點、三角形、包圍盒樹，由 scan.ts 展開
@group(0) @binding(7) var<storage, read> mesh: array<vec4u>;
@group(0) @binding(8) var skin: texture_2d_array<f32>;      // 顏色
@group(0) @binding(9) var bump: texture_2d_array<f32>;      // 表面細微凹凸
@group(0) @binding(10) var matte: texture_2d_array<f32>;    // 粗糙度
@group(0) @binding(11) var core: texture_3d<f32>;           // 每個 slot 一塊，沿 z 疊起來
@group(0) @binding(12) var coreTo: texture_storage_3d<rgba16float, write>;

/** 最近一次打到的三角形，和打在三角形裡的位置 */
struct Face { tri: u32, at: vec2f, slot: i32 }
var<private> face: Face;
var<private> base: u32;       // 正在看的模型從哪裡開始

struct Corner { p: vec3f, n: vec3f, uv: vec2f }
fn corner3(tri: u32, k: u32) -> Corner {
  let i = base + 1u + mesh[base + mesh[base].x + tri][k] * 2u;
  let a = mesh[i];
  return Corner(bitcast<vec3f>(a.xyz), unpackNormal(a.w), bitcast<vec2f>(mesh[i + 1u].xy));
}
fn point(tri: u32, k: u32) -> vec3f { return bitcast<vec3f>(mesh[base + 1u + mesh[base + mesh[base].x + tri][k] * 2u].xyz); }

fn boxAt(n: u32, o: vec3f, inv: vec3f, far: f32) -> f32 {
  let a = (bitcast<vec3f>(mesh[n].xyz) - o) * inv;
  let b = (bitcast<vec3f>(mesh[n + 1u].xyz) - o) * inv;
  let near = min(a, b);
  let end = max(a, b);
  let t = max(max(near.x, near.y), max(near.z, 0.0));
  return select(1e9, t, t <= min(min(end.x, end.y), min(end.z, far)));
}
/** 光線打三角形；any 為真時只問有沒有被擋住，打到任何一個就結束 */
fn scanHit(slot: i32, o: vec3f, d: vec3f, far: f32, any: bool) -> f32 {
  base = mesh[slot].x;
  let inv = 1.0 / select(d, vec3f(1e-7), abs(d) < vec3f(1e-7));
  let root = base + mesh[base].y;
  var stack: array<u32, 24>;
  var top = 0;
  var n = root;
  var best = far;
  var found = -1.0;
  loop {
    let first = mesh[n].w;
    let count = mesh[n + 1u].w;
    if (count > 0u) {
      for (var i = first; i < first + count; i++) {
        let a = point(i, 0u);
        let e1 = point(i, 1u) - a;
        let e2 = point(i, 2u) - a;
        let h = cross(d, e2);
        let k = 1.0 / dot(e1, h);
        let u = k * dot(o - a, h);
        let q = cross(o - a, e1);
        let v = k * dot(d, q);
        let t = k * dot(e2, q);
        if (u >= 0.0 && v >= 0.0 && u + v <= 1.0 && t > 0.0 && t < best) {
          if (any) { return t; }
          best = t;
          found = t;
          face = Face(i, vec2f(u, v), slot);
        }
      }
    } else {
      let l = root + first * 2u;
      let a = boxAt(l, o, inv, best);
      let b = boxAt(l + 2u, o, inv, best);
      if (min(a, b) < 1e9) {
        n = select(l + 2u, l, a <= b);
        if (max(a, b) < 1e9) { stack[top] = select(l, l + 2u, a <= b); top++; }
        continue;
      }
    }
    if (top == 0) { break; }
    top--;
    n = stack[top];
  }
  return found;
}

/** 剛打到的那一點：法線 n、不含細微凹凸的法線 g（都是物件自己的方向）和材質；pixel 是一個像素在物件上有多寬，用來挑貼圖的解析度 */
struct Skin { n: vec3f, g: vec3f, m: Paint }
fn scanSkin(pixel: f32) -> Skin {
  base = mesh[face.slot].x;
  let a = corner3(face.tri, 0u);
  let b = corner3(face.tri, 1u);
  let c = corner3(face.tri, 2u);
  let w = vec3f(1.0 - face.at.x - face.at.y, face.at);
  let uv = a.uv * w.x + b.uv * w.y + c.uv * w.z;
  let n = normalize(a.n * w.x + b.n * w.y + c.n * w.z);

  let e1 = b.p - a.p;
  let e2 = c.p - a.p;
  let u1 = b.uv - a.uv;
  let u2 = c.uv - a.uv;
  let area = u1.x * u2.y - u2.x * u1.y;
  let level = log2(max(pixel * f32(textureDimensions(skin).x) * sqrt(abs(area) / max(length(cross(e1, e2)), 1e-12)), 1.0));

  let x = (e1 * u2.y - e2 * u1.y) * sign(area);
  let y = (e2 * u1.x - e1 * u2.x) * sign(area);
  // 凹凸和粗糙度的貼圖比較小，解析度等級跟著換算。石膏白只看大形，凹凸取模糊的
  let low = max(level - log2(f32(textureDimensions(skin).x) / f32(textureDimensions(bump).x)), select(0.0, 3.6, s.plaster == 1u));
  let tilt = textureSampleLevel(bump, smoothly, uv, face.slot, low).xy * 2.0 - 1.0;
  let tx = normalize(x - n * dot(n, x));
  let ty = normalize(y - n * dot(n, y));
  let color = textureSampleLevel(skin, smoothly, uv, face.slot, level).rgb;
  let rough = clamp(textureSampleLevel(matte, smoothly, uv, face.slot, low).r, 0.12, 1.0);
  return Skin(normalize(tx * tilt.x - ty * tilt.y + n), n, Paint(color, rough));
}

// ---------- 反光用的 3D 格子 ----------

fn coreHalf() -> f32 { return bitcast<f32>(mesh[base].w) * 1.05; }
fn coreMid() -> vec3f { return vec3f(0.0, bitcast<f32>(mesh[base].z), 0.0); }
fn coreLook(slot: i32, p: vec3f) -> vec4f {
  base = mesh[slot].x;
  let v = p - coreMid();
  let c = clamp(v, vec3f(-coreHalf()), vec3f(coreHalf()));
  let size = vec3f(textureDimensions(core));
  let at = clamp(c / coreHalf() * 0.5 + 0.5, vec3f(0.5 / size.x), vec3f(1.0 - 0.5 / size.x));      // 留半格，才不會混到隔壁的模型
  let x = textureSampleLevel(core, smoothly, vec3f(at.xy, (at.z + f32(slot)) * size.x / size.z), 0.0);
  return vec4f(x.rgb, select(x.a, length(vec2f(x.a, distance(v, c))), any(v != c)));
}

fn nearestOn(p: vec3f, a: vec3f, b: vec3f, c: vec3f) -> vec2f {
  let ab = b - a;
  let ac = c - a;
  let ap = p - a;
  let d1 = dot(ab, ap);
  let d2 = dot(ac, ap);
  if (d1 <= 0.0 && d2 <= 0.0) { return vec2f(0.0); }
  let bp = p - b;
  let d3 = dot(ab, bp);
  let d4 = dot(ac, bp);
  if (d3 >= 0.0 && d4 <= d3) { return vec2f(1.0, 0.0); }
  let vc = d1 * d4 - d3 * d2;
  if (vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0) { return vec2f(d1 / (d1 - d3), 0.0); }
  let cp = p - c;
  let d5 = dot(ab, cp);
  let d6 = dot(ac, cp);
  if (d6 >= 0.0 && d5 <= d6) { return vec2f(0.0, 1.0); }
  let vb = d5 * d2 - d1 * d6;
  if (vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0) { return vec2f(0.0, d2 / (d2 - d6)); }
  let va = d3 * d6 - d5 * d4;
  if (va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0) {
    let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    return vec2f(1.0 - w, w);
  }
  return vec2f(vb, vc) / (va + vb + vc);
}
fn boxGap(n: u32, p: vec3f) -> f32 {
  let v = max(max(bitcast<vec3f>(mesh[n].xyz) - p, p - bitcast<vec3f>(mesh[n + 1u].xyz)), vec3f(0.0));
  return dot(v, v);
}
@compute @workgroup_size(4, 4, 4)
fn voxels(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(coreTo).x;
  let slot = id.z / size;
  base = mesh[slot].x;
  let p = coreMid() + ((vec3f(vec3u(id.xy, id.z % size)) + 0.5) / f32(size) * 2.0 - 1.0) * coreHalf();
  let root = base + mesh[base].y;
  var stack: array<u32, 24>;
  var top = 0;
  var n = root;
  var best = 1e9;
  loop {
    let first = mesh[n].w;
    let count = mesh[n + 1u].w;
    if (count > 0u) {
      for (var i = first; i < first + count; i++) {
        let a = point(i, 0u);
        let b = point(i, 1u);
        let c = point(i, 2u);
        let w = nearestOn(p, a, b, c);
        let v = p - (a + (b - a) * w.x + (c - a) * w.y);
        if (dot(v, v) < best) { best = dot(v, v); face = Face(i, w, i32(slot)); }
      }
    } else {
      let l = root + first * 2u;
      let a = boxGap(l, p);
      let b = boxGap(l + 2u, p);
      if (min(a, b) < best) {
        n = select(l + 2u, l, a <= b);
        if (max(a, b) < best) { stack[top] = select(l, l + 2u, a <= b); top++; }
        continue;
      }
    }
    if (top == 0) { break; }
    top--;
    n = stack[top];
  }
  let a = corner3(face.tri, 0u);
  let b = corner3(face.tri, 1u);
  let c = corner3(face.tri, 2u);
  let w = vec3f(1.0 - face.at.x - face.at.y, face.at);
  let out = dot(p - (a.p * w.x + b.p * w.y + c.p * w.z), a.n * w.x + b.n * w.y + c.n * w.z);
  let color = textureSampleLevel(skin, smoothly, a.uv * w.x + b.uv * w.y + c.uv * w.z, slot, 4.0).rgb;
  var far = sqrt(best) * select(-1.0, 1.0, out >= 0.0);
  if (isSheet(i32(slot))) {
    // 布只有一層：背面當成薄薄一片，不然整個背後都會變成實心；超出布邊的地方不算背面
    far = select(max(far, -far - 0.07), sqrt(best), abs(out) < 0.93 * sqrt(best));
  }
  textureStore(coreTo, id, vec4f(color, far));
}
