// 自動檢查：開啟頁面、換幾種打光截圖到 tools/shots/，並量幾個點的亮度確認光影正確
// 用法：node tools/shot.mjs
import { chromium } from 'playwright-core'
import { build } from 'vite'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync } from 'node:fs'

const OUT = 'tools/shots'
mkdirSync(OUT, { recursive: true })
// 測建置後的版本，才會和使用者看到的一樣（壓縮可能改變行為）。輸出到暫存位置，不影響 dist
const DIST = 'node_modules/.shot'
await build({ logLevel: 'error', build: { outDir: DIST, emptyOutDir: true } })
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp' }
const server = createServer((q, a) => { const f = q.url.replace(/\?.*/, '').replace(/\/$/, '/index.html'); a.setHeader('content-type', TYPES[f.split('.').pop()] ?? 'text/plain'); a.end(readFileSync(DIST + f)) })
await new Promise((done) => server.listen(0, done))
const url = `http://localhost:${server.address().port}/`
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] })
const errors = []

async function open(options) {
  const page = await (await browser.newContext(options)).newPage()
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url)
  return page
}
const clean = (page, n = 500) => page.waitForFunction((n) => Number(document.querySelector('#view').dataset.samples) >= n, n, { timeout: 60000 })
/** 把燈放到俯視圖上的位置（-1～1） */
async function light(page, x, y) {
  const b = await page.locator('#dome').boundingBox()
  await page.mouse.click(b.x + b.width * (x + 1) / 2, b.y + b.height * (y + 1) / 2)
}
/** 量截圖上某一小塊的平均亮度（0～255），座標是畫布的比例 */
async function tone(page, x, y) {
  const b = await page.locator('#view').boundingBox()
  const png = await page.screenshot({ clip: { x: b.x + b.width * x - 3, y: b.y + b.height * y - 3, width: 6, height: 6 } })
  return page.evaluate(async (src) => {
    const i = new Image(); i.src = src; await i.decode()
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0)
    const d = c.getImageData(0, 0, i.width, i.height).data
    let s = 0; for (let k = 0; k < d.length; k += 4) s += d[k]
    return Math.round(s / (d.length / 4))
  }, 'data:image/png;base64,' + png.toString('base64'))
}

const pick = async (page, name) => { await page.locator('#panel label:visible').getByText(name, { exact: true }).click(); await clean(page); await page.waitForSelector('#curtain:not(.on)', { state: 'attached' }); await page.waitForTimeout(400) }
const slide = (page, id, v) => page.evaluate(([id, v]) => { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })) }, [id, v])

const pc = await open({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 })
await clean(pc)
await pc.waitForTimeout(900)
await pc.screenshot({ path: `${OUT}/pc.png` })
const names = await pc.locator('#objects label').allTextContents()
for (const name of names) {
  await pick(pc, name)
  await pc.locator('#view').screenshot({ path: `${OUT}/物件-${name}.png` })
}

// 側光時，球的暗部只靠桌面反光照亮：桌面越白，暗部應該越亮
await pick(pc, '球')
await pick(pc, '石膏白')
await light(pc, -0.8, 0)
const dark = {}
for (const name of ['黑', '灰', '白']) {
  await pick(pc, name)
  dark[name] = await tone(pc, 0.555, 0.62)
}
await pc.screenshot({ path: `${OUT}/石膏白.png` })
console.log('暗部亮度', dark, dark['黑'] < dark['灰'] && dark['灰'] < dark['白'] ? '通過' : '不通過')

// 五大調：同一顆球，白桌面有反光，黑桌面沒有；猜題圈起來的地方，上色後要和答案同一個顏色
await pick(pc, '標示')
const shown = {}
for (const name of ['黑', '白']) {
  await pick(pc, name)
  shown[name] = await pc.locator('#tags div:not([hidden])').allTextContents()
  await pc.locator('main').screenshot({ path: `${OUT}/五大調-${name}桌面.png` })
}
console.log('五大調', shown, !shown['黑'].includes('反光') && ['亮面', '灰面', '明暗交界線', '反光', '投影'].every((n) => shown['白'].includes(n)) ? '通過' : '不通過')
await pick(pc, '猜題')
let match = 0
for (let k = 0; k < 10; k++) {
  await pc.waitForSelector('#ring:not([hidden])', { state: 'attached' })
  if (!k) await pc.screenshot({ path: `${OUT}/猜題.png` })
  await pc.locator('#quiz div button').nth(k % 5).click()
  await clean(pc, 100)
  const at = await pc.evaluate(() => { const r = document.querySelector('#ring'), { e, f } = new DOMMatrix(r.style.transform); r.style.opacity = 0; return { x: e - 1, y: f - 1, width: 2, height: 2 } })
  const png = await pc.screenshot({ clip: at })
  match += await pc.evaluate(async (src) => {
    document.querySelector('#ring').style.opacity = 1
    const i = new Image(); i.src = src; await i.decode()
    const c = new OffscreenCanvas(2, 1).getContext('2d')
    c.drawImage(i, 0, 0, 1, 1); c.fillStyle = getComputedStyle(document.querySelector('#quiz .yes')).getPropertyValue('--hue'); c.fillRect(1, 0, 1, 1)
    const d = c.getImageData(0, 0, 2, 1).data, hue = ([r, g, b]) => Math.atan2(Math.sqrt(3) * (g - b), 2 * r - g - b), off = Math.abs(hue(d.slice(0, 3)) - hue(d.slice(4, 7)))
    return Math.min(off, 2 * Math.PI - off) < 0.4 ? 1 : 0
  }, 'data:image/png;base64,' + png.toString('base64'))
  if (k < 9) await pc.locator('#next').click()
}
await pc.screenshot({ path: `${OUT}/猜題-答案.png` })
console.log('猜題', `${match}／10 題的位置和答案一致`, match === 10 ? '通過' : '不通過')
await pick(pc, '不標示')
await light(pc, -0.42, 0.26)

// 明度分階：畫面應該只剩那幾種灰，而且切換時不用重算
await pick(pc, '石膏組')
for (const n of [5, 3]) {
  await pc.locator('#panel label:visible').getByText(n + ' 階', { exact: true }).click()
  await pc.waitForTimeout(200)
  const again = await pc.evaluate(() => Number(document.querySelector('#view').dataset.samples)) < 500
  await pc.locator('#view').screenshot({ path: `${OUT}/明度-${n}階.png` })
  const share = await pc.evaluate(async ([src, n]) => {
    const i = new Image(); i.src = src; await i.decode()
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0)
    const d = c.getImageData(0, 0, i.width, i.height).data, grays = Array.from({ length: n }, (_, k) => (k + 0.5) / n * 255)
    let hit = 0; for (let k = 0; k < d.length; k += 4) if (grays.some((g) => Math.abs(d[k] - g) < 3)) hit++
    return Math.round(hit / (d.length / 4) * 1000) / 10
  }, ['data:image/png;base64,' + readFileSync(`${OUT}/明度-${n}階.png`).toString('base64'), n])
  console.log(`明度 ${n} 階`, share + '% 的畫面是這幾種灰', share > 97 && !again ? '通過' : '不通過')
}
// 剪影：只有黑白兩種灰，水壺把手中間的空隙也要挖空；和五大調不能同時選
await pick(pc, '水壺')
await pick(pc, '標示')
await pc.locator('#panel label:visible').getByText('剪影', { exact: true }).click()
await pc.waitForTimeout(300)
const flat = { 把手中間: await tone(pc, 0.344, 0.5), 壺身: await tone(pc, 0.5, 0.6), 桌面影子: await tone(pc, 0.8, 0.67) }
await pc.locator('#view').screenshot({ path: `${OUT}/剪影.png` })
const alone = await pc.evaluate(() => document.querySelector('[name=tones]:checked').value === 'off' && document.querySelector('#tags').hidden)
console.log('剪影', flat, flat['把手中間'] < 40 && flat['桌面影子'] < 40 && flat['壺身'] > 215 && alone ? '通過' : '不通過')
// 比例線：外框要貼著剪影的邊緣，差不到一格（4 個像素）
await pick(pc, '比例')
const frame = await pc.evaluate(() => { const b = document.querySelector('#guides .bold').getBBox(); for (const o of document.querySelectorAll('#guides, .langs')) o.style.opacity = 0; return [b.x, b.y, b.x + b.width, b.y + b.height] })
const bare = await pc.locator('#view').screenshot()
const edges = await pc.evaluate(async (src) => {
  for (const o of document.querySelectorAll('#guides, .langs')) o.style.opacity = ''
  const i = new Image(); i.src = src; await i.decode()
  const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0)
  const d = c.getImageData(0, 0, i.width, i.height).data, k = i.width / document.querySelector('#view').clientWidth, e = [Infinity, Infinity, 0, 0]
  for (let y = 0; y < i.height; y++) for (let x = 0; x < i.width; x++) if (d[(y * i.width + x) * 4] > 128) { e[0] = Math.min(e[0], x); e[1] = Math.min(e[1], y); e[2] = Math.max(e[2], x + 1); e[3] = Math.max(e[3], y + 1) }
  return e.map((v) => v / k)
}, 'data:image/png;base64,' + bare.toString('base64'))
const gap = Math.max(...frame.map((v, i) => Math.abs(v - edges[i])))
console.log('比例線', await pc.locator('#guides text').textContent(), `外框最多差 ${gap.toFixed(1)} px`, gap < 4 ? '通過' : '不通過')
await pc.locator('main').screenshot({ path: `${OUT}/比例線.png` })
await pick(pc, '格子')
await pc.locator('main').screenshot({ path: `${OUT}/格線.png` })
await pick(pc, '不加線')
await pick(pc, '不分')

await pick(pc, '靜物組')
await pick(pc, '原色')
await pick(pc, '木')
for (const [name, x, y, set] of [['小燈窄光', -0.42, 0.26, { size: 0, beam: 20 }], ['大燈', -0.42, 0.26, { size: 1, beam: 90 }], ['逆光', 0.3, -0.6, { size: 0.45, beam: 58 }], ['轉動', -0.42, 0.26, { spin: 120 }]]) {
  await light(pc, x, y)
  for (const [id, v] of Object.entries(set)) await slide(pc, id, v)
  await clean(pc)
  await pc.locator('#view').screenshot({ path: `${OUT}/打光-${name}.png` })
}

// 換場景：連續擷取實際畫出來的小人（不含地板），姿勢要一直變化才算有在走路
{
  const svg = await pc.locator('#curtain svg').boundingBox(), clip = { x: svg.x, y: svg.y, width: svg.width, height: svg.height * 0.84 }
  await pc.locator('#panel label:visible').getByText('水果組', { exact: true }).click()
  await pc.waitForSelector('#curtain.on')
  const start = Date.now(), poses = new Set()
  let n = 0
  while (await pc.locator('#curtain.on').count()) {
    const png = await pc.screenshot({ clip })
    if (Date.now() - start > 200 && await pc.locator('#curtain.on').count()) { poses.add(png.toString('base64')); await pc.screenshot({ path: `${OUT}/走路-${n++}.png`, clip: svg }) }
  }
  console.log('換場景', Date.now() - start, 'ms，小人姿勢', poses.size, '種 / 擷取', n, '張', poses.size > Math.max(2, n / 2) ? '通過' : '不通過')
}
let from
await pick(pc, '靜物組')

// 分享打光：用網址打開的畫面，設定要一模一樣
{
  const state = (page) => page.evaluate(() => [...document.querySelectorAll('#panel input')].filter((i) => i.type === 'range' || i.checked).map((i) => i.value).join() + document.querySelector('#lamp').style.cssText)
  await pc.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await pick(pc, '灰')
  await slide(pc, 'spin', 30)
  await light(pc, 0.5, -0.1)
  await pc.locator('#share').click()
  await pc.waitForTimeout(200)
  const other = await pc.context().newPage()
  await other.goto(await pc.evaluate(() => navigator.clipboard.readText()))
  const [a, b] = [await state(pc), await state(other)]
  console.log('分享打光', a, a === b ? '通過' : '不通過 ' + b)
  await other.close()
  await pick(pc, '木')
  await slide(pc, 'spin', 0)
  await light(pc, -0.42, 0.26)
}

// 透明的杯子：看得到後面的背景布，剪影是實心的，猜題會說明不能考
await pick(pc, '酒杯')
{
  const see = Math.abs(await tone(pc, 0.5, 0.18) - await tone(pc, 0.57, 0.1))
  await pc.locator('#panel label:visible').getByText('剪影', { exact: true }).click()
  await pc.waitForTimeout(300)
  const solid = await tone(pc, 0.5, 0.18)
  await pick(pc, '不分')
  await pc.locator('#panel label:visible').getByText('猜題', { exact: true }).click()
  const quiz = await pc.locator('#quiz p').textContent()
  await pick(pc, '不標示')
  console.log('透明的杯子', { 和背景差: see, 剪影: solid }, quiz, see < 25 && solid > 215 && quiz.includes('透明') ? '通過' : '不通過')
}
await pick(pc, '靜物組')

// 計時作畫：碰到畫面不會動到燈，倒數照時鐘走，結束後面板回來
{
  const lamp = () => pc.evaluate(() => document.querySelector('#lamp').style.left), text = () => pc.locator('#clock b').textContent()
  await pc.locator('#draw').click()
  await pc.locator('#timer button[value="150"]').click()
  await pc.waitForSelector('.drawing')
  const start = await text(), before = await lamp()
  await pc.mouse.move(300, 400); await pc.mouse.down(); await pc.mouse.move(500, 450, { steps: 4 }); await pc.mouse.up()
  const still = before === await lamp()
  await pc.screenshot({ path: `${OUT}/計時作畫.png` })
  await pc.evaluate(() => { const now = Date.now; Date.now = () => now() + 149 * 60_000; window.__now = now })
  await pc.waitForTimeout(400)
  const later = await text()
  await pc.evaluate(() => { const now = window.__now; Date.now = () => now() + 151 * 60_000 })
  await pc.waitForTimeout(400)
  const end = await text()
  await pc.locator('#stop').click()
  await pc.evaluate(() => { Date.now = window.__now })
  // 自訂分鐘：拉桿和數字框同步，超出 1～150 不能開始
  await pc.locator('#draw').click()
  await pc.locator('#slide').fill('47')
  const same = await pc.locator('#minutes').inputValue() === '47'
  await pc.locator('#minutes').fill('151')
  await pc.locator('#begin').click()
  const stopped = await pc.locator('#timer').evaluate((d) => d.open)
  await pc.locator('#minutes').fill('7')
  await pc.locator('#minutes').press('Enter')
  await pc.waitForSelector('.drawing')
  const own = await text()
  await pc.locator('#stop').click()
  console.log('自訂時間', own, same && stopped && /^0(7:00|6:59)$/.test(own) ? '通過' : '不通過')
  console.log('計時作畫', start, '→', later, '→', end, /^2:(30:00|29:59)$/.test(start) && /^00:5\d$/.test(later) && end === '時間到' && still && await pc.locator('#panel').isVisible() ? '通過' : '不通過')
}

// 結構與透視：線和算出來的畫面要對齊。立方體右邊那一面是暗的，左右兩邊應該剛好在兩條直立的線上
{
  const at = () => pc.evaluate(() => ['spin', 'high'].map((id) => document.getElementById(id).valueAsNumber).concat(document.querySelector('#lamp').style.left))
  await pick(pc, '結構與透視')
  for (const name of ['長方體', '圓柱', '圓錐', '球', '圓錐穿插圓柱', '兩塊木塊', '兩排方塊', '立方體']) { await pick(pc, name); await pick(pc, '透視線'); await pc.locator('main').screenshot({ path: `${OUT}/透視-${name}.png` }) }
  await pick(pc, '結構線')
  for (const name of ['完整', '三明度', '分亮暗']) { await pick(pc, name); await pc.locator('main').screenshot({ path: `${OUT}/步驟-${name}.png` }) }
  const lines = await pc.evaluate(() => {
    document.querySelector('#guides').style.opacity = 0
    return document.querySelector('#guides .solid').getAttribute('d').split('M').slice(1).map((l) => l.split('L').map((p) => p.split(' ').map(Number))).filter((l) => Math.abs(l[0][0] - l.at(-1)[0]) < 0.3).map((l) => [l[0][0], ...[l[0][1], l.at(-1)[1]].sort((a, b) => a - b)]).sort((a, b) => a[0] - b[0])
  })
  const [, front, side] = lines, y = front[1] + (front[2] - front[1]) * 0.1, png = await pc.locator('#view').screenshot()
  const run = await pc.evaluate(async ([src, y]) => {
    document.querySelector('#guides').style.opacity = 1
    const i = new Image(); i.src = src; await i.decode()
    const c = new OffscreenCanvas(i.width, i.height).getContext('2d'); c.drawImage(i, 0, 0)
    const k = i.width / document.querySelector('#view').clientWidth, d = c.getImageData(0, Math.round(y * k), i.width, 1).data, xs = []
    for (let x = 0; x < i.width; x++) if (d[x * 4] < 190) xs.push(x / k)
    return [xs[0], xs.at(-1)]
  }, ['data:image/png;base64,' + png.toString('base64'), y])
  const off = Math.max(Math.abs(run[0] - front[0]), Math.abs(run[1] - side[0]))
  const before = await at(), v = await pc.locator('#view').boundingBox()
  await pc.mouse.move(v.x + 300, v.y + 300); await pc.mouse.down(); await pc.mouse.move(v.x + 360, v.y + 200, { steps: 5 }); await pc.mouse.up()
  const after = await at()
  console.log('結構與透視', lines.length, '條直立的線，和畫面最多差', off.toFixed(1), 'px', off < 4 && lines.length === 3 ? '通過' : '不通過', '拖動', before, '→', after, after[0] > before[0] && after[1] < before[1] && after[2] === before[2] ? '通過' : '不通過')
  await pick(pc, '光影')
}

// 拖動中：量幀率與每格的 GPU 時間，並留下拖動中與停手後的同一個畫面對照
const b = await pc.locator('#view').boundingBox()
await pc.mouse.move(b.x + 300, b.y + 400)
await pc.mouse.down()
await pc.evaluate(() => { window.__f = []; let last = performance.now(); const f = (t) => { if (!window.__f) return; window.__f.push(t - last); last = t; requestAnimationFrame(f) }; requestAnimationFrame(f); window.__gpu = []; new MutationObserver(() => window.__gpu.push(Number(document.querySelector('#view').dataset.fast))).observe(document.querySelector('#view'), { attributeFilter: ['data-fast'] }) })
for (let i = 0; i < 120; i++) { await pc.mouse.move(b.x + 300 + i * 2, b.y + 400 + i); await pc.waitForTimeout(12) }
const live = await pc.evaluate(() => {
  const f = window.__f.slice(2).sort((a, b) => a - b), g = window.__gpu.sort((a, b) => a - b), at = (l, k) => Math.round(l[Math.floor(l.length * k)] * 10) / 10
  window.__f = null
  const v = document.querySelector('#view')
  return { 平均幀率: Math.round(1000 / (f.reduce((a, b) => a + b) / f.length)), 最慢百分之五: at(f, 0.95) + ' ms', 每格GPU中位數: at(g, 0.5) + ' ms', 每格GPU最慢: at(g, 0.99) + ' ms', 畫布: `${v.width}x${v.height}` }
})
console.log('拖動中', live)
await pc.locator('#view').screenshot({ path: `${OUT}/拖動中.png` })
from = Date.now()
await clean(pc)
console.log('停手後完全算好需要', Date.now() - from, 'ms')
await pc.locator('#view').screenshot({ path: `${OUT}/停手後.png` })
await pc.mouse.up()

for (const [name, width, height] of [['phone', 390, 760], ['tablet', 820, 1100]]) {
  const m = await open({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true, isMobile: true })
  await clean(m)
  await m.waitForSelector('#curtain:not(.on)', { state: 'attached' })
  await m.waitForTimeout(500)
  await m.screenshot({ path: `${OUT}/${name}.png` })
  if (name === 'phone') {
    await pick(m, '結構與透視')
    await pick(m, '透視線')
    await m.screenshot({ path: `${OUT}/phone-透視.png` })
    await pick(m, '光影')
    const lamp = () => m.evaluate(() => document.querySelector('#lamp').style.left), before = await lamp()
    const cdp = await m.context().newCDPSession(m), touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: 300 }] })
    await touch('touchStart', 100)
    for (let x = 110; x <= 260; x += 10) await touch('touchMove', x)
    await touch('touchEnd')
    const after = await lamp()
    console.log('手指拖動', before, '→', after, before !== after ? '通過' : '不通過')
  }
  await m.close()
}

// 英文和日文：每個檔案都下載得到、不需要捲動或超出面板、英文版沒有漏翻的中文；切換語言時設定要留著
for (const [lang, other] of [['en', '日本語'], ['ja', 'English']]) {
  const lost = [], left = new Set()
  let tight = true
  for (const [name, options] of [['pc', { viewport: { width: 1280, height: 800 } }], ['phone', { viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true }]]) {
    const p = await open(options)
    p.on('response', (r) => r.status() >= 400 && lost.push(r.url()))
    for (const mode of ['tones=show', 'tones=quiz&color=plaster', 'mode=form&line=view&step=3']) {
      await p.goto(`${url}${lang}/?${mode.length}#${mode}`)
      await clean(p)
      await p.waitForTimeout(1500)
      await p.screenshot({ path: `${OUT}/${lang}-${name}-${mode.split('=')[1].split('&')[0]}.png` })
      tight &&= await p.evaluate(() => { const a = document.querySelector('#panel'); return a.scrollWidth <= a.clientWidth && a.scrollHeight <= a.clientHeight })
      if (lang === 'en') for (const t of await p.evaluate(() => { const c = document.body.cloneNode(true); for (const e of c.querySelectorAll('.langs, script')) e.remove(); return c.textContent.match(/[一-鿿]+/g) ?? [] })) left.add(t)
    }
    if (name === 'pc') {
      await p.locator('.langs a').getByText(other, { exact: true }).click()
      await p.waitForFunction((was) => document.documentElement.lang !== was && document.querySelector('[name=mode]:checked')?.value === 'form', lang, { timeout: 5000 }).catch(() => lost.push('切換語言沒有帶著設定'))
    }
    await p.goto(`${url}${lang}/guide/`)
    await p.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = 'eager'; return i.decode() })))
    await p.screenshot({ path: `${OUT}/${lang}-${name}-guide.png` })
    await p.close()
  }
  console.log(lang, '找不到的檔案', lost, '漏翻', [...left], '面板', tight ? '沒有超出' : '超出', !lost.length && !left.size && tight ? '通過' : '不通過')
}

// 沒有 WebGPU 的瀏覽器應該看到說明
const old = await browser.newPage()
await old.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined }))
await old.goto(url)
await old.waitForSelector('#message:not([hidden])')
console.log('不支援時：', await old.textContent('#message'))

console.log(errors.length ? ['主控台錯誤：', ...errors].join('\n') : '主控台沒有錯誤')
await browser.close()
server.close()
