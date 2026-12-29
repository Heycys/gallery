<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 和 Agent 一起寫文件

Gallery 是一個在本機執行的文件編輯器：Agent 寫文件的時候，你可以像用 Notion 一樣直接修改。

你也可以直接編輯電腦裡現有的 HTML、Markdown、CSV 和 Excel 檔案。

**[在瀏覽器裡試用](https://gallerydocs.com/zh/)**（簡體中文），不必安裝，裡面放了幾份範例文件。

[English](../../README.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/hero-dark.webp">
  <img src="../../.github/readme/zh/hero-light.webp" width="100%" alt="一段循環播放的動圖，畫面是 Gallery 的一個視窗，側邊欄裡有一個專案資料夾。第一幕「和 Agent 一起寫文件」：送出一句請求之後，人在工作報告裡打字，Agent 的修改同時在旁邊原地出現，新增的標成綠色，刪除的標成紅色，底部的差異列寫著「Agent 已修改 +14 −13」，人按下「確認」。第二幕「開啟本機資料夾」：點開一個 CSV，它顯示成一張表格，改掉其中一個標籤，再點開一份 Excel 活頁簿。">
</picture>
</p>

### 為什麼做 Gallery

讓 Agent 寫文件的時候，我們常常會遇到一個問題：讓它**寫 Markdown**，放不了互動式圖表；讓它**寫 HTML**，想自己改一改的時候又很麻煩；改用**線上文件**，本機的 Agent 又沒辦法用熟悉的檔案工具直接讀寫。

Gallery 的解決辦法是：

- 在 Agent 寫的 HTML 和 Markdown 檔案上，加了一個像 Notion 的編輯器。
- 讓 Agent 直接寫檔案，你也可以同時在頁面上編輯，不用等它寫完。
- Gallery 會自動合併兩邊的修改，標出 Agent 改了什麼，遇到衝突時會等你確認。
- 寫好後可以匯出成 HTML 等格式的獨立檔案，傳給任何人都能看。

### 快速開始

**桌面版**：到 [Releases](https://github.com/Heycys/gallery/releases/latest) 下載 Windows 或 macOS 的安裝檔，裝好就能用。Windows 版還沒有數位簽章，安裝時系統會提醒你一下。

**命令列**：需要 Node.js 22.13 或更新的版本。

```bash
npm i -g @heycys/gallery
gallery skill install
```

第二行指令會把配套的 Skill 裝進 Claude Code 和 Codex，讓它們知道怎麼用 Gallery。如果你用的是桌面版或其他 Agent，可以在「設定」裡點開「安裝 Skill」，把裡面的提示詞傳給它。

裝好以後開一個新的對話，你就可以直接對 Agent 說：

> 用 Gallery 把 `./research` 裡的資料和數據整理成一份報告，包含結論摘要、比較表格和趨勢圖。

**接下來會發生什麼事：**

1. Agent 會新增一份文件，並把預覽網址傳給你；
2. 開啟頁面後，Agent 每儲存一次，新內容就會直接出現在頁面上，你隨時可以動手寫、調整版面，或選取文字寫批註；
3. 寫好後，Agent 會自己檢查一遍，再把文件交給你。

想先自己看看的話，執行 `gallery open` 就可以了。

### 開啟你現有的資料夾

你可以把現有的資料夾加進側邊欄，例如一個專案、一個筆記資料夾，或是一個 Obsidian 儲存庫。檔案還是在原來的位置，不會被複製或轉檔。

Markdown 可以直接編輯，網頁可以改裡面的文字，CSV 和 Excel 會顯示成表格，PDF 和圖片也能直接看。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/folders-dark.png">
  <img src="../../.github/readme/zh/folders-light.png" width="100%" alt="同一個專案資料夾裡的兩個檔案左右並排。左邊是「上線計畫.md」，有提示區塊、表格和打了勾的待辦事項；右邊是「灰度任務.csv」，顯示成一張表格，儲存庫和結果兩欄帶著顏色。">
</picture>
</p>

<details>
<summary>每種檔案能做什麼</summary>
<br>

| 檔案 | 在頁面上 | 確認、撤回 | 批註 | 歷史版本 |
| --- | --- | :---: | :---: | :---: |
| Gallery 文件（`.html`） | 以區塊編輯 | ✓ | ✓ | ✓ |
| Markdown | 以區塊編輯 | ✓ | ✓ | ✓ |
| 其他網頁 | 修改文字、圖片和連結 | | ✓ | ✓ |
| CSV、TSV、JSONL | 當成表格編輯 | | | ✓ |
| 純文字、JSON、YAML、LaTeX、程式碼 | 當成文字編輯 | | | ✓ |
| Excel | 修改儲存格、公式和格式 | | | |
| 圖片 | 檢視、裁切、旋轉 | | | |
| PDF、音訊、影片 | 檢視、播放 | | | |

以區塊編輯、修改網頁和歷史版本支援 2 MB 以內的檔案。如果加進來的是 Obsidian 儲存庫，雙向連結、標註、標籤和嵌入都會照 Obsidian 的規則解讀，但不會執行它的外掛。

</details>

### 兩邊同時寫，不中斷

Agent 寫入檔案時，它寫的內容會直接出現在頁面上對應的位置。你的游標、選取範圍、復原記錄等都不受影響，Gallery 會逐個區塊合併兩邊的修改。

Agent 新增的內容用綠色標出，刪除的內容用紅色標出並加上刪除線。底部的差異列可以「確認」或「撤回」它的修改。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/review-dark.png">
  <img src="../../.github/readme/zh/review-light.png" width="100%" alt="工作報告的最後一節，Agent 改過的地方標成綠色和紅色。有一句話用紅框圈了起來，旁邊的衝突卡片寫著你和 Agent 同時改了同一處，列出你的版本和檔案裡的版本，下面有「保留我的」和「用檔案裡的」。右邊是差異列「Agent 已修改 +14 −13」，附有「撤回」和「確認」。">
</picture>
</p>

當雙方改到同一處、發生衝突時，會跳出一張卡片，把兩個版本都列出來讓你選。

### 寫批註，交回給 Agent

選取文字或一個區塊，寫下要改什麼，然後跟 Agent 說一句就可以：「照我的批註改一下，更新圖表數據，保留我改過的結論」。

Agent 會自己讀取批註，改好的會標成已完成。批註不會混進文件和匯出的檔案。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/notes-dark.png">
  <img src="../../.github/readme/zh/notes-light.png" width="100%" alt="工作報告的第二節，有一張比較三個版本的表格。內文裡「v1.2+ 本週剛開始灰度，數據下週補上」標成黃色，旁邊是一則正在寫的批註：「數據出來後，表 1 和圖 2 一起更新。」">
</picture>
</p>

### 有 HTML 的表現力，也能像 Notion 一樣編輯

- **區塊編輯器**：可以拖曳把手移動區塊，輸入 `/` 插入內容，也支援用 Markdown 語法快速輸入，還能從 Notion 和飛書直接貼上。
- **內容比 Markdown 更豐富**：流程圖、分欄、頁籤、多維表格等，都可以放進同一份文件裡。
- **自訂圖表和版面**：Agent 可以為你的數據單獨畫一張互動圖表，也可以照你的想法做一種特別的版面，放進文件以後一樣能整塊移動。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/blocks-dark.png">
  <img src="../../.github/readme/zh/blocks-light.png" width="100%" alt="工作報告的第一節：四張指標卡片，下面是一段內文，再下面一行剛輸入了「/」，打開了區塊選單，選單後面是一張三個步驟的流程圖。">
</picture>
</p>

### 本機檔案與歷史版本

你在頁面上改一句話，Gallery 只改寫檔案裡對應的那幾行，用 `git diff` 可以逐行檢查：

```diff
 ## 回復方式
 
-一次通過率連續兩天低於 70%，就關掉自動發 PR，只保留修改建議。
+一次通過率連續三天低於 70%，就關掉自動發 PR，只保留修改建議。
```

支援歷史版本的檔案，也可以直接在 Gallery 裡還原。

### 還有這些

- **自己的首頁**：可以擺放待辦、最近編輯、倒數計時之類的卡片。找不到想要的卡片，就跟 Agent 說，它可以做一張。
- **連結和搜尋**：輸入 `[[` 可以連結到另一個頁面，搜尋時會找遍你加進來的所有資料夾。
- **多維表格**：同一批記錄可以顯示成表格、看板、行事曆或圖表。
- **匯入和匯出**：Word、PDF、EPUB 和 Notion 匯出的 ZIP 都可以轉成文件，寫好的文件也可以匯出成 PDF、Word 或 Markdown。

### 使用須知

- **只在你的電腦上執行**：沒有帳號，也沒有雲端，呼叫大型語言模型的只有你自己的 Agent。登入系統後 Gallery 會在背景啟動，可以在「設定」裡關掉。它也會連網檢查有沒有新版本。
- **「一起寫」指的是你和 Agent**：不支援多人協作，同一時間最好只讓一個 Agent 寫一份文件。
- **只開啟你信任的文件**：網頁裡的指令碼會放在沙盒裡執行，但不保證完全隔離。
- **介面語言**：介面目前只有簡體中文和英文，這一頁提到的按鈕，在介面上是簡體字。
- **目前測試過的**：主要在 Windows 11 上測試，macOS 上試過基本的編輯，Linux 和 Firefox 還沒測試過。
- **這一頁上的圖**：用的是範例資料。動圖裡的輸入框是後來加上的，平常在你自己的 Agent 裡說就可以了。

### 更多

- [使用手冊](../manual.zh-CN.md)（簡體中文） · [回報問題](https://github.com/Heycys/gallery/issues) · [參與開發](../../.github/CONTRIBUTING.md)（英文） · [維護者文件](../internals.md)（英文）
- **寫給 Agent**：如果你是正在讀這份說明的 Agent，用[快速開始](#快速開始)裡的兩行指令安裝 Gallery，然後讀 [`SKILL.md`](../../skills/gallery/SKILL.md)，照著做。
- **授權條款**：[MIT](../../LICENSE)。儲存庫裡他人的作品和各自的授權條款列在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)（英文）。
