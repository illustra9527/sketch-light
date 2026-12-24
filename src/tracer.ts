import traceCode from './trace.wgsl?raw'
import shapesCode from './shapes.wgsl?raw'
import { pack, shader, type Put } from './scenes'

export interface Scene {
  light: [number, number, number]
  lightSize: number
  beam: number          // 照射範圍的半角（度）
  near: number          // 亮度校正的基準距離
  plaster: boolean
  table: number
  levels: number        // 明度分階：0 不分、3 或 5 階
  puts: Put[]
  spin: number
}

const ENOUGH = 512         // 精確結果累積到這個次數就停止計算，靜置時不耗電
const READY = 60           // 換場景時，累積到這個次數（精確結果完全淡入）才揭開畫面
const BUDGET = 12          // 每一輪精確計算希望 GPU 花的毫秒數
const MAX_PIXELS = 2e6
const UNIFORM = 64 + 6 * 48
const GRID = [128, 84, 128]

type Pass = 'bake' | 'prime' | 'quick' | 'bounce' | 'refine'
const PASSES: Pass[] = ['bake', 'prime', 'quick', 'bounce', 'refine']

/** 畫面計算。場景變動時先用快速近似顯示，停手後在背後算精確結果，乾淨了再淡入（見 trace.wgsl） */
export async function createTracer(canvas: HTMLCanvasElement, scene: Scene, on: { loading(yes: boolean): void; fail(e: unknown): void }) {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) return null
  const device = await adapter.requestDevice()
  device.lost.then(on.fail)
  const ctx = canvas.getContext('webgpu')!
  const format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format })

  const uniform = device.createBuffer({ size: UNIFORM, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const grid = device.createTexture({ size: GRID, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }).createView()
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  const storage = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE })

  let loaded: Put[] | undefined, loading: Put[] | undefined
  let pipes: Record<Pass, GPUComputePipeline> & { show: GPURenderPipeline }
  let buffers: Record<'sum' | 'seen' | 'soft', GPUBuffer> | undefined
  let groups: Record<Pass | 'show', GPUBindGroup> | undefined
  let baked = '', primed = '', lit = ''       // 目前算好的是哪一種狀態，不同才重算
  let shown = 0                               // 畫面上目前是分幾階
  let done = 0, perRound = 1, shrink = 1, slow = 0, busy = false, raf = 0

  /** 只編譯這組物件用到的形狀 */
  async function load(puts: Put[]) {
    loading = puts
    on.loading(true)
    const module = device.createShaderModule({ code: shapesCode + shader(puts) + traceCode })
    const [show, ...rest] = await Promise.all([
      device.createRenderPipelineAsync({ layout: 'auto', vertex: { module, entryPoint: 'corner' }, fragment: { module, entryPoint: 'show', targets: [{ format }] } }),
      ...PASSES.map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })),
    ])
    if (loading !== puts) return          // 編譯期間又換了別的場景
    pipes = { show, ...Object.fromEntries(PASSES.map((p, i) => [p, rest[i]])) } as typeof pipes
    loaded = puts
    groups = undefined
    baked = primed = lit = ''
    shrink = 1
    wake()
  }

  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return false
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (w * h))) * shrink
    const width = Math.round(w * ratio), height = Math.round(h * ratio)
    if (!buffers || canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      for (const b of Object.values(buffers ?? {})) b.destroy()
      buffers = { sum: storage(width * height * 16), seen: storage(width * height * 16), soft: storage(Math.ceil(width / 4) * Math.ceil(height / 4) * 16) }
      groups = undefined
      primed = lit = ''
    }
    if (!groups) {
      const all = { s: { buffer: uniform }, sum: { buffer: buffers.sum }, grid, sampler, bakeTo: grid, seen: { buffer: buffers.seen }, soft: { buffer: buffers.soft } }
      const names = Object.keys(all) as (keyof typeof all)[]      // 順序就是 trace.wgsl 的 binding 編號
      const group = (pass: Pass | 'show', ...use: (keyof typeof all)[]) => device.createBindGroup({
        layout: pipes[pass].getBindGroupLayout(0), entries: use.map((n) => ({ binding: names.indexOf(n), resource: all[n] })),
      })
      groups = {
        bake: group('bake', 's', 'bakeTo'), prime: group('prime', 's', 'seen'), quick: group('quick', 's', 'seen'),
        bounce: group('bounce', 's', 'grid', 'sampler', 'seen', 'soft'), refine: group('refine', 's', 'sum', 'grid', 'sampler'),
        show: group('show', 's', 'sum', 'seen', 'soft'),
      }
    }
    return true
  }

  function frame() {
    raf = 0
    if (busy) return
    if (scene.puts !== loaded) {
      if (scene.puts !== loading) load(scene.puts).catch(on.fail)
      return
    }
    if (!fit()) return
    const { width, height } = canvas

    const wantBake = JSON.stringify([scene.puts, scene.spin, scene.plaster]), wantPrime = wantBake + scene.table
    const wantLight = JSON.stringify([scene.light, scene.lightSize, scene.beam])
    const run: Pass[] = []
    if (wantBake !== baked) run.push('bake')
    if (wantPrime !== primed) run.push('prime')
    if (run.length || wantLight !== lit) { run.push('quick', 'bounce'); done = 0 }
    baked = wantBake
    primed = wantPrime
    lit = wantLight
    const fast = run.length > 0
    canvas.dataset.samples = String(done)       // 給 tools/shot.mjs 判斷畫面算好了沒
    const enough = done >= ENOUGH
    if (!fast && enough && scene.levels === shown) return
    shown = scene.levels
    if (!fast && !enough) run.push('refine')
    const count = fast || enough ? 0 : Math.max(1, Math.round(perRound))

    const data = new ArrayBuffer(UNIFORM), floats = new Float32Array(data), uints = new Uint32Array(data)
    const cos = (deg: number) => Math.cos(deg * Math.PI / 180)
    floats.set([...scene.light, scene.lightSize])
    uints.set([width, height, done, count], 4)
    floats.set([cos(scene.beam), cos(scene.beam * 0.55), scene.near], 8)
    uints.set([Number(scene.plaster), scene.table, scene.puts.length, scene.levels], 11)
    pack(scene.puts, scene.spin, floats, uints, 16)
    device.queue.writeBuffer(uniform, 0, data)

    const encoder = device.createCommandEncoder()
    const compute = encoder.beginComputePass()
    for (const pass of run) {
      compute.setPipeline(pipes[pass])
      compute.setBindGroup(0, groups![pass])
      if (pass === 'bake') compute.dispatchWorkgroups(GRID[0] / 4, GRID[1] / 4, GRID[2] / 4)
      else {
        const cell = pass === 'bounce' ? 32 : 8
        compute.dispatchWorkgroups(Math.ceil(width / cell), Math.ceil(height / cell))
      }
    }
    compute.end()
    const render = encoder.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] })
    render.setPipeline(pipes.show)
    render.setBindGroup(0, groups!.show)
    render.draw(3)
    render.end()

    const from = performance.now()
    busy = true
    device.queue.submit([encoder.finish()])
    done += count
    canvas.dataset.samples = String(done)
    device.queue.onSubmittedWorkDone().then(() => {
      busy = false
      const ms = performance.now() - from
      if (fast) {
        canvas.dataset.fast = ms.toFixed(1)
        // 連續太慢代表顯示卡吃不消，改用較低的解析度；換場景時會再從原本的解析度開始
        slow = ms > 28 ? slow + 1 : 0
        if (slow > 5 && shrink > 0.5) { shrink *= 0.8; slow = 0 }
      } else if (count) perRound = Math.min(64, Math.max(1, perRound * Math.min(2, Math.max(0.5, BUDGET / ms))))
      if (loading === loaded && done >= READY) { loading = undefined; on.loading(false) }
      wake()
    }, () => {})
  }

  const wake = () => { raf ||= requestAnimationFrame(frame) }
  new ResizeObserver(wake).observe(canvas)
  wake()
  return { wake() { canvas.dataset.samples = '0'; wake() } }
}
