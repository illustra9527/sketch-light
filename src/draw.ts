// 計時作畫：固定打光、收起面板，只留畫面和倒數
import { t } from './words'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const ask = $<HTMLDialogElement>('timer'), clock = $('clock'), time = clock.querySelector('b')!, hold = $('hold')

let left = 0        // 開始或繼續的那一刻還剩幾毫秒
let since = 0       // 從什麼時候開始倒數，0 是暫停中
let tick = 0
let sound: AudioContext | undefined, awake: WakeLockSentinel | undefined

/** 用時鐘算，不累加，切到別的 App 再回來也準 */
const rest = () => Math.max(0, left - (since && Date.now() - since))
const drawing = () => document.body.classList.contains('drawing')

/** 畫圖時不會碰螢幕，要請系統別關掉。切到別的 App 會失效，回來要重新要求；不支援的瀏覽器就算了 */
async function stayAwake() {
  awake = await navigator.wakeLock?.request('screen').catch(() => undefined)
  if (!drawing()) awake?.release()      // 還沒要到就按了結束
}

function show() {
  const s = Math.ceil(rest() / 1000), two = (n: number) => String(n).padStart(2, '0'), hours = Math.floor(s / 3600)
  time.textContent = s ? `${hours ? hours + ':' : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : t('時間到')
  if (s) return
  clearInterval(tick)
  hold.hidden = true
  clock.classList.add('over')
  ring()
}
function run(yes: boolean) {
  left = rest()
  since = yes ? Date.now() : 0
  clearInterval(tick)
  if (yes) tick = window.setInterval(show, 250)
  hold.textContent = yes ? t('暫停') : t('繼續')
  show()
}
/** 三聲短音 */
function ring() {
  if (!sound) return
  sound.resume()
  for (const k of [0, 1, 2]) {
    const tone = sound.createOscillator(), volume = sound.createGain(), at = sound.currentTime + k * 0.45
    tone.frequency.value = 880
    volume.gain.setValueAtTime(0, at)
    volume.gain.linearRampToValueAtTime(0.25, at + 0.02)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.4)
    tone.connect(volume).connect(sound.destination)
    tone.start(at)
    tone.stop(at + 0.4)
  }
}

// 自訂時間：拉桿和數字框是同一個值，不在 1～150 之間時瀏覽器會擋下來
const slide = $<HTMLInputElement>('slide'), minutes = $<HTMLInputElement>('minutes'), begin = $<HTMLButtonElement>('begin')
slide.addEventListener('input', () => { begin.value = minutes.value = slide.value })
minutes.addEventListener('input', () => { begin.value = slide.value = minutes.value })

$('draw').addEventListener('click', () => { ask.returnValue = ''; ask.showModal() })
ask.addEventListener('close', () => {
  const chosen = Number(ask.returnValue)
  if (!chosen) return
  sound ??= new AudioContext()        // 要在按下按鈕時建立，瀏覽器才准之後出聲
  if (document.querySelector('[name=tones][value=quiz]:checked')) document.querySelector<HTMLInputElement>('[name=tones][value=off]')!.click()
  document.body.classList.add('drawing')
  clock.classList.remove('over')
  hold.hidden = false
  left = chosen * 60_000
  since = 0
  run(true)
  stayAwake()
})
hold.addEventListener('click', () => run(!since))
$('stop').addEventListener('click', () => {
  clearInterval(tick)
  document.body.classList.remove('drawing')
  awake?.release()
})
document.addEventListener('visibilitychange', () => { if (!document.hidden && drawing()) { show(); stayAwake() } })
