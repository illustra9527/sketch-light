import traceCode from './trace.wgsl?raw'
import shapesCode from './shapes.wgsl?raw'
import { hasGlass, pack, scansIn, shader, type Put } from './scenes'
import { unpackScan } from './scan'
import type { Camera } from './form'
import { root } from './words'
import { sortTones, TONES, type Tones } from './tones'

export interface Scene {
  light: [number, number, number]
  lightSize: number
  beam: number          // 照射範圍的半角（度）
  near: number          // 亮度校正的基準距離
  plaster: boolean
  table: number
  levels: number        // 明度分階：0 不分、3 或 5 階、1 剪影
  tones: number         // 五大調：0 不用、1 只分區、2 分區並上色、3 亮暗兩塊、4 三個明度
  puts: Put[]
  spin: number
  rise: number          // 整組物件離桌面多高
  camera: Camera
  flat: boolean         // 只要分區或線條，不用算精確的明暗
  crisp: boolean        // 每個面各自一調：只有最正對燈的那一面算亮面
}

const ENOUGH = 512         // 精確結果累積到這個次數就停止計算，靜置時不耗電
const READY = 60           // 換場景時，累積到這個次數（精確結果完全淡入）才揭開畫面
const BUDGET = 12          // 每一輪精確計算希望 GPU 花的毫秒數
const MAX_PIXELS = 2e6
const UNIFORM = 96 + 10 * 48
const GRID = [128, 84, 128]
const CORE = 64            // 掃描模型的 3D 格子每邊幾格

type Pass = 'bake' | 'prime' | 'quick' | 'bounce' | 'measure' | 'refine'
const PASSES: Pass[] = ['bake', 'prime', 'quick', 'bounce', 'measure', 'refine']
/** 順序就是 trace.wgsl、scan.wgsl、glass.wgsl 的 binding 編號 */
const NAMES = ['s', 'sum', 'grid', 'sampler', 'bakeTo', 'seen', 'soft', 'mesh', 'skin', 'bump', 'matte', 'core', 'coreTo', 'raw', 'zones', 'bent']
const HUES = `const HUES = array(${TONES.map(({ hue }) => `vec3f(${[1, 3, 5].map((i) => (parseInt(hue.slice(i, i + 2), 16) / 255).toFixed(3))})`)});\n`

/** 畫面計算。場景變動時先用快速近似顯示，停手後在背後算精確結果，乾淨了再淡入（見 trace.wgsl） */
export async function createTracer(canvas: HTMLCanvasElement, scene: Scene, on: { loading(yes: boolean): void; tones(t: Tones): void; fail(e: unknown): void }) {
  const adapter = await navigator.gpu?.requestAdapter()
  if (!adapter) return null
  const device = await adapter.requestDevice()
  device.lost.then(on.fail)
  const ctx = canvas.getContext('webgpu')!
  const format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format })

  const uniform = device.createBuffer({ size: UNIFORM, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
  const grid = device.createTexture({ size: GRID, dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING }).createView()
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' })
  const storage = (size: number, more = 0) => device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | more })

  let loaded: Put[] | undefined, loading: Put[] | undefined
  let pipes: Record<Pass, GPUComputePipeline> & { show: GPURenderPipeline }
  let buffers: Record<'sum' | 'seen' | 'soft' | 'raw' | 'zones' | 'read' | 'bent', GPUBuffer> | undefined
  let groups: Record<Pass | 'show', GPUBindGroup> | undefined
  let baked = '', primed = '', lit = '', measured = ''       // 目前算好的是哪一種狀態，不同才重算
  let shown = '', sorted = 0                  // 畫面上目前怎麼顯示、五大調分過幾次
  let done = 0, perRound = 1, shrink = 1, slow = 0, busy = false, raf = 0

  async function get(url: string) {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`${url} 下載失敗（${r.status}）`)
    return r
  }
  /** 一張貼圖，連同逐級縮小的版本，遠看才不會閃爍 */
  async function picture(url: string) {
    const levels = [await createImageBitmap(await get(url).then((r) => r.blob()), { colorSpaceConversion: 'none' })]
    for (let size = levels[0].width / 2; size >= 1; size /= 2) levels.push(await createImageBitmap(levels.at(-1)!, { resizeWidth: size, resizeHeight: size, resizeQuality: 'medium', colorSpaceConversion: 'none' }))
    return levels
  }
  /** 下載掃描模型；資料和貼圖放上顯示卡是 upload() */
  const fetchScan = async (name: string, color: string) => ({
    model: await get(`${root}scan/${name}.bin`).then((r) => new Response(r.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).then(unpackScan),
    pictures: await Promise.all([color, 'normal', 'rough'].map((what) => picture(`${root}scan/${name}-${what}.webp`))),
  })
  /** 幾個模型接在一起：最前面每個模型一格，寫著它從第幾格開始（一格 16 位元組） */
  function upload(models: Awaited<ReturnType<typeof fetchScan>>[]) {
    const starts: number[] = []
    let end = models.length
    for (const { model } of models) { starts.push(end); end += model.byteLength / 16 }
    const mesh = device.createBuffer({ size: end * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(mesh, 0, new Uint32Array(starts.flatMap((n) => [n, 0, 0, 0])))
    models.forEach(({ model }, i) => device.queue.writeBuffer(mesh, starts[i] * 16, model))
    const textures = (['rgba8unorm-srgb', 'rg8unorm', 'r8unorm'] as const).map((format, what) => {
      const { width, height } = models[0].pictures[what][0], mipLevelCount = models[0].pictures[what].length
      const texture = device.createTexture({ size: [width, height, models.length], format, mipLevelCount, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT })
      models.forEach(({ pictures }, z) => pictures[what].forEach((source, mipLevel) => {
        device.queue.copyExternalImageToTexture({ source }, { texture, mipLevel, origin: [0, 0, z] }, [source.width, source.height])
        source.close()
      }))
      return texture
    })
    const core = device.createTexture({ size: [CORE, CORE, CORE * models.length], dimension: '3d', format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING })
    const [skin, bump, matte] = textures.map((t) => t.createView({ dimension: '2d-array' }))
    return { views: { mesh: { buffer: mesh }, skin, bump, matte, core: core.createView() }, free() { for (const it of [mesh, core, ...textures]) it.destroy() } }
  }
  let scan: ReturnType<typeof upload> | undefined

  /** 只編譯這組物件用到的形狀 */
  async function load(puts: Put[]) {
    loading = puts
    on.loading(true)
    const module = device.createShaderModule({ code: HUES + shapesCode + shader(puts) + traceCode })
    const names = scansIn(puts)
    const [models, voxels, show, ...rest] = await Promise.all([
      Promise.all(names.map((name) => fetchScan(name, names.length > 2 ? 'color-small' : 'color'))),
      names.length ? device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'voxels' } }) : undefined,
      device.createRenderPipelineAsync({ layout: 'auto', vertex: { module, entryPoint: 'corner' }, fragment: { module, entryPoint: 'show', targets: [{ format }] } }),
      ...PASSES.map((entryPoint) => device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint } })),
    ])
    if (loading !== puts) return          // 編譯期間又換了別的場景
    pipes = { show, ...Object.fromEntries(PASSES.map((p, i) => [p, rest[i]])) } as typeof pipes
    loaded = puts
    scan?.free()
    scan = models.length ? upload(models) : undefined
    if (scan) {
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass()
      pass.setPipeline(voxels!)
      pass.setBindGroup(0, device.createBindGroup({ layout: voxels!.getBindGroupLayout(0), entries: [{ binding: 3, resource: sampler }, { binding: 7, resource: scan.views.mesh }, { binding: 8, resource: scan.views.skin }, { binding: 12, resource: scan.views.core }] }))
      pass.dispatchWorkgroups(CORE / 4, CORE / 4, CORE / 4 * models.length)
      pass.end()
      device.queue.submit([encoder.finish()])
    }
    groups = undefined
    baked = primed = lit = measured = ''
    shrink = 1
    wake()
  }

  function fit() {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return false
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (w * h))) * shrink
    const width = Math.round(w * ratio), height = Math.round(h * ratio)
    const bent = hasGlass(loaded!) ? width * height * 16 : 16        // 只有杯子的場景會用到
    if (!buffers || canvas.width !== width || canvas.height !== height || buffers.bent.size !== bent) {
      canvas.width = width
      canvas.height = height
      for (const b of Object.values(buffers ?? {})) b.destroy()
      const cells = Math.ceil(width / 4) * Math.ceil(height / 4)
      buffers = {
        sum: storage(width * height * 16), seen: storage(width * height * 16), soft: storage(cells * 16),
        raw: storage(cells * 4, GPUBufferUsage.COPY_SRC), zones: storage(cells * 4, GPUBufferUsage.COPY_DST),
        bent: storage(bent),
        read: device.createBuffer({ size: cells * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
      }
      groups = undefined
      primed = lit = measured = ''
    }
    if (!groups) {
      const all = { s: { buffer: uniform }, sum: { buffer: buffers.sum }, grid, sampler, bakeTo: grid, seen: { buffer: buffers.seen }, soft: { buffer: buffers.soft }, raw: { buffer: buffers.raw }, zones: { buffer: buffers.zones }, bent: { buffer: buffers.bent }, ...scan?.views }
      const group = (pass: Pass | 'show', ...use: string[]) => device.createBindGroup({
        layout: pipes[pass].getBindGroupLayout(0), entries: use.map((n) => ({ binding: NAMES.indexOf(n), resource: all[n as keyof typeof all]! })),
      })
      const far = scan ? ['mesh', 'core'] : [], face = scan ? [...far, 'skin', 'bump', 'matte'] : [], smooth = scan ? ['sampler'] : [], glass = hasGlass(loaded!) ? ['bent'] : []
      groups = {
        bake: group('bake', 's', 'bakeTo', ...smooth, ...far), prime: group('prime', 's', 'seen', ...smooth, ...face, ...glass), quick: group('quick', 's', 'seen', ...smooth, ...far, ...glass),
        bounce: group('bounce', 's', 'grid', 'sampler', 'seen', 'soft', ...far, ...glass), refine: group('refine', 's', 'sum', 'grid', 'sampler', ...face),
        measure: group('measure', 's', 'seen', 'soft', 'raw', ...glass), show: group('show', 's', 'sum', 'seen', 'soft', 'zones', ...glass),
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

    const wantBake = JSON.stringify([scene.puts, scene.spin, scene.rise, scene.plaster]), wantPrime = wantBake + scene.table + JSON.stringify(scene.camera)
    const wantLight = JSON.stringify([scene.light, scene.lightSize, scene.beam])
    const run: Pass[] = []
    if (wantBake !== baked) run.push('bake')
    if (wantPrime !== primed) run.push('prime')
    if (run.length || wantLight !== lit) { run.push('quick', 'bounce'); done = 0 }
    baked = wantBake
    primed = wantPrime
    lit = wantLight
    const measure = scene.tones > 0 && measured !== wantPrime + wantLight
    if (measure) { run.push('measure'); measured = wantPrime + wantLight }
    const fast = run.length > 0
    const enough = done >= ENOUGH || scene.flat
    canvas.dataset.samples = String(enough ? ENOUGH : done)       // 給 tools/shot.mjs 判斷畫面算好了沒
    const view = [scene.levels, scene.tones, sorted].join()
    if (!fast && enough && view === shown) return
    shown = view
    if (!fast && !enough) run.push('refine')
    const count = fast || enough ? 0 : Math.max(1, Math.round(perRound))

    const data = new ArrayBuffer(UNIFORM), floats = new Float32Array(data), uints = new Uint32Array(data)
    const cos = (deg: number) => Math.cos(deg * Math.PI / 180)
    floats.set([...scene.light, scene.lightSize])
    uints.set([width, height, done, count], 4)
    floats.set([cos(scene.beam), cos(scene.beam * 0.55), scene.near], 8)
    uints.set([Number(scene.plaster), scene.table, scene.puts.length, scene.levels, scene.tones], 11)
    const { eye, look, zoom, level } = scene.camera
    floats.set([...eye, zoom, ...look.map((v, k) => v - eye[k])], 16)
    uints[23] = Number(level)
    pack(scene.puts, scene.spin, scene.rise, floats, uints, 24)
    device.queue.writeBuffer(uniform, 0, data)

    const encoder = device.createCommandEncoder()
    const compute = encoder.beginComputePass()
    for (const pass of run) {
      compute.setPipeline(pipes[pass])
      compute.setBindGroup(0, groups![pass])
      if (pass === 'bake') compute.dispatchWorkgroups(GRID[0] / 4, GRID[1] / 4, GRID[2] / 4)
      else {
        const cell = pass === 'bounce' || pass === 'measure' ? 32 : 8
        compute.dispatchWorkgroups(Math.ceil(width / cell), Math.ceil(height / cell))
      }
    }
    compute.end()
    const { raw, zones, read } = buffers!
    if (measure) encoder.copyBufferToBuffer(raw, read)
    const render = encoder.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store' }] })
    render.setPipeline(pipes.show)
    render.setBindGroup(0, groups!.show)
    render.draw(3)
    render.end()

    const from = performance.now()
    busy = true
    device.queue.submit([encoder.finish()])
    done += count
    if (!enough) canvas.dataset.samples = String(done)
    device.queue.onSubmittedWorkDone().then(async () => {
      const ms = performance.now() - from
      if (measure) {
        await read.mapAsync(GPUMapMode.READ)
        const tones = sortTones(new Uint32Array(read.getMappedRange()).slice(), Math.ceil(width / 4), Math.ceil(height / 4), scene.crisp)
        read.unmap()
        device.queue.writeBuffer(zones, 0, tones.marks as Uint32Array<ArrayBuffer>)
        sorted++
        on.tones(tones)
      }
      busy = false
      if (fast) {
        canvas.dataset.fast = ms.toFixed(1)
        // 連續太慢代表顯示卡吃不消，改用較低的解析度；換場景時會再從原本的解析度開始
        slow = ms > 28 ? slow + 1 : 0
        if (slow > 5 && shrink > 0.5) { shrink *= 0.8; slow = 0 }
      } else if (count) perRound = Math.min(64, Math.max(1, perRound * Math.min(2, Math.max(0.5, BUDGET / ms))))
      if (loading === loaded && (done >= READY || scene.flat)) { loading = undefined; on.loading(false) }
      wake()
    }, () => {})
  }

  const wake = () => { raf ||= requestAnimationFrame(frame) }
  new ResizeObserver(wake).observe(canvas)
  wake()
  return { wake() { canvas.dataset.samples = '0'; wake() } }
}
