// 光影計算。物件的形狀和材質在 shapes.wgsl；shape()、paint() 由 tracer.ts 依目前場景產生。
//
// 分成兩段，拖動時才會順：
//   快速：物件輪廓只算一次存起來（prime），移動燈時每個像素只查一次影子（quick），
//         反光用 1/16 的像素計算再放大（bounce），最後去雜點顯示。
//   精確：停手後在背後做路徑追蹤（refine），光線在物件之間實際彈跳，多次平均，乾淨後淡入取代。
// 反光、柔和的影子邊緣、接觸陰影都來自光線彈跳，沒有另外加假的光。

struct Thing {
  at: vec3f, scale: f32,
  turn: vec2f,          // 水平旋轉角的 cos、sin
  bound: f32,           // 包住物件的球：半徑與中心高度，光線沒碰到就不用細算
  lift: f32,
  kind: u32,
}
struct Scene {
  light: vec3f,         // 燈的中心
  lightSize: f32,       // 燈的半徑：越大，影子邊緣越柔
  size: vec2u,          // 畫面像素
  start: u32,           // 精確計算已經累積幾次
  count: u32,           // 這一輪要再算幾次
  beam: vec2f,          // 照射範圍外緣、內緣角度的 cos
  near: f32,            // 亮度校正的基準距離
  plaster: u32,         // 1 = 全部改成石膏白
  table: u32,           // 0 木桌、1 白、2 灰、3 黑
  things: u32,
  levels: u32,          // 明度分階：0 不分、3 或 5 階、1 剪影
  tones: u32,           // 五大調：0 不用、1 只分區、2 分區並上色；3 分成亮暗兩塊、4 分成三個明度（結構與透視的步驟）
  eye: vec3f,           // 鏡頭的位置
  zoom: f32,            // 視角寬窄
  ahead: vec3f,         // 畫面正中央看出去的方向
  level: u32,           // 1 = 鏡頭保持水平，見 form.ts
  thing: array<Thing, 10>,
}
@group(0) @binding(0) var<uniform> s: Scene;
@group(0) @binding(1) var<storage, read_write> sum: array<vec4f>;    // 精確結果：rgb 亮度總和、a 次數
// 整組物件烘焙成的 3D 格子：rgb 顏色、a 到表面的距離。
// 直接看到的輪廓和影子用精確形狀算；彈跳只影響反光，查格子就夠，速度快好幾倍
@group(0) @binding(2) var grid: texture_3d<f32>;
@group(0) @binding(3) var smoothly: sampler;
@group(0) @binding(4) var bakeTo: texture_storage_3d<rgba16float, write>;
@group(0) @binding(5) var<storage, read_write> seen: array<vec4u>;   // 每個像素看到的：距離、法線、顏色與粗糙度、影子與不含細微凹凸的法線
@group(0) @binding(6) var<storage, read_write> soft: array<vec4f>;   // 低解析度的反光
@group(0) @binding(13) var<storage, read_write> raw: array<u32>;      // 分五大調要用的資料，見 measure
@group(0) @binding(14) var<storage, read> zones: array<u32>;          // tones.ts 分好的結果：每一格是第幾調，再往上 10 位元是這個物件多正對燈才算亮面

const TARGET = vec3f(0.0, 1.0, 0.0);  // 燈對準的位置
const WALL_Z = -5.0;                  // 背景布，皺摺往前凸出最多 FOLD
const FOLD = 0.5;
const CLOTH = vec3f(0.27, 0.33, 0.36);
const ROOM = 0.05;                    // 房間本身微弱的光，避免暗部全黑
const BOUNCES = 4;
const TABLE = 100;
const WALL = 101;
const TABLE_FAR = 102;   // 反光用的桌面：只取平均顏色，不算木紋

const LOW = vec3f(-2.6, 0.0, -2.6);  // 3D 格子涵蓋的範圍
const HIGH = vec3f(2.6, 3.3, 2.6);
const PAPER = 0.93;                   // 分亮暗時留白的地方，和 style.css 的紙同一個顏色
const GLOSSY = 0.1;                   // 玻璃亮點的粗糙度
const CELL = 4u;                      // 反光一格涵蓋的像素邊長

fn toLocal(i: u32, p: vec3f) -> vec3f {
  let q = (p - s.thing[i].at) / s.thing[i].scale;
  let r = s.thing[i].turn;
  return vec3f(r.x * q.x - r.y * q.z, q.y, r.y * q.x + r.x * q.z);
}
fn fromLocal(r: vec2f, v: vec3f) -> vec3f { return vec3f(r.x * v.x + r.y * v.z, v.y, r.x * v.z - r.y * v.x); }
fn gap(i: u32, p: vec3f) -> f32 {
  let v = toLocal(i, p);
  return shape(s.thing[i].kind, v, vec2f(length(v.xz), v.y)) * s.thing[i].scale;
}

fn march(i: u32, o: vec3f, d: vec3f, far: f32, any: bool) -> f32 {
  let c = o - s.thing[i].at - vec3f(0.0, s.thing[i].lift, 0.0);
  let b = dot(c, d);
  let k = b * b - dot(c, c) + s.thing[i].bound * s.thing[i].bound;
  if (k < 0.0) { return -1.0; }
  let end = min(sqrt(k) - b, far);
  if (end <= 0.0) { return -1.0; }
  if (scanned(s.thing[i].kind) >= 0) { return scanHit(scanned(s.thing[i].kind), toLocal(i, o), toLocal(i, s.thing[i].at + d), end, any); }
  var t = max(-b - sqrt(k), 0.0);
  var h = 1.0;
  for (var n = 0; n < 128 && t < end; n++) {
    h = gap(i, o + d * t);
    if (h < 5e-4) { return t; }
    t += h;
  }
  return select(-1.0, t, !any && t < end && h < 0.01);      // 視線貼著表面擦過，步數用完了還沒碰到：算碰到，邊緣才不會有破洞
}

fn folds(x: f32, y: f32) -> f32 {
  let u = x + 0.16 * y * sin(x * 0.5 + 1.0);
  let f = 0.5 + 0.5 * sin(1.9 * u + 1.2 * sin(0.8 * u + 0.4));
  return FOLD * (0.85 * f * f + 0.15 * (0.5 + 0.5 * sin(5.0 * u + 0.5 * y)));
}
fn cloth(o: vec3f, d: vec3f) -> f32 {
  let front = WALL_Z + FOLD;
  if (o.z > front && d.z >= 0.0) { return -1.0; }
  var t = select(0.0, (front - o.z) / d.z, o.z > front);
  for (var n = 0; n < 32; n++) {
    let p = o + d * t;
    if (p.z > front + 1e-3 || p.y < 0.0) { return -1.0; }
    let h = p.z - WALL_Z - folds(p.x, p.y);
    if (h < 1e-3) { return t; }
    t += h * 0.7;
  }
  return select(-1.0, t, d.z < 0.0);
}

struct Hit { t: f32, id: i32 }
fn hit(o: vec3f, d: vec3f) -> Hit {
  var h = Hit(1e9, -1);
  let floorT = -o.y / d.y;
  if (floorT > 0.0 && o.z + d.z * floorT > WALL_Z) { h = Hit(floorT, TABLE); }
  for (var i = 0u; i < s.things; i++) {
    let t = march(i, o, d, h.t, false);
    if (t >= 0.0) { h = Hit(t, i32(i)); }
  }
  if (h.id < 0 || h.id == TABLE) {
    let t = cloth(o, d);
    if (t >= 0.0 && t < h.t) { h = Hit(t, WALL); }
  }
  return h;
}
/** 被不透明的東西擋住；杯子另外由 filtered() 算 */
fn covered(o: vec3f, d: vec3f, far: f32) -> bool {
  for (var i = 0u; i < s.things; i++) { if (!glassAt(i) && march(i, o, d, far, true) >= 0.0) { return true; } }
  return false;
}
/** 背景布的皺摺也會擋住自己 */
fn creased(o: vec3f, d: vec3f) -> bool { return o.z < WALL_Z + FOLD && cloth(o, d) >= 0.0; }
fn blocked(o: vec3f, d: vec3f, far: f32) -> bool { return covered(o, d, far) || creased(o, d); }

fn normalAt(id: i32, p: vec3f) -> vec3f {
  if (id == TABLE) { return vec3f(0.0, 1.0, 0.0); }
  let e = 0.01;
  if (id == WALL) {
    let f = folds(p.x, p.y);
    return normalize(vec3f(f - folds(p.x + e, p.y), f - folds(p.x, p.y + e), e));
  }
  // 四個方向各查一次。起點故意寫成編譯時看不出來是 0，編譯器才不會展開成四份，形狀複雜時編譯快很多
  var n = vec3f(0.0);
  for (var k = min(i32(s.start), 0); k < 4; k++) {
    let v = vec3f(f32((k + 3) & 2), f32(k & 2), f32((k & 1) * 2)) - 1.0;
    n += v * gap(u32(id), p + v * 0.0015);
  }
  return normalize(n);
}

fn surface(id: i32, p: vec3f) -> Paint {
  var m: Paint;
  if (id == TABLE) { m = tablePaint(s.table, p); }
  else if (id == TABLE_FAR) {
    if (s.table == 0u) { m = Paint(vec3f(0.22, 0.12, 0.058), 0.0); } else { m = tablePaint(s.table, p); }
  }
  else if (id == WALL) { m = Paint(CLOTH, 0.0); }
  else {
    m = paint(s.thing[id].kind, toLocal(u32(id), p));
    if (s.plaster == 1u) { return Paint(vec3f(0.8), 0.0); }
  }
  if (s.plaster == 1u) { m.color = vec3f(dot(m.color, vec3f(0.2126, 0.7152, 0.0722))); }
  return m;
}

/** 視線直接打到的那一點，要緊接在 hit() 之後呼叫。g 是不含細微凹凸的法線 */
struct Front { n: vec3f, g: vec3f, m: Paint, scan: bool }
fn front(h: Hit, p: vec3f, d: vec3f) -> Front {
  if (h.id >= TABLE || scanned(s.thing[h.id].kind) < 0) { let n = normalAt(h.id, p); return Front(n, n, surface(h.id, p), false); }
  let it = s.thing[h.id];
  let k = scanSkin(h.t * zoom() / f32(s.size.y) / it.scale);
  var m = k.m;
  if (s.plaster == 1u) { m = Paint(vec3f(0.8), 0.0); }
  let g = fromLocal(it.turn, k.g);
  let side = select(1.0, -1.0, isSheet(scanned(it.kind)) && dot(g, d) > 0.0);      // 看到布的背面
  return Front(fromLocal(it.turn, k.n) * side, g * side, m, true);
}

/** 視線最後看到什麼：遇到杯子就穿過去。cup 是最先碰到的杯子，沒有就是 -1 */
struct Sight { h: Hit, p: vec3f, d: vec3f, keep: vec3f, left: f32, glow: f32, cup: i32 }
fn see(toward: vec3f, pick: bool) -> Sight {
  var v = Sight(Hit(0.0, -1), s.eye, toward, vec3f(1.0), 1.0, 0.0, -1);
  var far = 0.0;
  for (var k = 0; k < 6; k++) {
    v.h = hit(v.p, v.d);
    let clear = v.h.id >= 0 && v.h.id < TABLE && glassAt(u32(v.h.id));
    far += max(v.h.t, 0.0);
    if (!clear) { break; }
    if (v.cup < 0) { v.cup = v.h.id; }
    let w = through(u32(v.h.id), v.p + v.d * max(v.h.t - 2e-3, 0.0), v.d, pick, false);
    v.glow += w.glow * v.keep.g;
    v.keep *= w.keep;
    v.left *= w.left;
    v.p = w.p;
    v.d = w.d;
    v.h.id = -1;
  }
  v.p += v.d * v.h.t;
  v.h.t = far;
  return v;
}

fn look(p: vec3f) -> vec4f { return textureSampleLevel(grid, smoothly, (p - LOW) / (HIGH - LOW), 0.0); }
/** 布在格子裡有厚度，但真的布只有薄薄一層。從那個厚度裡出發的光線（布的背面、緊貼著布的東西）改查三角形，走到外面為止。傳回走了多遠，撞到東西就是負的再減 1 */
fn leaveSheet(o: vec3f, d: vec3f, far: f32) -> f32 {
  for (var i = 0u; i < s.things; i++) {
    if (!isSheet(scanned(s.thing[i].kind)) || gap(i, o) >= 0.01) { continue; }
    let end = march(i, o, d, min(far, 0.4), false);
    let stop = select(min(far, 0.4), end, end >= 0.0);
    for (var t = 0.03; t < stop; t += 0.03) {
      let p = o + d * t;
      for (var k = 0u; k < s.things; k++) { if (k != i && gap(k, p) < 0.01) { return -1.0 - t; } }
      if (end < 0.0 && gap(i, p) >= 0.01) { return t; }
    }
    return select(stop, -1.0 - end, end >= 0.0);
  }
  return 0.0;
}
fn marchGrid(o: vec3f, d: vec3f, far: f32) -> f32 {
  let skip = leaveSheet(o, d, far);
  if (skip < 0.0) { return -1.0 - skip; }
  let a = (LOW - o) / d;
  let b = (HIGH - o) / d;
  let near = min(a, b);
  let end = max(a, b);
  var t = max(max(near.x, near.y), max(near.z, skip));
  let stop = min(min(end.x, end.y), min(end.z, far));
  for (var n = 0; n < 48 && t < stop; n++) {
    let h = look(o + d * t).a;
    if (h < 0.01) { return t; }
    t += h;
  }
  return -1.0;
}

/** 照到的那一點：位置、法線、材質 */
struct Spot { p: vec3f, n: vec3f, m: Paint, found: bool }
/** 離開表面一點點再出發，才不會撞到自己；但不能穿到桌面底下，否則接觸處會漏光 */
fn lift(p: vec3f, n: vec3f) -> vec3f {
  let o = p + n * 0.026;
  return vec3f(o.x, max(o.y, 1e-3), o.z);
}
fn seeRough(o: vec3f, d: vec3f) -> Spot {
  var t = 1e9;
  var id = -1;
  let floorT = -o.y / d.y;
  if (floorT > 0.0) { t = floorT; id = TABLE; }
  if (d.z < 0.0) {
    let wallT = max((WALL_Z + 0.4 * FOLD - o.z) / d.z, 0.05);
    if (wallT < t) { t = wallT; id = WALL; }
  }
  let thingT = marchGrid(o, d, t);
  if (thingT >= 0.0) {
    let p = o + d * thingT;
    let k = vec2f(1.0, -1.0);
    let w = 0.03;
    var n = normalize(k.xyy * look(p + k.xyy * w).a + k.yyx * look(p + k.yyx * w).a + k.yxy * look(p + k.yxy * w).a + k.xxx * look(p + k.xxx * w).a);
    if (HAS_SHEET && dot(n, d) > 0.0) { n = -n; }      // 從背面打到布
    return Spot(lift(p, n), n, Paint(look(p).rgb, 0.0), true);
  }
  if (id < 0) { return Spot(o, d, Paint(d, 0.0), false); }
  let p = o + d * t;
  let n = normalAt(id, p);
  var m = surface(select(id, TABLE_FAR, id == TABLE), p);
  return Spot(p + n * 0.01, n, m, true);
}

fn basis(n: vec3f) -> mat3x3f {
  let up = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.9);
  let x = normalize(cross(up, n));
  return mat3x3f(x, cross(n, x), n);
}
fn disc(r: vec2f) -> vec2f {
  let a = 2.0 * PI * r.y;
  return sqrt(r.x) * vec2f(cos(a), sin(a));
}

var<private> seed: u32;
fn random() -> u32 {
  seed = seed * 747796405u + 2891336453u;
  let w = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  return (w >> 22u) ^ w;
}
fn unit(v: vec2u) -> vec2f { return vec2f(v >> vec2u(8u)) / 16777216.0; }

fn chance() -> f32 { return f32(random() >> 8u) / 16777216.0; }

// 前三組亂數改用分布平均的數列（6 維 R 數列，乘上 2^32），雜點消失得比純亂數快
const STEP = array(vec2u(3859688306u, 3468523226u), vec2u(3117001274u, 2801104767u), vec2u(2517223199u, 2262111973u));

// 直式畫面以寬度為準，物件才不會超出手機螢幕
fn zoom() -> f32 { return s.zoom * max(1.0, 1.05 * f32(s.size.y) / f32(s.size.x)); }
/** 像素對應的視線方向 */
fn sight(pixel: vec2f) -> vec3f {
  let p = (pixel - 0.5 * vec2f(s.size)) / f32(s.size.y);
  let level = s.level == 1u;
  let f = s.ahead / length(vec3f(s.ahead.x, select(s.ahead.y, 0.0, level), s.ahead.z));
  let right = normalize(cross(f, vec3f(0.0, 1.0, 0.0)));
  return normalize(f + zoom() * (p.x * right - p.y * select(cross(right, f), vec3f(0.0, 1.0, 0.0), level)));
}

// 原色模式用偏暖的燈、偏冷的環境；石膏模式一律中性，只看明暗
fn warm() -> vec3f { return select(vec3f(1.06, 0.98, 0.84), vec3f(1.0), s.plaster == 1u); }
fn cool() -> vec3f { return select(vec3f(0.85, 1.0, 1.25), vec3f(1.0), s.plaster == 1u) * ROOM; }

// 燈是一片朝向物件的圓盤；q 是圓盤上的位置（-1～1）
fn lampPoint(q: vec2f) -> vec3f {
  let b = basis(normalize(TARGET - s.light));
  return s.light + (b[0] * q.x + b[1] * q.y) * s.lightSize;
}
/** 燈上某一點照到 p 的亮度，還沒考慮遮擋。亮度依距離校正，所以移動燈不會過曝 */
fn shed(p: vec3f, n: vec3f, bulb: vec3f) -> f32 {
  let to = bulb - p;
  let l = normalize(to);
  let out = -dot(normalize(TARGET - s.light), l);
  return max(dot(n, l), 0.0) * max(out, 0.0) * smoothstep(s.beam.x, s.beam.y, out) * s.near * s.near / dot(to, to);
}
/** 細微凹凸只是改變法線，不是真的有起伏：在明暗交界處要跟著大的曲面一起變暗，否則會切出一條硬邊（Chiang 等人 2019） */
fn calm(n: vec3f, g: vec3f, l: vec3f) -> f32 {
  let k = clamp(dot(g, l) / max(dot(n, l) * dot(n, g), 1e-4), 0.0, 1.0);
  return k * (1.0 + k - k * k);
}
/** 查影子時離開表面多遠。掃描的表面有細小起伏，光擦過去會互相擋住，把明暗交界切成硬邊；越斜就離得越遠，越過這些起伏 */
fn rise(scan: bool, g: vec3f, l: vec3f) -> f32 { return 2e-3 + select(0.0, 0.035 * (1.0 - max(dot(g, l), 0.0)), scan); }
/** 粗糙度，去掉表示金屬的 1 */
fn grain(m: Paint) -> f32 { return select(m.rough, m.rough - 1.0, m.rough > 1.0); }
/** 有多少比例的光被表面直接反射；金屬本來就反射一大半 */
fn fresnel(m: Paint, nv: f32) -> f32 {
  let base = select(0.04, 0.55, m.rough > 1.0);
  return select(0.0, base + (1.0 - base) * pow(1.0 - nv, 5.0) * (1.0 - grain(m)), m.rough > 0.0);
}
/** 光澤的亮點 */
fn gloss(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let a2 = pow(rough, 4.0);
  let nh = max(dot(n, normalize(l + v)), 0.0);
  let k = nh * nh * (a2 - 1.0) + 1.0;
  let g = rough * rough * 0.5;
  return a2 / (k * k) / (4.0 * (max(dot(n, l), 0.0) * (1.0 - g) + g) * (max(dot(n, v), 0.02) * (1.0 - g) + g));
}
fn scatter(n: vec3f, r: vec2f) -> vec3f {
  let e = disc(r);
  return normalize(basis(n) * vec3f(e, sqrt(max(0.0, 1.0 - dot(e, e)))));
}

/** 從 o 往 d 看過去，經過彈跳後收到多少光 */
fn gather(start: vec3f, toward: vec3f) -> vec3f {
  var o = start;
  var d = toward;
  var light = vec3f(0.0);
  var keep = vec3f(1.0);
  for (var b = 1; b < BOUNCES; b++) {
    let spot = seeRough(o, d);
    if (!spot.found) { light += keep * cool(); break; }
    o = spot.p;
    keep *= spot.m.color;
    let lamp = lampPoint(disc(unit(vec2u(random(), random()))));
    let e = shed(o, spot.n, lamp);
    if (e > 0.0 && marchGrid(o, normalize(lamp - o), distance(lamp, o)) < 0.0) { light += keep * warm() * e; }
    // 已經很暗的光線隨機提早結束，留下的按機率補回亮度，平均結果不變
    let stay = clamp(1.6 * max(keep.x, max(keep.y, keep.z)), 0.1, 1.0);
    if (chance() > stay) { break; }
    keep /= stay;
    d = scatter(spot.n, unit(vec2u(random(), random())));
  }
  return light;
}

@compute @workgroup_size(4, 4, 4)
fn bake(@builtin(global_invocation_id) id: vec3u) {
  let p = LOW + (vec3f(id) + 0.5) / vec3f(textureDimensions(bakeTo)) * (HIGH - LOW);
  var near = 10.0;
  var which = 0;
  for (var i = 0u; i < s.things; i++) {
    if (glassAt(i)) { continue; }
    let g = gap(i, p);
    if (g < near) { near = g; which = i32(i); }
  }
  textureStore(bakeTo, id, vec4f(surface(which, p).color, near));
}

// ---------- 快速 ----------

fn packNormal(n: vec3f) -> u32 {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  return pack2x16snorm(select(p, (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)), n.z < 0.0));
}
fn unpackNormal(v: u32) -> vec3f {
  let p = unpack2x16snorm(v);
  var n = vec3f(p, 1.0 - abs(p.x) - abs(p.y));
  if (n.z < 0.0) { n = vec3f((1.0 - abs(n.yx)) * select(vec2f(-1.0), vec2f(1.0), n.xy >= vec2f(0.0)), n.z); }
  return normalize(n);
}

const RIM = 4u;
const SCAN = 8u;
// 影子那一格的低 4 位元放影子、是不是邊緣（RIM）、是不是掃描模型（SCAN），接著 4 位元是看到哪個物件（14 桌面、15 背景布），其餘 24 位元放不含細微凹凸的法線
const FINE = vec2f(4095.0);
const OTHERS = 14u;
fn packBroad(g: vec3f) -> u32 {
  let v = vec2u(round((unpack2x16snorm(packNormal(g)) * 0.5 + 0.5) * FINE));
  return (v.x << 8u) | (v.y << 20u);
}
fn broad(w: u32) -> vec3f { return unpackNormal(pack2x16snorm(vec2f(vec2u(w >> 8u, w >> 20u) & vec2u(FINE)) / FINE * 2.0 - 1.0)); }
fn owner(w: u32) -> u32 { return (w >> 4u) & 15u; }

@compute @workgroup_size(8, 8)
fn prime(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= s.size)) { return; }
  let e = see(sight(vec2f(id.xy) + 0.5), false);
  let clear = e.cup >= 0;
  var v = vec4u(bitcast<u32>(-1.0), 0u, 0u, 0u);
  var who = OTHERS + 1u;
  if (e.h.id >= 0) {
    let f = front(e.h, e.p, e.d);
    who = u32(select(e.h.id, e.h.id - TABLE + i32(OTHERS), e.h.id >= TABLE));
    let color = mix(CLOTH, f.m.color * e.keep, 0.5 + 0.5 * e.left);        // 杯子表面會反射一點背景布
    v = vec4u(bitcast<u32>(select(e.h.t, distance(s.eye, e.p), clear)), packNormal(f.n), pack4x8unorm(vec4f(sqrt(color), 0.5 * select(f.m.rough, 0.0, clear))), packBroad(f.g) | select(0u, SCAN, f.scan));
  }
  if (clear) { who = u32(e.cup); }          // 輪廓算杯子的
  v.w |= who << 4u;
  let at = id.y * s.size.x + id.x;
  seen[at] = v;
  remember(at, select(vec4f(0.0, 0.0, 0.0, -1.0), vec4f(e.p, 0.0), clear));
}

const SIDES = array(vec2i(1, 0), vec2i(-1, 0), vec2i(0, 1), vec2i(0, -1));
// 相鄰 4×4 個像素各查燈上不同的一點，顯示時再平均，等於每個像素查了 16 點，而且沒有雜點
@compute @workgroup_size(8, 8)
fn quick(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= s.size)) { return; }
  let at = id.y * s.size.x + id.x;
  let t = bitcast<f32>(seen[at].x);
  var p = placeOf(id.xy, t);
  if (sparkle(at) >= 0.0) {
    gleam = vec4f(s.light, sqrt(min(GLOSSY * GLOSSY + 0.35 * s.lightSize / distance(s.light, TARGET), 1.0)));
    remember(at, vec4f(p, see(sight(vec2f(id.xy) + 0.5), false).glow));
  }
  if (t < 0.0) { return; }
  let n = broad(seen[at].w);
  let k = f32(((id.x & 3u) * 5u + (id.y & 3u) * 4u) % 16u);
  let lamp = lampPoint(sqrt((k + 0.5) / 16.0) * vec2f(cos(k * 2.39996), sin(k * 2.39996)));
  p += n * (1e-3 + rise((seen[at].w & SCAN) > 0u, n, normalize(lamp - p)));
  var shade = 2u;                       // 0 被物件擋住、1 照得到、2 背對燈，不列入平均、3 被背景布的皺摺擋住
  if (shed(p, n, lamp) > 0.0) {
    let l = normalize(lamp - p);
    shade = 1u;
    if (covered(p, l, distance(lamp, p))) { shade = 0u; } else if (creased(p, l)) { shade = 3u; }
    // 只穿過一部分的光：讓 16 個像素裡有同樣比例的照得到
    else if (dot(filtered(p, l), vec3f(0.2126, 0.7152, 0.0722)) < (f32((u32(k) * 7u + 3u) % 16u) + 0.5) / 16.0) { shade = 0u; }
  }
  // 旁邊是別的面：這個像素的精確結果會混到兩個面，分階時不能拿來平均（見 squint）
  var rim = false;
  for (var i = 0; i < 4; i++) {
    let q = vec2u(clamp(vec2i(id.xy) + SIDES[i], vec2i(0), vec2i(s.size) - 1));
    let w = seen[q.y * s.size.x + q.x];
    rim = rim || abs(bitcast<f32>(w.x) - t) > 0.15 || dot(broad(w.w), n) < 0.9;
  }
  seen[at].w = (seen[at].w & ~7u) | shade | select(0u, RIM, rim);
}

fn softSize() -> vec2u { return (s.size + CELL - 1u) / CELL; }
fn softPixel(c: vec2u) -> vec2u { return min(c * CELL + CELL / 2u, s.size - 1u); }

@compute @workgroup_size(8, 8)
fn bounce(@builtin(global_invocation_id) id: vec3u) {
  let size = softSize();
  if (any(id.xy >= size)) { return; }
  let pixel = softPixel(id.xy);
  let v = seen[pixel.y * s.size.x + pixel.x];
  let t = bitcast<f32>(v.x);
  var light = vec3f(0.0);
  if (t >= 0.0) {
    let n = unpackNormal(v.y);
    let p = lift(placeOf(pixel, t), n);
    seed = (id.y * size.x + id.x) * 9781u + 1u;    // 每次用同一組亂數，移動燈時不會閃爍
    let offset = vec2u(random(), random());
    for (var i = 0u; i < 12u; i++) { light += gather(p, scatter(n, unit(offset + i * STEP[0]))) / 12.0; }
  }
  soft[id.y * size.x + id.x] = vec4f(light, t);
}

// ---------- 精確 ----------

fn trace(pixel: vec2f, i: u32, offset: array<vec2u, 3>) -> vec3f {
  let lamp = lampPoint(disc(unit(offset[1] + i * STEP[1])));
  gleam = vec4f(lamp, GLOSSY);
  let v = see(sight(pixel + unit(offset[0] + i * STEP[0])), true);
  let sparks = warm() * v.glow;
  if (v.h.id < 0) { return cool() * v.keep + sparks; }
  let d = v.d;
  let at = v.p;
  let f = front(v.h, at, d);
  let n = f.n;
  let m = f.m;
  let shine = fresnel(m, max(-dot(n, d), 0.02));

  var light = vec3f(0.0);
  let l = normalize(lamp - at);
  let o = at + f.g * rise(f.scan, f.g, l);
  let e = shed(o, n, lamp) * calm(n, f.g, l);
  if (e > 0.0 && !blocked(o, l, distance(lamp, o))) {
    var glow = m.color * (1.0 - shine);
    if (m.rough > 0.0) { glow += min(shine * gloss(n, -d, l, grain(m)), 20.0); }
    light = warm() * glow * e * filtered(o, l);
  }

  let r = unit(offset[2] + i * STEP[2]);
  let next = lift(at, f.g);
  if (chance() < shine) {
    let a2 = pow(grain(m), 4.0);
    let c = sqrt((1.0 - r.x) / (1.0 + (a2 - 1.0) * r.x));
    let sine = sqrt(1.0 - c * c);
    let mirrored = reflect(d, basis(n) * vec3f(sine * cos(2.0 * PI * r.y), sine * sin(2.0 * PI * r.y), c));
    if (dot(mirrored, n) > 0.0) { light += gather(next, mirrored); }
  } else {
    light += m.color * gather(next, scatter(n, r));
  }
  return light * v.keep + sparks;
}

@compute @workgroup_size(8, 8)
fn refine(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= s.size)) { return; }
  let at = id.y * s.size.x + id.x;
  seed = at * 9781u + 1u;
  var offset: array<vec2u, 3>;
  for (var k = 0; k < 3; k++) { offset[k] = vec2u(random(), random()); }
  seed ^= (s.start + 1u) * 26699u;

  var total = vec3f(0.0);
  for (var i = 0u; i < s.count; i++) { total += trace(vec2f(id.xy), s.start + i, offset); }
  let before = select(sum[at], vec4f(0.0), s.start == 0u);
  sum[at] = before + vec4f(total, f32(s.count));
}

// ---------- 顯示 ----------

@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

/** 彈回來的光，由低解析度的結果平均而來；只取同一個面上的，物件邊緣才不會糊掉 */
fn bounced(pixel: vec2u, p: vec3f, g: vec3f) -> vec3f {
  let size = vec2i(softSize());
  let home = vec2f(pixel) / f32(CELL) - 0.5;
  var back = vec3f(0.0);
  var weight = 0.0;
  for (var y = -2; y <= 3; y++) {
    for (var x = -2; x <= 3; x++) {
      let cell = vec2i(floor(home)) + vec2i(x, y);
      if (any(cell < vec2i(0)) || any(cell >= size)) { continue; }
      let near = softPixel(vec2u(cell));
      let c = seen[near.y * s.size.x + near.x];
      let far = bitcast<f32>(c.x);
      let away = vec2f(cell) - home;
      let q = placeOf(near, far);
      let w = exp(-dot(away, away) * 0.22) * (pow(max(dot(broad(c.w), g), 0.0), 6.0) * exp(-12.0 * abs(dot(q - p, g))) + 1e-4);
      back += soft[cell.y * size.x + cell.x].rgb * w;
      weight += w;
    }
  }
  return back / max(weight, 1e-6);
}

/** 影子也和同一個面上的鄰近像素平均：x 照得到、y 被物件擋住、z 全部 */
fn lamplight(pixel: vec2u, t: f32, g: vec3f) -> vec3f {
  let last = vec2i(s.size) - 1;
  var sum = vec3f(0.0);
  // 三角形權重剛好讓 16 個取樣點各佔一樣的份量
  for (var y = -3; y <= 3; y++) {
    for (var x = -3; x <= 3; x++) {
      let q = vec2u(clamp(vec2i(pixel) + vec2i(x, y), vec2i(0), last));
      let w = seen[q.y * s.size.x + q.x];
      let lit = w.w & 3u;
      if (lit == 2u || abs(bitcast<f32>(w.x) - t) > 0.15 || dot(broad(w.w), g) < 0.8) { continue; }
      sum += f32((4 - abs(x)) * (4 - abs(y))) / 256.0 * vec3f(f32(lit == 1u), f32(lit == 0u), 1.0);
    }
  }
  return sum;
}

fn preview(pixel: vec2u) -> vec3f {
  let v = seen[pixel.y * s.size.x + pixel.x];
  let t = bitcast<f32>(v.x);
  let sparks = warm() * max(sparkle(pixel.y * s.size.x + pixel.x), 0.0);
  if (t < 0.0) { return cool() + sparks; }
  let n = unpackNormal(v.y);
  let g = broad(v.w);
  let d = sight(vec2f(pixel) + 0.5);
  let p = placeOf(pixel, t);
  let c = unpack4x8unorm(v.z);
  let m = Paint(c.rgb * c.rgb, c.a * 2.0);
  let light = lamplight(pixel, t, g);
  let open = light.x / max(light.z, 0.25);
  let back = bounced(pixel, p, g);

  var e = 0.0;
  for (var k = 0.0; k < 4.0; k += 1.0) {
    let lamp = lampPoint(0.7 * vec2f(cos(k * 1.5708 + 0.4), sin(k * 1.5708 + 0.4)));
    e += 0.25 * shed(p, n, lamp) * calm(n, g, normalize(lamp - p));
  }
  let shine = fresnel(m, max(-dot(n, d), 0.02));
  var glow = m.color * (1.0 - shine);
  if (m.rough > 0.0) {
    // 燈越大，亮點越大也越柔
    let a = grain(m) * grain(m);
    let wide = min(a + 0.35 * s.lightSize / distance(s.light, p), 1.0);
    glow += min(shine * gloss(n, -d, normalize(s.light - p), sqrt(wide)), 20.0);
  }
  return warm() * glow * e * open + back * (m.color * (1.0 - shine) + shine) + sparks;
}

/** 替 tones.ts 準備資料，每 4×4 個像素一格。從低位元起：看到哪個物件 4、燈照的情形 2（同 quick 的 shade）、面向燈的程度 10、彈回來多少 16 */
@compute @workgroup_size(8, 8)
fn measure(@builtin(global_invocation_id) id: vec3u) {
  let size = softSize();
  if (any(id.xy >= size)) { return; }
  let pixel = softPixel(id.xy);
  let v = seen[pixel.y * s.size.x + pixel.x];
  let t = bitcast<f32>(v.x);
  var cell = 63u;
  if (sparkle(pixel.y * s.size.x + pixel.x) >= 0.0) { cell = owner(v.w) | (3u << 4u); }      // 透明的杯子沒有五大調
  else if (t >= 0.0) {
    let who = owner(v.w);
    var count: array<u32, 4>;
    for (var k = 0u; k < 16u; k++) {
      let q = min(id.xy * CELL + vec2u(k & 3u, k >> 2u), s.size - 1u);
      let w = seen[q.y * s.size.x + q.x].w;
      if (owner(w) == who) { count[w & 3u]++; }
    }
    var how = 0u;
    for (var k = 1u; k < 4u; k++) { if (count[k] > count[how]) { how = k; } }
    let g = broad(v.w);
    let p = placeOf(pixel, t);
    let facing = dot(g, normalize(s.light - p));
    if (how == 0u && facing < 0.12 && who < OTHERS) { how = 2u; }     // 光擦過去、被自己的起伏擋住，算是背光
    else if (how == 2u && facing > 0.05) { how = 3u; }            // 不是背光，是在照射範圍外
    let back = dot(bounced(pixel, p, g), vec3f(0.2126, 0.7152, 0.0722));
    // 面向燈的程度不管遠近，同一個平面才會是同一調
    let toward = select(max(dot(g, normalize(s.light - TARGET)), 0.0), clamp(slant(v.y), 0.0, 1.0), s.tones > 2u);
    cell = who | (how << 4u) | (u32(toward * 1023.0) << 6u) | (u32(min(back, 1.0) * 65535.0) << 16u);
  }
  raw[id.y * size.x + id.x] = cell;
}

/** 分三個明度時面向燈的程度。頂面和側面差不多亮的話，算頂面亮 */
fn slant(normal: u32) -> f32 {
  let n = unpackNormal(normal);
  return dot(n, normalize(s.light - TARGET)) + 0.05 * n.y;
}
fn dye(zone: i32, gray: f32) -> vec3f {
  if (s.tones > 2u) { return vec3f(select(select(0.42, 0.55, s.tones == 3u), select(PAPER, 0.7, s.tones == 4u && zone == 2), zone < 3)); }
  return mix(vec3f(gray), HUES[zone - 1] * (0.55 + 0.45 * gray), 0.7);
}
/** 五大調的顏色 */
fn tint(pixel: vec2u, gray: f32) -> vec3f {
  let size = vec2i(softSize());
  let v = seen[pixel.y * s.size.x + pixel.x];
  let who = owner(v.w);
  if (who >= OTHERS) {      // 桌面和背景布只有投影，直接看影子，邊緣才細緻
    let light = lamplight(pixel, bitcast<f32>(v.x), broad(v.w));
    return mix(vec3f(gray), dye(5, gray), smoothstep(0.42, 0.58, light.y / max(light.z, 1e-3)) * step(0.0, bitcast<f32>(v.x)));
  }
  // 物件上由每一格投票，交界才會是平順的曲線
  let home = vec2f(pixel) / f32(CELL) - 0.5;
  var vote: array<f32, 7>;
  var bar = 0u;
  for (var y = -2; y <= 3; y++) {
    for (var x = -2; x <= 3; x++) {
      let c = clamp(vec2i(floor(home)) + vec2i(x, y), vec2i(0), size - 1);
      let near = softPixel(vec2u(c));
      if (owner(seen[near.y * s.size.x + near.x].w) != who) { continue; }
      let away = vec2f(c) - home;
      let cell = zones[c.y * size.x + c.x];
      vote[cell & 7u] += exp(-dot(away, away) * 0.3);
      bar = max(bar, cell >> 8u);
    }
  }
  // 亮面和灰面的交界每個像素各自比，斜線才不會有鋸齒
  if (s.tones == 4u) {
    let lit = vote[1] + vote[2];
    vote[1] = lit * smoothstep(-0.004, 0.004, slant(v.y) - f32(bar) / 1023.0);
    vote[2] = lit - vote[1];
  }
  var color = vec3f(0.0);
  var all = 1e-9;
  for (var k = 0; k < 7; k++) {
    let w = pow(vote[k], 9.0);
    if (k == 0) { color += w * vec3f(gray); } else { color += w * dye(k, gray); }
    all += w;
  }
  return color / all;
}

/** 分階用：把同一個面上的鄰近像素平均，像瞇眼看一樣去掉細節，交界處也不會有雜點 */
fn squint(pixel: vec2u) -> vec3f {
  let v = seen[pixel.y * s.size.x + pixel.x];
  let t = bitcast<f32>(v.x);
  let n = broad(v.w);
  let last = vec2i(s.size) - 1;
  var total = vec4f(0.0);
  for (var y = -3; y <= 3; y++) {
    for (var x = -3; x <= 3; x++) {
      if (x * x + y * y > 10) { continue; }
      let q = vec2u(clamp(vec2i(pixel) + vec2i(x, y) * 2, vec2i(0), last));
      let at = q.y * s.size.x + q.x;
      let w = seen[at];
      if ((w.w & RIM) > 0u || abs(bitcast<f32>(w.x) - t) > 0.15 || dot(broad(w.w), n) < 0.9) { continue; }
      total += sum[at];
    }
  }
  if (total.a == 0.0) { total = sum[pixel.y * s.size.x + pixel.x]; }     // 蘋果梗這類很細的地方
  return total.rgb / total.a;
}

/** 剪影：這個像素有多少是物件。和旁邊的像素平均，邊緣才不會有鋸齒 */
fn figure(pixel: vec2u) -> f32 {
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let q = vec2u(clamp(vec2i(pixel) + vec2i(x, y), vec2i(0), vec2i(s.size) - 1));
      if (owner(seen[q.y * s.size.x + q.x].w) < OTHERS) { sum += f32((2 - abs(x)) * (2 - abs(y))) / 16.0; }
    }
  }
  return sum;
}

@fragment fn show(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = vec2u(at.xy);
  // 和紙上練習負空間一樣：空隙塗黑，物件留白
  if (s.levels == 1u) { return vec4f(vec3f(mix(0.13, 0.88, figure(pixel))), 1.0); }
  let done = f32(s.start + s.count);
  let sure = smoothstep(6.0, 60.0, done);          // 精確結果夠乾淨了才淡入
  var x = vec3f(0.0);
  if (sure > 0.0) {
    if (s.levels > 0u) { x = squint(pixel); } else {
      let v = sum[pixel.y * s.size.x + pixel.x];
      x = v.rgb / v.a;
    }
  }
  if (sure < 1.0) { x = mix(preview(pixel), x, sure); }
  // 只壓縮快要過曝的部分，其餘亮度不動，明暗關係才可信
  x = select(x, 0.8 + 0.2 * (1.0 - exp((0.8 - x) / 0.2)), x > vec3f(0.8));
  if (s.levels > 0u || s.tones == 2u) { x = vec3f(dot(x, vec3f(0.2126, 0.7152, 0.0722))); }
  x = select(1.055 * pow(x, vec3f(1.0 / 2.4)) - 0.055, 12.92 * x, x < vec3f(0.0031308));
  if (s.levels > 0u) {
    // 石膏白：依看起來的亮度平均切成幾段。原色的東西整體較暗，分界跟著往暗處移，才不會全部擠在最暗那一階。
    // 每段只用中間那個灰；交界處柔化一個像素，才不會有鋸齒
    let n = f32(s.levels);
    let v = pow(min(x.r, 0.999), select(0.65, 1.0, s.plaster == 1u)) * n;
    let edge = clamp(fwidth(v), 0.01, 0.5);
    x = vec3f((floor(v) + smoothstep(1.0 - edge, 1.0, fract(v)) + 0.5) / n);
    if (s.tones < 2u) { return vec4f(x, 1.0); }
  }
  if (s.tones > 1u) { x = tint(pixel, select(x.r, PAPER, s.tones > 2u)); }
  // 加上不到一階的雜訊，平滑的牆面才不會出現一圈一圈的色階
  let dither = fract(52.9829189 * fract(dot(at.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  return vec4f(x + dither / 255.0, 1.0);
}
