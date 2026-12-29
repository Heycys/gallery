<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 에이전트와 함께 문서 쓰기

Gallery는 내 컴퓨터에서 실행되는 문서 편집기입니다. 에이전트가 문서를 쓰는 동안에도 Notion에서 하듯 직접 고칠 수 있습니다.

이미 가지고 있는 HTML, Markdown, CSV, Excel 파일도 편집할 수 있습니다.

**[브라우저에서 써 보기](https://gallerydocs.com/)**(영어 페이지). 설치할 필요가 없고, 예제 문서도 몇 개 들어 있습니다.

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/hero-dark.webp">
  <img src="../../.github/readme/hero-light.webp" width="100%" alt="반복되는 애니메이션입니다. 사이드바에 프로젝트 폴더가 있는 Gallery 창 하나가 보입니다. 1막 “Write documents with your agent”(에이전트와 함께 문서 쓰기): 요청을 보낸 뒤 사람이 진행 보고서에 글을 입력하는 동안, 에이전트의 수정이 그 주변에 나타납니다. 추가된 내용은 초록색, 삭제된 내용은 빨간색이고, 아래쪽 막대에는 “Agent made changes +14 −13”이라고 적혀 있으며, 사람이 Accept를 누릅니다. 2막 “Open your local folders”(로컬 폴더 열기): CSV 파일이 표로 열리고, 라벨 하나를 바꾼 다음, Excel 통합 문서를 열어 봅니다.">
</picture>
</p>

### 왜 Gallery인가

에이전트에게 문서를 맡기다 보면 늘 같은 문제에 부딪힙니다. **Markdown**에는 인터랙티브 차트를 넣을 수 없습니다. **HTML**에는 넣을 수 있지만, 직접 고치기가 번거롭습니다. **온라인 문서**는 고치기 쉽지만, 로컬 에이전트가 익숙한 파일 도구로 읽고 쓸 수 없습니다.

그래서 Gallery를 이렇게 만들었습니다.

- 에이전트가 쓴 HTML과 Markdown 파일에 Notion 같은 편집기를 얹었습니다.
- 에이전트가 파일에 바로 쓰는 동안, 끝날 때까지 기다리지 않고 페이지에서 같이 편집할 수 있습니다.
- Gallery가 양쪽의 수정을 합치고, 에이전트가 바꾼 곳을 표시하고, 같은 곳을 둘 다 고쳤을 때는 어떻게 할지 물어봅니다.
- 다 쓴 문서는 누구나 열 수 있는 HTML 파일 하나로 내보낼 수 있습니다.

### 빠른 시작

**데스크톱 앱.** [Releases](https://github.com/Heycys/gallery/releases/latest)에서 Windows용 또는 macOS용 설치 파일을 내려받아 실행하면 바로 쓸 수 있습니다. Windows용은 아직 서명되지 않아서 설치할 때 Windows가 경고를 띄웁니다.

**명령줄.** Node.js 22.13 이상이 필요합니다.

```bash
npm i -g @heycys/gallery
gallery skill install
```

두 번째 명령은 Claude Code와 Codex에 Gallery 스킬을 설치해서, 에이전트에게 Gallery 사용법을 알려 줍니다. 데스크톱 앱이나 다른 에이전트를 쓴다면 **Settings**(설정)에서 **Install Skill**(스킬 설치)을 열고, 거기에 있는 프롬프트를 에이전트에게 보내세요.

그런 다음 에이전트에서 새 세션을 열고 이렇게 말하면 됩니다.

> Gallery를 써서 `./research`에 있는 자료와 데이터로 보고서를 만들어 줘. 결론 요약, 비교 표, 추세 차트를 넣어서.

**그다음에는 이렇게 진행됩니다.**

1. 에이전트가 문서를 새로 만들고 주소를 보내 줍니다.
2. 그 주소로 페이지를 엽니다. 에이전트가 저장할 때마다 새 내용이 페이지에 나타나고, 언제든 글을 쓰거나 배치를 바꾸거나 주석을 남길 수 있습니다.
3. 다 쓰고 나면 에이전트가 스스로 점검한 뒤 문서를 넘겨줍니다.

먼저 혼자 둘러보고 싶다면 `gallery open`을 실행하세요.

### 이미 있는 폴더 열기

프로젝트, 노트 폴더, Obsidian 보관함처럼 이미 있는 폴더를 사이드바에 추가할 수 있습니다. 파일은 원래 자리에 그대로 있고, 복사하거나 변환하지 않습니다.

Markdown은 바로 편집하고, 웹 페이지는 글자를 고칠 수 있습니다. CSV와 Excel 파일은 표로 열리고, PDF와 그림도 볼 수 있습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/folders-dark.png">
  <img src="../../.github/readme/folders-light.png" width="100%" alt="한 프로젝트 폴더의 파일 두 개가 나란히 열려 있습니다. 왼쪽은 Rollout plan.md로 콜아웃, 표, 할 일 목록이 있습니다. 오른쪽은 표로 열린 Canary tasks.csv이고, Repo 열과 Result 열의 라벨에 색이 있습니다.">
</picture>
</p>

<details>
<summary>파일 종류별로 할 수 있는 일</summary>
<br>

| 파일 | 페이지에서 | 수락·되돌리기 | 주석 | 버전 기록 |
| --- | --- | :---: | :---: | :---: |
| Gallery 문서(`.html`) | 블록 단위로 편집 | ✓ | ✓ | ✓ |
| Markdown | 블록 단위로 편집 | ✓ | ✓ | ✓ |
| 그 밖의 웹 페이지 | 글자, 그림, 링크 편집 | | ✓ | ✓ |
| CSV, TSV, JSONL | 표로 편집 | | | ✓ |
| 텍스트, JSON, YAML, LaTeX, 코드 | 텍스트로 편집 | | | ✓ |
| Excel | 셀, 수식, 서식 편집 | | | |
| 그림 | 보기, 자르기, 회전 | | | |
| PDF, 오디오, 비디오 | 보기, 재생 | | | |

블록 편집, 웹 페이지 편집, 버전 기록은 2 MB 이하의 파일에서 쓸 수 있습니다. Obsidian 보관함이라면 위키링크, 콜아웃, 태그, 임베드를 Obsidian과 같은 규칙으로 읽습니다. 플러그인은 실행하지 않습니다.

</details>

### 끊김 없이 동시에 쓰기

에이전트가 파일에 글을 쓰면, 쓴 내용이 페이지의 제자리에 나타납니다. 커서, 선택 영역, 실행 취소 기록은 그대로 남고, Gallery가 양쪽의 수정을 블록 단위로 합칩니다.

에이전트가 추가한 내용은 초록색으로, 삭제한 내용은 취소선과 함께 빨간색으로 표시됩니다. 아래쪽 막대의 **Accept**(수락)와 **Revert**(되돌리기)로 에이전트의 수정을 받아들이거나 되돌릴 수 있습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/review-dark.png">
  <img src="../../.github/readme/review-light.png" width="100%" alt="진행 보고서의 마지막 절이며, 에이전트의 수정이 초록색과 빨간색으로 표시되어 있습니다. 문장 하나가 빨간 테두리로 둘러싸여 있고, 그 문장의 충돌 카드에는 사용자와 에이전트가 같은 곳을 고쳤다는 설명, 사용자의 버전과 파일의 버전, 그리고 Keep mine(내 것 유지)과 Use the file's(파일의 것 사용)가 있습니다. 그 오른쪽에는 “Agent made changes +14 −13” 막대가 Revert, Accept와 함께 있습니다.">
</picture>
</p>

양쪽이 같은 곳을 고치면 두 버전을 보여 주는 카드가 나타나고, 거기서 고르면 됩니다.

### 주석을 남기고 에이전트에게 넘기기

텍스트나 블록을 선택하고, 바꾸고 싶은 내용을 적으세요. 그런 다음 에이전트에게 이렇게 말하면 됩니다. "내 주석대로 고치고, 차트 데이터를 업데이트하고, 내가 고친 결론은 그대로 둬."

에이전트는 주석을 알아서 읽고, 다 고친 것은 완료로 표시합니다. 주석은 문서나 내보낸 파일에 섞여 들어가지 않습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/notes-dark.png">
  <img src="../../.github/readme/notes-light.png" width="100%" alt="진행 보고서의 두 번째 절이며, 세 버전을 비교하는 표가 있습니다. 본문의 “v1.2+ joined the canary this week, so its numbers come next week”(v1.2+는 이번 주에 카나리에 들어가서 수치는 다음 주에 나옴)가 노란색으로 표시되어 있고, 그 옆에서 “Update table 1 and figure 2 once the numbers land.”(수치가 나오면 표 1과 그림 2를 함께 업데이트하기)라는 주석을 쓰고 있습니다.">
</picture>
</p>

### HTML의 표현력 그대로, 편집은 Notion처럼

- **블록 편집기.** 손잡이를 끌어서 블록을 옮기고, `/`를 입력해 내용을 넣을 수 있습니다. Markdown 단축 입력도 되고, Notion에서 복사해 바로 붙여 넣을 수도 있습니다.
- **Markdown보다 풍부한 내용.** 흐름도, 다단 레이아웃, 탭, 데이터베이스를 모두 한 문서에 넣을 수 있습니다.
- **맞춤 차트와 레이아웃.** 에이전트가 내 데이터에 맞춰 인터랙티브 차트를 그리거나, 말한 대로 레이아웃을 만들어 줍니다. 이렇게 만든 것도 다른 블록처럼 옮길 수 있습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/blocks-dark.png">
  <img src="../../.github/readme/blocks-light.png" width="100%" alt="진행 보고서의 첫 번째 절입니다. 지표 카드 네 장과 단락 하나가 있고, 그 아래 새 줄에 방금 슬래시를 입력했습니다. 열린 블록 메뉴 뒤로 세 단계짜리 흐름도가 보입니다.">
</picture>
</p>

### 로컬 파일과 버전 기록

페이지에서 문장 하나를 고치면 Gallery는 그 문장이 있는 줄만 다시 씁니다. 바뀐 곳은 `git diff`로 한 줄씩 검토할 수 있습니다.

```diff
 ## 되돌리는 방법
 
-통과율이 이틀 연속 70%를 밑돌면 자동 PR을 끈다.
+통과율이 사흘 연속 70%를 밑돌면 자동 PR을 끈다.
```

버전 기록이 남는 파일은 Gallery 안에서 이전 버전으로 복원할 수도 있습니다.

### 그 밖의 기능

- **나만의 홈 페이지.** 할 일, 최근 문서, 카운트다운 같은 카드를 배치할 수 있습니다. 없는 카드가 필요하면 에이전트에게 만들어 달라고 하세요.
- **링크와 검색.** `[[`를 입력하면 다른 페이지로 링크를 걸 수 있습니다. 검색하면 추가한 모든 폴더에서 찾아 줍니다.
- **데이터베이스.** 같은 레코드를 표, 보드, 캘린더, 차트로 볼 수 있습니다.
- **가져오기와 내보내기.** Word, PDF, EPUB, Notion 내보내기 ZIP을 문서로 바꿀 수 있고, 작성한 문서는 PDF, Word, Markdown으로 내보낼 수 있습니다.

### 알아 두면 좋은 점

- **내 컴퓨터에서만 실행됩니다.** 계정도 클라우드도 없고, 언어 모델을 호출하는 것은 사용자의 에이전트뿐입니다. Gallery는 컴퓨터에 로그인하면 백그라운드에서 시작되는데, **Settings**(설정)에서 끌 수 있습니다. 새 버전이 있는지 확인할 때는 인터넷에 연결합니다.
- **"에이전트와 함께"는 사람 한 명과 에이전트 하나를 뜻합니다.** 여러 사람이 같이 편집하는 기능은 없고, 한 문서는 한 번에 에이전트 하나만 쓰게 하는 것이 좋습니다.
- **믿을 수 있는 문서만 여세요.** 웹 페이지의 스크립트는 샌드박스에서 실행되지만, 완전한 격리를 보장하지는 않습니다.
- **화면 언어.** Gallery의 화면은 영어와 중국어 간체로만 나오며, 한국어는 아직 지원하지 않습니다.
- **지금까지 테스트한 환경.** 주로 Windows 11에서 테스트했고, macOS에서는 기본적인 편집을 해 봤습니다. Linux와 Firefox는 아직 테스트하지 않았습니다.
- **이 페이지의 이미지**에 나오는 내용은 샘플 데이터입니다. 애니메이션의 요청 입력 상자는 나중에 넣은 것이고, 평소에는 쓰고 있는 에이전트에게 바로 말하면 됩니다.

### 더 보기

- [사용자 매뉴얼](../manual.md)(영어) · [문제 알리기](https://github.com/Heycys/gallery/issues) · [개발에 참여하기](../../.github/CONTRIBUTING.md)(영어) · [유지 관리자 문서](../internals.md)(영어)
- **에이전트에게.** 이 글을 읽고 있는 에이전트라면, [빠른 시작](#빠른-시작)의 두 명령으로 Gallery를 설치한 다음 [`SKILL.md`](../../skills/gallery/SKILL.md)를 읽고 그대로 따르세요.
- **라이선스.** [MIT](../../LICENSE). 저장소에 들어 있는 다른 사람의 저작물과 각각의 라이선스는 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)(영어)에 정리되어 있습니다.
