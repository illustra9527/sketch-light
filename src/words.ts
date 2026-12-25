// 介面文字。原始碼直接寫中文，其他語言照 lang/ 的對照表換掉。頁面上的文字由 vite.config.ts 在建置時換
const lang = document.documentElement.lang
const words: Record<string, string> = lang === 'en' ? (await import('../lang/en.json')).default : lang === 'ja' ? (await import('../lang/ja.json')).default : {}

/** {0}、{1} 依序換成後面的值 */
export const t = (text: string, ...values: (string | number)[]) => (words[text] ?? text).replace(/\{(\d)\}/g, (_, i) => String(values[i]))
/** 網站最外層的資料夾。英文和日文的頁面在下一層 */
export const root = lang === 'en' || lang === 'ja' ? '../' : './'
