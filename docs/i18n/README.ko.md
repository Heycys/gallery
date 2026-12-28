<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/wordmark-dark.png">
    <img src="../../.github/readme/wordmark-light.png" alt="Gallery" width="150">
  </picture>
</p>

### 내 폴더에서 에이전트와 함께 쓰는 문서

Gallery는 내 컴퓨터에서 실행되는 문서 작업 공간입니다. 이미 있는 폴더를 열면 그 안의 문서를 Notion처럼 읽고 고칠 수 있습니다. 고친 내용은 원래 파일에 바로 저장되므로, 사용자와 에이전트가 같은 파일을 씁니다.

**[브라우저에서 써 보기](https://gallerydocs.com/)**(영어 페이지). 설치할 필요 없이, 들어 있는 예제 파일을 바로 고쳐 볼 수 있습니다.

[English](../../README.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md)

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/hero-dark.webp">
  <img src="../../.github/readme/hero-light.webp" width="100%" alt="반복되는 애니메이션입니다. 사이드바에 프로젝트 폴더가 있는 Gallery 창 하나가 보입니다. 1막 “Ask your agent, and keep writing”(에이전트에게 맡기고 계속 쓰기): 요청을 보낸 뒤 사람이 진행 보고서에 글을 입력하는 동안, 에이전트의 수정이 그 주변에 나타납니다. 추가된 내용은 초록색, 삭제된 내용은 빨간색이고, 아래쪽 막대에는 “Agent made changes +14 −13”이라고 적혀 있으며, 사람이 Accept를 누릅니다. 2막 “Change a number, the chart follows”(숫자를 바꾸면 차트도 바뀝니다): 표의 칸 하나를 고치자 아래 막대 차트가 다시 그려집니다. 3막 “The whole folder opens here”(폴더 전체를 여기서 엽니다): CSV 파일이 표로 열리고, 라벨 하나를 바꾼 다음, Excel 통합 문서를 열어 봅니다.">
</picture>
</p>

### 왜 Gallery인가

에이전트에게 글을 맡기다 보면 계획서, 보고서, 메모가 여러 프로젝트 폴더에 흩어집니다. 소스 그대로 읽자니 피곤하고, 직접 조금 고치려 해도 번거롭습니다. 그렇다고 **온라인 문서**로 옮기면, 로컬 에이전트가 익숙한 파일 도구로 읽고 쓸 수 없게 됩니다.

Gallery는 파일을 옮기지 않습니다. 그 파일을 읽고 바로 고칠 수 있는 페이지를 보여 줄 뿐입니다. 에이전트가 쓴 내용은 이 페이지에 나타나고, 사용자가 고친 내용은 에이전트가 다음에 파일을 읽을 때 이미 들어 있습니다.

### 빠른 시작

**데스크톱 앱.** [Releases](https://github.com/Heycys/gallery/releases/latest)에서 Windows x64용 또는 macOS용(Apple 실리콘, Intel) 설치 파일을 내려받아 열고, 폴더를 추가하면 바로 쓸 수 있습니다. Node.js를 설치할 필요가 없고, 에이전트가 없어도 됩니다. Windows용은 아직 서명되지 않은 미리 보기 버전이라 설치할 때 Windows가 경고를 띄웁니다. Mac용은 서명과 Apple 공증을 마쳤습니다.

**명령줄.** Node.js 22.13 이상과 Chrome, Microsoft Edge 또는 macOS용 Safari가 필요합니다.

```bash
npm i -g @heycys/gallery
gallery skill install
gallery open
```

두 번째 명령은 Gallery 스킬을 Claude Code와 Codex에 설치합니다. 둘 중 설치되어 있는 도구에만 넣습니다. 데스크톱 앱이나 다른 에이전트를 쓴다면 **Settings**(설정)에서 **Install Skill**(스킬 설치)을 열고, 거기에 있는 프롬프트를 에이전트에게 보내세요. 설치가 끝나면 에이전트에서 새 세션을 열고 이렇게 말하면 됩니다.

> Gallery를 써서 `./research`에 있는 자료와 데이터로 보고서를 만들어 줘. 결론 요약, 비교 표, 추세 차트를 넣어서.

### 이미 있는 폴더 열기

사이드바 오른쪽 위의 새로 만들기 버튼에서 **Add folder…**(폴더 추가)를 선택하면, 폴더가 디스크에 있는 모습 그대로 사이드바에 들어옵니다. 프로젝트든, 노트 폴더든, Obsidian 보관함이든 괜찮습니다. 안에 있는 파일은 복사하거나 변환하지 않습니다. Markdown은 블록 단위로 편집하고, CSV, JSONL, Excel은 표로 열리며, PDF는 바로 볼 수 있습니다. 아무 파일이나 두 개를 나란히 놓을 수도 있습니다.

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

열어 둔 Gallery 문서나 Markdown 파일에 에이전트가 글을 쓰면, 쓴 내용이 페이지의 제자리에 나타납니다. 커서, 선택 영역, 실행 취소 기록은 그대로 남고, Gallery가 양쪽의 수정을 블록 단위로 합칩니다. 에이전트가 추가한 내용은 초록색으로, 삭제한 내용은 취소선과 함께 빨간색으로 표시됩니다. 아래쪽 막대의 **Accept**(수락)와 **Revert**(되돌리기)로 에이전트의 수정을 받아들이거나 되돌릴 수 있습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/review-dark.png">
  <img src="../../.github/readme/review-light.png" width="100%" alt="진행 보고서의 마지막 절이며, 에이전트의 수정이 초록색과 빨간색으로 표시되어 있습니다. 문장 하나가 빨간 테두리로 둘러싸여 있고, 그 문장의 충돌 카드에는 사용자와 에이전트가 같은 곳을 고쳤다는 설명, 사용자의 버전과 파일의 버전, 그리고 Keep mine(내 것 유지)과 Use the file's(파일의 것 사용)가 있습니다. 그 오른쪽에는 “Agent made changes +14 −13” 막대가 Revert, Accept와 함께 있습니다.">
</picture>
</p>

양쪽이 같은 곳을 고쳤다면, 두 버전을 보여 주는 카드가 나타나 사용자가 고를 때까지 기다립니다. 에이전트가 예전 내용으로 파일 전체를 다시 써서 방금 저장한 수정을 되돌려 놓은 경우에도 같은 카드가 나타납니다.

### 주석을 남기고 에이전트에게 넘기기

텍스트나 블록을 선택하고 **Annotate**(주석 달기)를 누른 다음, 바꾸고 싶은 내용을 적습니다. 다 적었으면 에이전트에게 한마디만 하면 됩니다. "내 주석대로 고치고, 차트 데이터를 업데이트하고, 내가 고친 결론은 그대로 둬." 에이전트는 `gallery notes`로 주석을 읽고, 하나를 고칠 때마다 완료로 표시합니다. 주석은 Gallery의 데이터 폴더에 저장되므로 문서나 내보낸 파일에 섞여 들어가지 않습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/notes-dark.png">
  <img src="../../.github/readme/notes-light.png" width="100%" alt="진행 보고서의 두 번째 절이며, 세 버전을 비교하는 표가 있습니다. 본문의 “v1.2+ joined the canary this week, so its numbers come next week”(v1.2+는 이번 주에 카나리에 들어가서 수치는 다음 주에 나옴)가 노란색으로 표시되어 있고, 그 옆에서 “Update table 1 and figure 2 once the numbers land.”(수치가 나오면 표 1과 그림 2를 함께 업데이트하기)라는 주석을 쓰고 있습니다.">
</picture>
</p>

### Notion처럼 편집하기

블록은 손잡이를 끌어서 옮기고, `/`를 입력하면 표, 수식, 코드 블록을 넣을 수 있습니다. 일반 Markdown으로 담기 어려운 내용이라면 에이전트에게 Gallery 문서로 써 달라고 하세요. Gallery 문서는 같은 폴더에 놓이는 `.html` 파일 하나이며, 흐름도, 다단 레이아웃, 데이터베이스, 그리고 에이전트가 지금 다루는 데이터에 맞춰 그린 차트를 넣을 수 있습니다. 편집하는 방법은 다른 페이지와 같습니다. 완성한 문서는 누구나 인터넷 없이 열 수 있는 HTML 파일 하나로 내보내거나 PDF, Word, Markdown으로 내보낼 수 있습니다.

<p>
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../.github/readme/blocks-dark.png">
  <img src="../../.github/readme/blocks-light.png" width="100%" alt="진행 보고서의 첫 번째 절입니다. 지표 카드 네 장과 단락 하나가 있고, 그 아래 새 줄에 방금 슬래시를 입력했습니다. 열린 블록 메뉴 뒤로 세 단계짜리 흐름도가 보입니다.">
</picture>
</p>

### 파일은 여전히 평범한 파일

페이지에서 문장 하나를 고치면 Gallery는 그 문장이 있는 줄만 다시 씁니다. 바뀐 곳은 `git diff`로 한 줄씩 검토할 수 있습니다.

```diff
 ## 되돌리는 방법
 
-통과율이 이틀 연속 70%를 밑돌면 자동 PR을 끈다.
+통과율이 사흘 연속 70%를 밑돌면 자동 PR을 끈다.
```

Git을 쓰지 않아도 예전 상태로 돌아갈 수 있습니다. Gallery에서 한 번 연 파일은 사용자나 다른 프로그램이 고칠 때마다 버전이 하나씩 남습니다(Excel과 그림은 제외). 남은 버전은 **Version history**(버전 기록)에서 복원할 수 있고, 파일의 이름이나 위치가 바뀐 뒤에도 기록은 남아 있습니다. 최근 30개 버전은 모두 남고, 그 이전 것은 한 시간에 하나씩 최대 50개까지 더 남습니다. 버전과 주석은 사용자의 폴더가 아니라 Gallery의 데이터 폴더에 저장됩니다.

### 그 밖의 기능

- **링크와 검색.** `[[`를 입력하면 다른 페이지로 링크를 걸 수 있고, 어떤 페이지가 이 페이지로 링크하는지도 볼 수 있습니다. 검색은 추가한 모든 폴더를 찾습니다. 문서는 본문까지, Excel, PDF, 코드 파일은 이름으로만 찾습니다.
- **데이터베이스.** 같은 레코드를 표, 보드, 목록, 카드, 캘린더, 차트로 볼 수 있습니다.
- **나만의 홈 페이지.** 할 일, 최근 문서, 카운트다운 같은 카드를 배치할 수 있습니다. 없는 카드가 필요하면 에이전트에게 만들어 달라고 하세요.
- **가져오기.** Word, PDF, EPUB, Notion 내보내기 ZIP을 Gallery 문서로 바꿀 수 있습니다.

### 알아 두면 좋은 점

- **내 컴퓨터에서만 실행됩니다.** 서버는 127.0.0.1에서만 연결을 받습니다. 계정도 클라우드도 없고, 언어 모델을 호출하는 것은 사용자의 에이전트뿐입니다. Windows와 macOS에서는 한 번 열고 나면 로그인할 때마다 백그라운드에서 시작됩니다. **Settings**(설정)의 **Start at login**(로그인 시 시작)에서 끌 수 있습니다.
- **인터넷에 연결되는 경우.** Gallery는 하루에 한 번쯤 새 버전이 있는지 확인합니다. 데스크톱 앱은 새 버전을 백그라운드에서 내려받아 두었다가 **Restart and update**(다시 시작하고 업데이트)를 선택하면 설치합니다. Mac에서는 내려받아 둔 업데이트가 다음에 시작할 때에도 설치됩니다. Markdown에 있는 웹 그림은 기본으로 불러오며, **Folder settings…**(폴더 설정)에서 끌 수 있습니다. 웹 북마크와 임베드도 인터넷에 연결되고, 날씨 같은 카드는 연결하기 전에 먼저 묻습니다.
- **"함께"는 사용자와 에이전트를 뜻합니다.** Gallery에는 클라우드 동기화도, 다중 사용자 편집도 없습니다. 한 문서는 한 번에 에이전트 하나만 쓰게 하세요.
- **믿을 수 있는 문서만 여세요.** Gallery 문서에서는 에이전트가 그린 차트가 격리된 샌드박스에서 실행되고, 다른 스크립트는 실행되지 않습니다. 그 밖의 웹 페이지는 자체 스크립트를 실행합니다. Gallery는 이런 페이지를 샌드박스 안에서 열고, **Folder settings…**(폴더 설정)에서 허용하지 않는 한 인터넷 연결을 최대한 막지만, 완전한 격리를 보장하지는 않습니다. 그러니 직접 썼거나 자신의 에이전트가 쓴 문서만 여세요.
- **화면 언어.** Gallery의 화면은 영어와 중국어 간체로만 나오며, 한국어는 아직 지원하지 않습니다. `gallery` 명령의 메시지 중에는 중국어로 나오는 것도 있습니다.
- **지금까지 테스트한 환경.** Windows 11의 Chrome, Edge, 데스크톱 앱입니다. 데스크톱 앱의 설치 파일은 릴리스할 때마다 설치, 업데이트, 제거까지 자동으로 확인합니다. Mac용은 릴리스할 때마다 자동으로 설치하고 검사하지만, 사람이 직접 써 본 것은 이전 버전에서의 기본 편집뿐입니다. Linux, Firefox, 터치 기기는 테스트하지 않았습니다. 한글을 포함한 입력기(IME) 입력은 실제 입력기로 확인하지 않았고, 중국어 입력기만 시뮬레이션으로 테스트했습니다.
- **이 페이지의 이미지.** 제품 화면은 모두 실제 화면이고, 그 안의 내용은 샘플 데이터입니다. 애니메이션은 스크린샷을 이어 붙여 만들었습니다. 제목, 마우스 포인터, 글자 커서, 요청 입력 상자는 나중에 넣은 것이고(요청은 Gallery가 아니라 사용하는 에이전트에서 보냅니다), 아래쪽 막대는 실제보다 조금 위에 있습니다.

### 더 보기

- [사용자 매뉴얼](../manual.md)(영어, 전체 명령은 `gallery help`로 볼 수 있습니다) · [유지 관리자 문서](../internals.md)(영어) · [문제 알리기](https://github.com/Heycys/gallery/issues) · [개발에 참여하기](../../.github/CONTRIBUTING.md)(영어)
- **에이전트에게.** 이 글을 읽고 있는 에이전트라면, [빠른 시작](#빠른-시작)의 명령으로 Gallery를 설치한 다음 [`SKILL.md`](../../skills/gallery/SKILL.md)를 읽고 그대로 따르세요.
- **라이선스.** [MIT](../../LICENSE). 저장소에 들어 있는 다른 사람의 저작물과 각각의 라이선스는 [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md)(영어)에 정리되어 있습니다.
