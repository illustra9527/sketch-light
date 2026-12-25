import './style.css'
import './draw'
import { createTracer, type Scene } from './tracer'
import { drawGuides, overlay, type Box } from './guides'
import { aim, boxy, drawForm, STILL } from './form'
import { FORMS, GROUPS, onlyGlass } from './scenes'
import { findSpots, FIVE, pickCell, TABLE, TONES, type Spots, type Tones } from './tones'
import { t } from './words'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('view'), dome = $('dome'), lamp = $('lamp')

// 燈的位置用「從正上方往下看」的圓表示：圓心是正上方，越靠邊緣越低，下方是你這一側
const LOWEST = 8, EDGE = 1 - LOWEST / 90
const BACK = -4            // 燈不能退到背景布裡
const at = { x: -0.42, y: 0.26 }
const scene: Scene = { light: [0, 0, 0], lightSize: 0, beam: 0, near: 0, plaster: false, table: 0, levels: 0, tones: 0, puts: [], spin: 0, rise: 0, camera: STILL, flat: false, crisp: false }
let wake = () => {}

const value = (id: string) => $<HTMLInputElement>(id).valueAsNumber
/** 結構與透視不能調燈，用預設的 */
const lampValue = (id: string) => forming() ? Number($<HTMLInputElement>(id).defaultValue) : value(id)
const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value

function update() {
  const r = Math.hypot(at.x, at.y)
  if (r > EDGE) { at.x *= EDGE / r; at.y *= EDGE / r }
  const flat = Math.hypot(at.x, at.y), up = (1 - flat) * Math.PI / 2, side = flat ? Math.cos(up) / flat : 0
  const z = at.y * side, distance = Math.min(lampValue('distance'), z < 0 ? BACK / z : Infinity)
  scene.light = [at.x * side * distance, 1 + Math.sin(up) * distance, z * distance]
  scene.near = distance - 0.7
  scene.lightSize = 0.004 + 1.2 * lampValue('size') ** 2      // 平方讓小燈那一段調得更細
  scene.beam = lampValue('beam')
  scene.spin = value('spin')
  document.body.classList.toggle('form', forming())
  if (forming()) form()
  else {
    scene.table = Number(picked('table'))
    scene.levels = Number(picked('levels'))
    scene.plaster = picked('color') === 'plaster'
    scene.rise = 0
    scene.camera = STILL
    scene.flat = scene.crisp = false
    const [group, item] = picked('object').split('-').map(Number)
    scene.puts = Object.values(GROUPS[group].items)[item]
  }
  lamp.style.left = `${50 + at.x * 50}%`
  lamp.style.top = `${50 + at.y * 50}%`
  setTones()
  guides()
  wake()
}

// 結構與透視：石膏白、白桌面，鏡頭可以移動。每一步畫什麼
const STEPS = [
  { tones: 0, hint: t('先畫看得到的邊，再用虛線補上被擋住的邊，檢查形狀有沒有歪。') },
  { tones: 3, hint: t('照得到光的地方留白，照不到的面和影子塗成同一個灰。') },
  { tones: 4, hint: t('留白、灰面、暗面和影子，只用三個明度。') },
  { tones: 0, hint: t('在三個明度裡加上漸層、反光，影子越靠近物件越深。') },
]
/** 直式畫面的分頁蓋在畫布上 */
const screen = () => ({ w: canvas.clientWidth, h: canvas.clientHeight, top: Math.max(0, document.querySelector('.tabs')!.getBoundingClientRect().bottom - canvas.getBoundingClientRect().top) * Number(matchMedia('(max-aspect-ratio: 1)').matches) })
const forming = () => picked('mode') === 'form'
function form() {
  const step = Number(picked('step')), view = picked('line') === 'view', high = value('high'), near = value('near')
  scene.table = 1
  scene.levels = 0
  scene.plaster = true
  scene.puts = Object.values(FORMS)[Number(picked('form'))]
  Object.assign(scene, aim(scene.puts, high, near, view ? 1.35 : 1, screen()))
  if (step < 4) scene.lightSize = 0.004        // 分塊時影子的邊緣要清楚
  scene.flat = step < 4
  scene.crisp = boxy(scene.puts)
  document.body.dataset.step = String(step)
  $('hint').textContent = !view ? STEPS[step - 1].hint : scene.crisp ? t('平行的邊會往同一個消失點集中，消失點都在視平線上。越靠近，集中得越快。') : t('同樣大小的圓，離視平線越近看起來越扁，到了視平線就變成一條線。')
  $('high-name').textContent = high > 0.12 ? t('俯視') : high < -0.12 ? t('仰視') : t('平視')
  $('near-name').textContent = near < 5.5 ? t('很近') : near < 9 ? t('適中') : t('遠')
}

// 五大調。標示：每一調放一個名字；猜題：圈一個地方讓人選，答完才上色。分區由 tracer 算好交給 sorted()
const tags = $('tags'), ring = $('ring'), quiz = $('quiz'), ask = quiz.querySelector('p')!, score = quiz.querySelector('small')!, next = $('next')
tags.innerHTML = TONES.map(({ name, hue }) => `<div style="--hue:${hue}"><span>${name}</span></div>`).join('')
quiz.querySelector('div')!.innerHTML = FIVE.map(({ name, hue }) => `<button style="--hue:${hue}">${name}</button>`).join('')
const choices = [...quiz.querySelectorAll<HTMLButtonElement>('div button')]
let map: Tones | undefined, spots: Spots | undefined, mode = 'off'
let cell = -1, right = 0, total = 0, timer = 0

/** 畫面有任何改變都重新出題，圈起來的地方才會和答案相符 */
function setTones() {
  const now = forming() ? 'off' : picked('tones')
  if (now !== mode) { right = total = 0; mode = now }
  tags.hidden = mode !== 'show'
  quiz.hidden = mode !== 'quiz'
  ring.hidden = true
  scene.tones = forming() ? STEPS[Number(picked('step')) - 1].tones : { off: picked('guide') === 'box' ? 1 : 0, show: 2, quiz: 1 }[mode]!      // 比例線的外框也要用分區的結果
  cell = -1
  if (mode === 'show' && map) label(map)
  if (mode === 'quiz') { ask.textContent = noTones() ? t('透明的杯子沒有五大調。換別的物件，或改成石膏白就可以猜題。') : t('出題中'); reveal(false); wait() }
}
const noTones = () => !scene.plaster && onlyGlass(scene.puts)
/** 停手一下才出題 */
const wait = () => { clearTimeout(timer); timer = window.setTimeout(pose, 300) }
function reveal(yes: boolean) {
  next.hidden = !yes
  score.hidden = yes
  score.textContent = total ? t('答對 {0}／{1}', right, total) : ''
  for (const b of choices) { b.disabled = yes || cell < 0; if (!yes) b.className = '' }
}
const scale = () => 4 * canvas.clientWidth / canvas.width       // 一格在畫面上有多大
const spot = (i: number) => [(i % map!.width + 0.5) * scale(), (Math.floor(i / map!.width) + 0.5) * scale()]
const put = (el: HTMLElement, [x, y]: number[]) => { el.style.transform = `translate(${x}px, ${y}px)` }

function pose() {
  if (mode !== 'quiz' || !map || cell >= 0 || noTones()) return
  cell = pickCell(map, 50 / scale(), quiz.offsetTop / scale() - 5)
  if (cell < 0) return
  put(ring, spot(cell))
  ring.hidden = false
  ask.textContent = t('圈起來的是哪一個？')
  reveal(false)
}
choices.forEach((b, i) => b.addEventListener('click', () => {
  const k = map!.zone[cell] - 1, yes = i === k
  total++
  if (yes) right++
  ask.textContent = t(yes ? '對，是{0}：{1}' : '不對，是{0}：{1}', FIVE[k].name, FIVE[k].why)
  if (!yes) b.className = 'no'
  choices[k].className = 'yes'
  reveal(true)
  scene.tones = 2
  wake()
  next.focus({ preventScroll: true })
}))
next.addEventListener('click', () => {
  // 換個打光。只從前面和兩側打，五個調子才容易都看得到
  const a = (Math.random() * 220 - 20) * Math.PI / 180, r = 0.4 + Math.random() * 0.35
  at.x = Math.cos(a) * r
  at.y = Math.sin(a) * r
  update()
})
function sorted(t: Tones) {
  map = t
  guides()
  if (mode === 'quiz' && cell < 0) wait()
  if (mode === 'show') label(t)
}
/** 整組物件的外框，不含桌面和背景布 */
function extent({ thing, width }: Tones): Box | undefined {
  let l = Infinity, t = Infinity, r = 0, b = 0
  for (let i = 0; i < thing.length; i++) {
    if (thing[i] >= TABLE) continue
    const x = i % width, y = Math.floor(i / width)
    if (x < l) l = x
    if (x >= r) r = x + 1
    if (y < t) t = y
    b = y + 1
  }
  return r ? [l, t, r, b].map((v) => v * scale()) as Box : undefined
}
function guides() {
  const w = canvas.clientWidth, h = canvas.clientHeight
  if (!forming()) return drawGuides(picked('guide'), w, h, map && extent(map))
  const line = picked('line') as 'outline' | 'frame' | 'view'
  // 最後一步是完整的明暗，邊緣靠明暗分出來，不描邊
  overlay(picked('step') === '4' && line === 'outline' ? '' : drawForm(scene.puts, scene.spin, scene.rise, scene.camera, line, screen(), { horizon: t('視平線'), vanish: t('消失點'), outside: t('在畫面外') }))
}
new ResizeObserver(() => forming() ? update() : guides()).observe(canvas)

/** 名字放在物件的外側，左半邊的往左、右半邊的往右 */
function label(t: Tones) {
  spots = findSpots(t, spots)
  const taken: number[][] = [], on = spots.cells.filter((i) => i >= 0 && t.thing[i] === spots!.main), middle = on.reduce((sum, i) => sum + spot(i)[0], 0) / on.length
  const dots = spots.cells.map((i) => i < 0 ? undefined : spot(i))
  dots.forEach((dot, k) => {
    const el = tags.children[k] as HTMLElement
    el.hidden = !dot
    if (!dot) return
    const [x, y] = dot, wide = (el.firstChild as HTMLElement).offsetWidth + 14, side = x <= middle
    // 依序試幾個位置，選第一個不會蓋到別的名字、別的點，也不超出畫面的
    const box = ([left, down]: [boolean, number]) => [left ? x - wide : x + 6, y - 12 + down, left ? x - 6 : x + wide, y + 12 + down]
    const free = (b: number[]) => b[0] > 0 && b[2] < canvas.clientWidth && !taken.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])
      && !dots.some((d) => d && d !== dot && d[0] > b[0] - 6 && d[0] < b[2] + 6 && d[1] > b[1] - 6 && d[1] < b[3] + 6)
    const tries: [boolean, number][] = [0, 24, -24, 48, -48].flatMap((down) => [[side, down], [!side, down]])
    const pick = tries.find((t) => free(box(t))) ?? tries[0]
    taken.push(box(pick))
    el.classList.toggle('left', pick[0])
    el.style.setProperty('--y', `${pick[1] - 11}px`)
    put(el, dot)
  })
}

$('objects').innerHTML = GROUPS.map(({ title, items }, g) => `<fieldset><legend>${t(title)}</legend>${Object.keys(items).map((name, i) =>
  `<label><input type="radio" name="object" value="${g}-${i}" ${g + i ? '' : 'checked'}>${t(name)}</label>`).join('')}</fieldset>`).join('')
$('forms').innerHTML = Object.keys(FORMS).map((name, i) => `<label><input type="radio" name="form" value="${i}" ${i ? '' : 'checked'}>${t(name)}</label>`).join('')
$('panel').addEventListener('input', (e) => {
  // 剪影沒有明暗，不能同時標五大調；以剛選的為準
  if (picked('levels') === '1' && picked('tones') !== 'off')
    document.querySelector<HTMLInputElement>((e.target as HTMLInputElement).name === 'tones' ? '[name=levels][value="0"]' : '[name=tones][value=off]')!.checked = true
  update()
})

function drag(el: HTMLElement, move: (e: PointerEvent) => void, down = move) {
  el.addEventListener('pointerdown', (e) => { if (e.isPrimary) { el.setPointerCapture(e.pointerId); down(e); update() } })
  el.addEventListener('pointermove', (e) => { if (e.isPrimary && el.hasPointerCapture(e.pointerId)) { move(e); update() } })
}
drag(dome, (e) => {
  const b = dome.getBoundingClientRect()
  at.x = (e.clientX - b.left) / b.width * 2 - 1
  at.y = (e.clientY - b.top) / b.height * 2 - 1
})
// 在畫面上拖動：像推著一顆罩在物件外面的透明半球，往上推就越過頭頂到後面
let last = { x: 0, y: 0 }
const keep = (e: PointerEvent) => { last = { x: e.clientX, y: e.clientY } }
drag(canvas, (e) => {
  const full = Math.min(canvas.clientWidth, canvas.clientHeight) / 2, x = (e.clientX - last.x) / full, y = (e.clientY - last.y) / full
  if (forming()) {        // 結構與透視：左右轉動物件，上下改變視線高低
    const spin = $<HTMLInputElement>('spin'), high = $<HTMLInputElement>('high')
    spin.valueAsNumber = (spin.valueAsNumber + x * 90 + 540) % 360 - 180
    high.valueAsNumber += y
  } else { at.x += x; at.y += y }
  keep(e)
}, keep)

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
dome.addEventListener('keydown', (e) => {
  const a = ARROWS[e.key]
  if (!a) return
  e.preventDefault()
  at.x += a[0] * 0.04
  at.y += a[1] * 0.04
  update()
})

// 換場景：蓋上小人走路，新場景算乾淨了才揭開。至少走完一個循環，才不會閃一下就消失
const curtain = $('curtain')
let since = 0, lifting = 0
// 彩蛋：每隔 3～6 次載入，小人會轉過來比 ya 一次
const roll = () => 3 + Math.floor(Math.random() * 4)
let until = roll()
function loading(yes: boolean) {
  clearTimeout(lifting)
  if (yes) {
    map = spots = undefined
    if (!curtain.classList.contains('on')) {
      since = performance.now()
      const ya = --until === 0
      if (ya) until = roll()
      curtain.classList.toggle('ya', ya)
    }
    curtain.classList.add('on')
  } else lifting = window.setTimeout(() => curtain.classList.remove('on'), Math.max(0, (curtain.classList.contains('ya') ? 2200 : 900) - (performance.now() - since)))
}
const say = (text: string) => { $('message').firstElementChild!.textContent = text; $('message').hidden = false; loading(false) }
const fail = (e: unknown) => { console.error(e); say(t('畫面計算中斷了，請重新整理頁面。')) }

// 用網址分享打光：燈的位置加上面板每一項的設定，都寫在 # 後面
const inputs = () => [...$('panel').querySelectorAll('input')]
function link() {
  const all = new URLSearchParams({ x: at.x.toFixed(3), y: at.y.toFixed(3) })
  for (const i of inputs()) if (i.type === 'range' || i.checked) all.set(i.name || i.id, i.value)
  return `${location.origin}${location.pathname}#${all}`
}
/** 網址可能被改過或是舊版的，看不懂的項目就維持原樣 */
function restore() {
  const all = new URLSearchParams(location.hash.slice(1))
  for (const k of ['x', 'y'] as const) if (all.get(k) && Number.isFinite(Number(all.get(k)))) at[k] = Number(all.get(k))
  for (const i of inputs()) {
    const v = all.get(i.name || i.id)
    if (i.type === 'range') { if (v) i.value = v } else if (v === i.value) i.checked = true
  }
  update()
}
addEventListener('hashchange', restore)
// 換語言時帶著目前的設定
document.querySelector('.langs')!.addEventListener('click', (e) => { if (e.target instanceof HTMLAnchorElement) e.target.hash = new URL(link()).hash })

const share = $('share')
share.addEventListener('click', async () => {
  const url = link()
  // 手機開系統的分享選單，可以直接傳到 LINE；電腦複製網址
  if (navigator.share && matchMedia('(pointer: coarse)').matches) return navigator.share({ title: document.title, url }).catch(() => {})
  try { await navigator.clipboard.writeText(url) } catch { prompt(t('複製這個網址'), url); return }
  const name = share.firstElementChild!
  name.textContent = t('已複製網址')
  setTimeout(() => { name.textContent = t('分享打光') }, 2000)
})

restore()
const tracer = await createTracer(canvas, scene, { loading, tones: sorted, fail }).catch((e) => { console.error(e); return null })
if (tracer) wake = tracer.wake
else say(t('這個瀏覽器無法顯示。請改用新版 Chrome、Edge 或 Safari；iPhone、iPad 需要 iOS 26 以上，Android 需要 Android 12 以上並使用 Chrome。'))
