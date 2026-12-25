中文 | [English](README.en.md) | [日本語](README.ja.md)

# 素描光影觀察台

給畫素描的人觀察光影用的網頁：拖動光源，看石膏、水果和靜物的明暗、反光與影子怎麼變。也可以移動視線，練習幾何體的結構和透視。

| | 線上使用 | 光影教學 |
|---|---|---|
| 中文 | [打開觀察台](https://illustra9527.github.io/sketch-light/) | [看光影教學](https://illustra9527.github.io/sketch-light/guide/) |
| English | [Open Sketch Light](https://illustra9527.github.io/sketch-light/en/) | [Read the guide](https://illustra9527.github.io/sketch-light/en/guide/) |
| 日本語 | [デッサン台を開く](https://illustra9527.github.io/sketch-light/ja/) | [ガイドを読む](https://illustra9527.github.io/sketch-light/ja/guide/) |

![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![WebGPU](https://img.shields.io/badge/WebGPU-005A9C?logo=webgpu&logoColor=white) ![WGSL](https://img.shields.io/badge/WGSL-005A9C?logo=webgpu&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white) ![pnpm](https://img.shields.io/badge/pnpm-F69220?logo=pnpm&logoColor=white) ![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-222222?logo=githubpages&logoColor=white)

## 指令

```bash
pnpm install
pnpm dev      # 開發
pnpm build    # 型別檢查並輸出到 dist/，可放在任何靜態網站
pnpm shot     # 自動截圖到 tools/shots/，並檢查反光、明度分階、拖動幀率、換場景、觸控與不支援時的提示（需要安裝 Chrome）
```

## 架構

TypeScript + Vite + WebGPU，沒有使用 three.js 或其他繪圖函式庫。

| 檔案 | 內容 |
|---|---|
| `src/shapes.wgsl` | 用公式描述的物件：形狀（距離函式）與材質 |
| `src/glass.wgsl` | 透明的杯子：折射、反射、酒和水的顏色 |
| `src/guides.ts` | 格線和比例輔助線 |
| `src/form.ts` | 結構與透視：鏡頭怎麼擺、結構線、視平線和消失點 |
| `src/draw.ts` | 計時作畫：倒數、提示音、讓螢幕保持開啟 |
| `src/tones.ts` | 五大調的分區、名字放哪裡、猜題選哪一點 |
| `src/scan.wgsl`、`src/scan.ts` | 掃描的物件和布：三角形與貼圖的計算、模型檔的展開 |
| `src/scenes.ts` | 物件清單與擺放；新增物件要在這裡和 `shapes.wgsl` 各加一筆 |
| `src/trace.wgsl` | 光影計算與顯示 |
| `src/tracer.ts` | WebGPU 設定、決定每一格要重算什麼、依顯示卡速度調整計算量 |
| `src/main.ts` | 光源、面板與換場景動畫 |
| `index.html`、`guide/index.html` | 觀察台和教學頁的中文原稿 |
| `lang/`、`src/words.ts`、`vite.config.ts` | 英文和日文的對照表、程式裡的文字怎麼換、建置時產生各語言的頁面 |

### 為什麼分成快速和精確兩段

一開始是每動一下就重做整個路徑追蹤，物件變多後拖動會卡、會有雜點。現在的做法：

1. **快速**：鏡頭固定，所以物件輪廓只算一次。移動燈時每個像素只查一次影子，反光用 1/16 的像素計算再放大。
2. **精確**：停手後在背後做路徑追蹤，乾淨後淡入取代，算滿 512 次就停止，不耗電。

換場景時只編譯那一組物件用到的形狀。

### 五大調怎麼分

依「光怎麼照到」來分，不是看亮度，所以深色的東西也分得對：

- **亮面、灰面**：看表面有多正對著燈。同一個平面一定是同一調。
- **明暗交界線**：照不到燈、緊貼著亮部的那一條。
- **反光**：照不到燈，但彈回來的光明顯比房間的微光多。黑桌面因此沒有反光。
- **投影**：朝著燈，但被擋住。
- **暗面**：照不到燈、也沒有反光的其他地方。它不在五大調裡，所以用灰色標，猜題也不會問。

### 結構與透視

- **鏡頭保持水平**：只把畫面往上或往下移，不把鏡頭低下去。直立的邊因此永遠是直的，才是一點和兩點透視的畫法。
- **靠近時物件不會變大**：離得越近、視角就越寬，所以拉「遠近」只看得到透視變強或變弱。
- **線是另外算的**，用 SVG 疊在畫面上。形狀的尺寸寫在 `form.ts` 和 `shapes.wgsl` 兩個地方，要改就一起改；`pnpm shot` 會檢查線和畫面有沒有對齊。
- **分亮暗和三個明度**：用上面五大調的分區來上色，不是把畫面依亮度切開，所以同一個平面一定是同一個灰。

### 三種語言

原始碼只寫中文，`lang/` 裡是「中文 → 英文／日文」的對照表：`en.json` 是觀察台，`en.guide.json` 是教學頁，日文同樣兩個檔。

- 頁面上的文字直接寫在 HTML，建置時各產生一份英文和日文，搜尋引擎不用執行程式就讀得到。
- 程式裡會顯示的文字用 `t('中文')` 包起來。
- 改了中文，對照表左邊那一欄也要跟著改。HTML 的文字少了翻譯，`pnpm build` 會停下來並列出是哪幾句；程式裡的由 `pnpm shot` 檢查英文版有沒有漏。
- 翻譯裡不要用 `"`、`<`、`>`，引號用 “ ”。

### 掃描的模型

水果、水壺和酒瓶是現成的 3D 模型，作者和授權列在最下面的「素材來源」。
`tools/scan.mjs` 會把下載的 glTF 轉成 `public/scan/` 裡的檔案，選到那個場景才下載。加新模型的步驟寫在該檔開頭。
南瓜的原始檔有二十七萬個三角形，要先用 `tools/slim.mjs` 減到一萬五千個，減掉的起伏改存成凹凸貼圖。蒂頭在貼圖上只佔一點點、看起來是糊的，所以換成 `shapes.wgsl` 裡用公式做的。
顏色貼圖有大小兩種：單獨看一個物件用大張，好幾個物件的組合用小張，下載和拖動才不會變慢。

掃描表面帶有雜訊，直接用的話明暗交界會變成鋸齒邊，所以轉檔時會先整平大曲面。石膏白只看大形，細節更淡。

酒瓶當成深色亮面，不是透明的，看不到瓶裡的酒。

### 木頭

整塊木頭是用公式算的，沒有貼圖。年輪、樹節和裂縫都定義在立體空間裡，端面和側面只是切到同一塊木頭的不同面，所以端面的裂縫會一路裂到側面，頂面的山形紋也和年輪對得上。要改裂縫的方向、寬度和長度，改 `shapes.wgsl` 的 `CRACKS`。

### 襯布組的布

布是用 `tools/cloth.mjs` 模擬出來的：在鍋口捏出幾道褶固定，其餘的垂到桌上，再把盤子壓上去。布的形狀只適合目前的擺法，移動鍋子、盤子或左邊的蘋果就要重跑，步驟寫在該檔開頭。

### 透明的杯子

酒杯和水杯照實際的折射率計算光線怎麼彎，所以水裡看到的背景會上下顛倒。有一件事沒有算：光被杯子聚在一起、落在桌上的亮斑。杯子的影子只看光有多少能直直穿過去。

透明的東西沒有五大調，標示時不上色；改成石膏白就會當成一般的白色物件。

## 不要改掉的原則

- **不加假的光**：反光和陰影都來自光線彈跳，不用邊緣發光之類的效果代替，否則會教錯。快速版可以近似，但要和精確版看起來一致（`pnpm shot` 會輸出「拖動中」「停手後」兩張對照）。
- **不做電影感調色**：只壓縮快過曝的部分，明暗關係才可信。
- **亮度依燈的距離校正**：移動燈時球不會過曝。

## 瀏覽器需求

新版 Chrome、Edge、Safari；iPhone／iPad 需 iOS 26 以上，Android 需 12 以上並使用 Chrome。
WebGPU 只在 HTTPS 或 localhost 可用，所以手機不能直接連開發機的區網網址測試。

## 進度

- [x] 1. 球、桌面、牆，可拖動光源
- [x] 2. 明度分階：把畫面簡化成 5 階或 3 階
- [x] 標示亮面／灰面／明暗交界線／反光／投影，並可猜題練習
- [x] 3. 石膏幾何、水果、器物與組合；石膏白／原色切換
- [x] 4. 計時作畫：固定打光、收起面板、倒數
- [x] 剪影模式：空隙塗黑、物件留白，練習負空間
- [x] 格線和比例輔助線：正方形格子；整組物件的外框、1/2 和 1/4 線、寬高比
- [x] 透明的酒杯、水杯；有布、鍋子、盤子和水果刀的襯布組
- [x] 結構與透視：八種幾何體、四個步驟、視平線和消失點，可調視線高低和遠近
- [x] 中文、英文、日文
- [x] 用網址分享打光：燈的位置和面板設定都寫在網址裡

## 素材來源

| 物件 | 原作與作者 | 授權 |
|---|---|---|
| 南瓜 | [Pumpkin](https://sketchfab.com/3d-models/pumpkin-5866a5b13bac4a01918d2b1eb80ad2ff)，mauricesvay | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| 蘋果、梨子、檸檬、香蕉、水壺、酒瓶 | [Poly Haven](https://polyhaven.com) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |

都有修改：減少三角形、整平表面、重做貼圖；南瓜去掉了地板，蒂頭換掉。
