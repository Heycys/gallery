<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 在自己的資料夾裡，和 Agent 一起寫文件

Gallery 是一個在本機執行的文件工作台：打開你原有的資料夾，就能像用 Notion 一樣閱讀和修改裡面的文件。修改會直接存回原本的檔案，你和 Agent 用的是同一份。

**[在瀏覽器裡試用](https://gallerydocs.com/zh/)**（簡體中文），不必安裝，裡面放了幾份範例檔案，可以直接修改。

[English](../../README.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/hero-dark.webp">
  <img src="../../.github/readme/zh/hero-light.webp" width="100%" alt="一段循環播放的動圖，畫面是 Gallery 的一個視窗，側邊欄裡有一個專案資料夾。第一幕「交給 Agent，你接著寫」：送出一句請求之後，人在工作報告裡打字，Agent 的修改同時在旁邊原地出現，新增的標成綠色，刪除的標成紅色，底部的差異列寫著「Agent 已修改 +14 −13」，人按下「確認」。第二幕「改一個數字，圖表跟著變」：改了表格裡的一格，下面的長條圖跟著重畫。第三幕「整個資料夾都在這裡」：點開一個 CSV，它顯示成一張表格，改掉其中一個標籤，再點開一份 Excel 活頁簿。">
</picture>
</p>

### 為什麼做 Gallery

讓 Agent 寫文件的時候，我們常常會遇到一個問題：它寫好的計畫、報告和筆記散落在各個專案資料夾裡，直接看原始檔很累，想自己改一改的時候又很麻煩；如果改用**線上文件**，本機的 Agent 又沒辦法用熟悉的檔案工具直接讀寫。

Gallery 不會搬動這些檔案，只是給你一個可以看、也可以直接改的頁面。Agent 寫的內容會出現在這個頁面上，你改過的地方，Agent 下次讀檔案時也看得到。

### 快速開始

**桌面版**：到 [Releases](https://github.com/Heycys/gallery/releases/latest) 下載 Windows x64 或 macOS（Apple 晶片、Intel）的安裝檔，打開後新增一個資料夾就能使用，不必先裝 Node.js，沒有 Agent 也能用。Windows 版目前是沒有數位簽章的預覽版，安裝時系統會跳出警告；Mac 版已有數位簽章，並通過 Apple 公證。

**命令列**：需要 Node.js 22.13 或更新的版本，瀏覽器可以用 Chrome、Microsoft Edge 或 macOS 上的 Safari。

```bash
npm i -g @heycys/gallery
gallery skill install
gallery open
```

第二行指令會把配套的 Skill 裝進 Claude Code 和 Codex，你裝了哪一個就裝進哪一個。如果你用的是桌面版或其他 Agent，可以在「設定」裡打開「安裝 Skill」，把裡面的提示詞傳給它。裝好以後開一個新的對話，就可以直接對 Agent 說：

> 用 Gallery 把 `./research` 裡的資料和數據整理成一份報告，包含結論摘要、比較表格和趨勢圖。

### 打開你原有的資料夾

在側邊欄右上角的新建按鈕裡選「新增資料夾…」（介面上寫的是「添加文件夹…」），就能把一個資料夾照它在硬碟上的樣子放進側邊欄，可以是一個專案、一個筆記資料夾，也可以是一個 Obsidian 儲存庫。裡面的檔案不會被複製或轉檔：Markdown 以區塊編輯，CSV、JSONL 和 Excel 顯示成表格，PDF 可以直接看，任意兩個檔案還能左右並排。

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

Agent 寫入你正開著的 Gallery 文件或 Markdown 檔案時，它寫的內容會原地出現在頁面上。你的游標、選取範圍、復原記錄等都不受影響，Gallery 會逐個區塊合併兩邊的修改。Agent 新增的內容用綠色標出，刪除的內容用紅色標出並加上刪除線，底部的差異列可以「確認」或「撤回」它的修改。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/review-dark.png">
  <img src="../../.github/readme/zh/review-light.png" width="100%" alt="工作報告的最後一節，Agent 改過的地方標成綠色和紅色。有一句話用紅框圈了起來，旁邊的衝突卡片寫著你和 Agent 同時改了同一處，列出你的版本和檔案裡的版本，下面有「保留我的」和「用檔案裡的」。右邊是差異列「Agent 已修改 +14 −13」，附有「撤回」和「確認」。">
</picture>
</p>

當雙方改到同一處、發生衝突時，會跳出一張卡片讓你選擇。Agent 照著舊內容重寫整個檔案、把你剛儲存的修改改回去時，也會跳出卡片。

### 寫批註，交回給 Agent

選取文字或一個區塊，點「批註」，寫下要改什麼，寫完以後跟 Agent 說一句就可以：「照我的批註改一下，更新圖表數據，保留我改過的結論」。Agent 會用 `gallery notes` 讀取批註，改完一則就標記一則。批註存在 Gallery 的資料目錄裡，不會混進文件和匯出的檔案。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/notes-dark.png">
  <img src="../../.github/readme/zh/notes-light.png" width="100%" alt="工作報告的第二節，有一張比較三個版本的表格。內文裡「v1.2+ 本週剛開始灰度，數據下週補上」標成黃色，旁邊是一則正在寫的批註：「數據出來後，表 1 和圖 2 一起更新。」">
</picture>
</p>

### 像 Notion 一樣編輯

拖曳把手可以移動一個區塊，輸入 `/` 可以插入表格、公式和程式碼。如果內容用一般的 Markdown 放不下，可以請 Agent 寫成一份 Gallery 文件。它是同一個資料夾裡的一個 `.html` 檔案，裡面可以有流程圖、分欄、多維表格，還有 Agent 為手邊的數據專門畫的圖表，編輯起來和其他頁面一樣。寫好後可以匯出成獨立的 HTML 檔案，傳給任何人都能看，也可以匯出成 PDF、Word 或 Markdown。

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/zh/blocks-dark.png">
  <img src="../../.github/readme/zh/blocks-light.png" width="100%" alt="工作報告的第一節：四張指標卡片，下面是一段內文，再下面一行剛輸入了「/」，打開了區塊選單，選單後面是一張三個步驟的流程圖。">
</picture>
</p>

### 檔案還是一般的檔案

你在頁面上改一句話，Gallery 只改寫檔案裡對應的那幾行，用 `git diff` 可以逐行檢查：

```diff
 ## 回復方式
 
-一次通過率連續兩天低於 70%，就關掉自動發 PR，只保留修改建議。
+一次通過率連續三天低於 70%，就關掉自動發 PR，只保留修改建議。
```

不用 Git 也可以回到以前的樣子。一個檔案在 Gallery 裡打開過以後，不管是你還是別的程式改了它，Gallery 都會存下一版（Excel 和圖片除外），在「歷史版本」裡可以還原，檔案改名或移動以後也還在。最近的 30 版都會留著，再早的每小時留一版，最多再留 50 版。歷史版本和批註放在 Gallery 自己的資料目錄裡，不會放進你的資料夾。

### 還有這些

- **連結和搜尋**：輸入 `[[` 就能連結到另一個頁面，也看得到有哪些頁面連結到這一篇。搜尋會找你加進來的所有資料夾，文件會找全文，Excel、PDF 和程式碼檔案只找檔名。
- **多維表格**：同一批記錄可以顯示成表格、看板、清單、卡片、行事曆或圖表。
- **自己的首頁**：首頁上可以擺放待辦、最近的文件和倒數計時之類的卡片。想要一張還沒有的卡片，跟 Agent 說，它可以做一張。
- **匯入**：Word、PDF、EPUB 和 Notion 匯出的 ZIP 都可以轉成 Gallery 文件。

### 使用須知

- **只在你的電腦上執行**：服務只監聽 127.0.0.1，沒有帳號，沒有雲端，呼叫大型語言模型的只有你自己的 Agent。在 Windows 和 macOS 上，第一次打開以後，它會在你登入系統時在背景啟動，在「設定」裡可以關掉「開機自啟動」。
- **會連網的地方**：Gallery 大約每天檢查一次新版本，桌面版會在背景下載好，等你選「重啟並更新」時再安裝；Mac 版下次啟動時也會裝上已經下載好的更新。Markdown 裡的網路圖片預設會載入，在「資料夾設定…」裡可以關掉。網頁書籤和嵌入也要連網，天氣這類卡片會先問你。
- **「一起寫」指的是你和 Agent**：Gallery 沒有雲端同步，也沒有多人協作。同一時間只讓一個 Agent 寫一份文件。
- **只打開你信任的文件**：Gallery 文件裡，Agent 畫的圖表在隔離的沙盒裡執行，其他指令碼不會執行。其他網頁會執行自己的指令碼，Gallery 把它們放在沙盒裡，預設盡量擋下連網，但不保證完全隔離。所以還是建議只打開你自己或你的 Agent 寫的文件。
- **介面語言**：介面目前只有簡體中文和英文，這一頁提到的按鈕，在介面上是簡體字。
- **目前測試過的**：Windows 11 上的 Chrome、Edge 和桌面版，桌面版的安裝檔每次發布時還會自動安裝、更新、解除安裝一遍。Mac 版每次發布時會自動安裝並檢查一遍，真人只在較早的版本上試過基本的編輯。Linux、Firefox 和觸控裝置都沒測試過，中文輸入法只做過模擬測試。
- **這一頁上的圖**：產品的畫面都是真實的，裡面的內容是範例資料。動圖是用截圖拼起來的，標題、滑鼠指標、文字游標和輸入框是後來加上的（Gallery 裡沒有這個輸入框，請求是在你自己的 Agent 裡送出的），底部的差異列在動圖裡往上移過一點。

### 更多

- [使用手冊](../manual.zh-CN.md)（簡體中文） · [維護者文件](../internals.md)（英文） · [回報問題](https://github.com/Heycys/gallery/issues) · [參與開發](../../.github/CONTRIBUTING.md)（英文）
- **寫給 Agent**：如果你是正在讀這份說明的 Agent，用[快速開始](#快速開始)裡的指令安裝 Gallery，然後讀 [`SKILL.md`](../../skills/gallery/SKILL.md)，照著做。
- **授權條款**：[MIT](../../LICENSE)。儲存庫裡他人的作品和各自的授權條款列在 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)（英文）。
