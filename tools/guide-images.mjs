// 產生教學頁的圖（public/guide/*.webp）與分享縮圖（public/og.jpg）。圖都由觀察台自己算出來
// 用法：先 pnpm build，再 node tools/guide-images.mjs（需要 Chrome 和 ffmpeg）
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'

const FF = process.env.FFMPEG ?? '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg', OUT = 'public/guide', TMP = 'node_modules/.guide'
mkdirSync(OUT, { recursive: true }); mkdirSync(TMP, { recursive: true })
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', webp: 'image/webp' }
const server = createServer((q, a) => { const f = q.url === '/' ? '/index.html' : q.url; a.setHeader('content-type', TYPES[f.split('.').pop()] ?? 'application/octet-stream'); a.end(readFileSync('dist' + f)) })
await new Promise((done) => server.listen(0, done))
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 })
await page.goto(`http://localhost:${server.address().port}/`)
// 只留畫面：面板移到畫面外但仍可操作
await page.addStyleTag({ content: 'body { grid-template: 100% / 100% !important } #panel { position: fixed !important; left: 100vw; top: 0 } main > :not(canvas) { display: none !important }' })

const choose = (name, value) => page.evaluate(([n, v]) => { const i = [...document.querySelectorAll(`input[name=${n}]`)].find((x) => x.value === v || x.parentElement.textContent === v); i.checked = true; i.dispatchEvent(new Event('input', { bubbles: true })) }, [name, value])
const slide = (id, v) => page.evaluate(([id, v]) => { const i = document.getElementById(id); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })) }, [id, v])
const light = (x, y) => page.evaluate(([x, y]) => { const d = document.querySelector('#dome'), b = d.getBoundingClientRect(), o = { clientX: b.left + b.width * (x + 1) / 2, clientY: b.top + b.height * (y + 1) / 2, isPrimary: true, pointerId: 1, bubbles: true }; d.setPointerCapture = () => {}; d.dispatchEvent(new PointerEvent('pointerdown', o)) }, [x, y])

async function shot(file, { object, color = 'plaster', table = '2', at = [-0.42, 0.26], size = 0.45, beam = 58, spin = 0, view = [800, 600] }, encode = ['-c:v', 'libwebp', '-quality', '82', '-vf', 'scale=1200:-2']) {
  await page.setViewportSize({ width: view[0], height: view[1] })
  await choose('object', object); await choose('color', color); await choose('table', table)
  await slide('size', size); await slide('beam', beam); await slide('spin', spin); await light(...at)
  await page.waitForTimeout(200)
  await page.waitForFunction(() => Number(document.querySelector('#view').dataset.samples) >= 510, null, { timeout: 60000 })
  await page.waitForTimeout(100)
  await page.screenshot({ path: `${TMP}/raw.png` })
  execFileSync(FF, ['-v', 'error', '-y', '-i', `${TMP}/raw.png`, ...encode, file])
  console.log(file)
}
const webp = (filter, quality = 84) => ['-c:v', 'libwebp', '-quality', String(quality), '-vf', filter]
const g = (name, o, filter = 'scale=1200:-2') => shot(`${OUT}/${name}.webp`, o, webp(filter))
const WIDE = [1280, 600]

// 開頭：裁掉右邊，讓球偏右，左邊留給標題
await g('hero', { object: '球', table: '1', at: [-0.5, 0.18], view: WIDE }, 'crop=iw*0.8:ih:0:0,scale=1800:-2')
await g('cube', { object: '立方體', table: '1', at: [-0.66, 0.24], view: [700, 700] }, 'crop=iw*0.8:ih*0.8:iw*0.1:ih*0.14,scale=1000:-2')
await g('table-black', { object: '球', table: '3', at: [-0.8, 0], view: WIDE }, 'scale=1800:-2')
await g('table-white', { object: '球', table: '1', at: [-0.8, 0], view: WIDE }, 'scale=1800:-2')
for (let i = 0; i <= 6; i++) await g('lamp-' + i, { object: '蛋', table: '1', size: i / 6 })
for (const [name, at] of [['45', [-0.38, 0.32]], ['side', [-0.8, 0]], ['top', [0, 0]], ['back', [0.3, -0.62]], ['front', [0, 0.62]]]) await g('light-' + name, { object: '石膏組', at })
await g('still-life', { object: '靜物組', color: 'real', table: '0', view: WIDE }, 'scale=1800:-2')
await shot('public/og.jpg', { object: '靜物組', color: 'real', table: '0', view: [1200, 630] }, ['-vf', 'scale=1200:630', '-q:v', '3'])
rmSync(TMP, { recursive: true })
await browser.close(); server.close()
