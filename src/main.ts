import './style.css'
import { createTracer, type Scene } from './tracer'
import { GROUPS } from './scenes'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('view'), dome = $('dome'), lamp = $('lamp')

// 燈的位置用「從正上方往下看」的圓表示：圓心是正上方，越靠邊緣越低，下方是你這一側
const LOWEST = 8, EDGE = 1 - LOWEST / 90
const BACK = -4            // 燈不能退到背景布裡
const at = { x: -0.42, y: 0.26 }
const scene: Scene = { light: [0, 0, 0], lightSize: 0, beam: 0, near: 0, plaster: false, table: 0, levels: 0, puts: [], spin: 0 }
let wake = () => {}

const value = (id: string) => $<HTMLInputElement>(id).valueAsNumber
const picked = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value

function update() {
  const r = Math.hypot(at.x, at.y)
  if (r > EDGE) { at.x *= EDGE / r; at.y *= EDGE / r }
  const flat = Math.hypot(at.x, at.y), up = (1 - flat) * Math.PI / 2, side = flat ? Math.cos(up) / flat : 0
  const z = at.y * side, distance = Math.min(value('distance'), z < 0 ? BACK / z : Infinity)
  scene.light = [at.x * side * distance, 1 + Math.sin(up) * distance, z * distance]
  scene.near = distance - 0.7
  scene.lightSize = 0.004 + 1.2 * value('size') ** 2      // 平方讓小燈那一段調得更細
  scene.beam = value('beam')
  scene.spin = value('spin')
  scene.table = Number(picked('table'))
  scene.levels = Number(picked('levels'))
  scene.plaster = picked('color') === 'plaster'
  const [group, name] = picked('object').split('/')
  scene.puts = GROUPS[Number(group)].items[name]
  lamp.style.left = `${50 + at.x * 50}%`
  lamp.style.top = `${50 + at.y * 50}%`
  wake()
}

$('objects').innerHTML = GROUPS.map(({ title, items }, g) => `<fieldset><legend>${title}</legend>${Object.keys(items).map((name, i) =>
  `<label><input type="radio" name="object" value="${g}/${name}" ${g + i ? '' : 'checked'}>${name}</label>`).join('')}</fieldset>`).join('')
$('panel').addEventListener('input', update)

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
  const full = Math.min(canvas.clientWidth, canvas.clientHeight) / 2
  at.x += (e.clientX - last.x) / full
  at.y += (e.clientY - last.y) / full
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
const fail = (e: unknown) => { console.error(e); say('畫面計算中斷了，請重新整理頁面。') }

update()
const tracer = await createTracer(canvas, scene, { loading, fail }).catch((e) => { console.error(e); return null })
if (tracer) wake = tracer.wake
else say('這個瀏覽器無法顯示。請改用新版 Chrome、Edge 或 Safari；iPhone、iPad 需要 iOS 26 以上，Android 需要 Android 12 以上並使用 Chrome。')
