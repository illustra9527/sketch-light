// 三種語言：index.html 和 guide/index.html 寫中文，建置時照 lang/ 的對照表各產生一份英文和日文
import { defineConfig, type Plugin } from 'vite'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const SITE = 'https://illustra9527.github.io/sketch-light/'
const LANGS = [
  { dir: '', code: 'zh-Hant-TW', locale: 'zh_TW', name: '中文' },
  { dir: 'en/', code: 'en', locale: 'en_US', name: 'English' },
  { dir: 'ja/', code: 'ja', locale: 'ja_JP', name: '日本語' },
]
const PAGES = ['', 'guide/']

/** 換掉標籤之間和引號裡的中文。樣式、程式和註解不動；對照表少了哪一句就停下來 */
function translate(html: string, code: string, page: string) {
  const read = (name: string): Record<string, string> => JSON.parse(readFileSync(join(import.meta.dirname, `lang/${name}.json`), 'utf8'))
  const words = page ? { ...read(code), ...read(`${code}.guide`) } : read(code), missing: string[] = []
  const done = html.replace(/<style[\s\S]*?<\/style>|<script(?![^>]*json)[\s\S]*?<\/script>|<!--[\s\S]*?-->|(?<=[>"])[^<>"]*[一-鿿][^<>"]*(?=[<"])/g, (part) => {
    if (part[0] === '<') return part
    const text = part.trim()
    if (!words[text]) missing.push(text)
    return part.replace(text, () => words[text])
  })
  if (missing.length) throw new Error(`lang/${code}${page && '.guide'}.json 少了：\n${missing.join('\n')}`)
  return done
}

function localize(html: string, { dir, code, locale }: typeof LANGS[number], page: string) {
  const up = '../'.repeat((dir + page).split('/').length - 1)
  if (dir) html = translate(html, code, page).replaceAll('zh-Hant-TW', code).replace('zh_TW', locale).replace(new RegExp(`${SITE}(guide/)?"`, 'g'), `${SITE}${dir}$1"`)
    .replaceAll('/figure-light/', `/figure-light/${dir}`)      // 人體觀察台也有同樣三種語言
    .replaceAll('"./assets/', '"../assets/').replace(/(src=")([\w-]+\.webp")/g, `$1${up}${page}$2`)
  const same = LANGS.map((l) => `<link rel="alternate" hreflang="${l.dir ? l.code : 'zh-Hant'}" href="${SITE}${l.dir}${page}">`)
  return html.replace('</title>', `</title>\n  ${[...same, `<link rel="alternate" hreflang="x-default" href="${SITE}en/${page}">`].join('\n  ')}`)
    .replace('<!--語言-->', `<nav class="langs">${LANGS.map((l) => `<a href="${up + l.dir + page || './'}" lang="${l.code}" hreflang="${l.code}"${l.dir === dir ? ' aria-current="page"' : ''}>${l.name}</a>`).join('')}</nav>`)
}

const languages: Plugin = {
  name: 'languages',
  enforce: 'post',
  configureServer(server) {
    server.middlewares.use((req, _, next) => { req.url = req.url!.replace(/^\/(en|ja)\//, '/'); next() })
  },
  transformIndexHtml(html, { server, path, originalUrl }) {
    if (server) return localize(html, LANGS.find((l) => l.dir && originalUrl?.startsWith('/' + l.dir)) ?? LANGS[0], path.startsWith('/guide/') ? 'guide/' : '')
  },
  writeBundle({ dir }) {
    for (const page of PAGES) {
      const html = readFileSync(join(dir!, page, 'index.html'), 'utf8')
      for (const lang of LANGS) {
        const file = join(dir!, lang.dir, page, 'index.html')
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, localize(html, lang, page))
      }
    }
  },
}

export default defineConfig({ base: './', plugins: [languages], build: { rollupOptions: { input: PAGES.map((page) => join(import.meta.dirname, page, 'index.html')) } } })
