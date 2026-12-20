# BuffloBrowser

A Linux browser with tabs, OneTab, sessions, Shield and private windows.
**Chromium (Electron) engine since v15.**

## v16 (0.16.0) — downloads really land in the Downloads folder

- **Download location fixed.** When the XDG download folder was not
  configured, Electron reported the home folder as the download
  folder, so v15 files landed in `~/` and looked lost. v16 resolves
  the real folder: Settings choice first, then
  `~/.config/user-dirs.dirs`, then an existing `~/다운로드` or
  `~/Downloads`.
- **Downloads list**: the ⬇ toolbar button shows progress and
  finished files (open file / show in folder), the toast opens the
  list, right-click a link → "Save link as…", and a blank tab left
  by a `target=_blank` download link closes itself.
- **Address autocomplete**: typing in the address bar (or focusing
  it empty) suggests history + bookmarks; ↑/↓ + Enter, Tab
  completes the host, Esc closes. The new-tab search box suggests
  the same way.
- **Chromium version shown**: tab strip shows
  `v0.16.0 · Chromium 134` (full Chromium/Electron/Node versions on
  hover and in Settings), and the default user agent now matches
  the real engine version.
- **Download settings** (⚙ Settings): download folder picker /
  reset to default / open, and "ask where to save each file".
- **One instance**: launching again focuses the running window and
  opens the passed URL as a tab.

Build / run:

```bash
unzip bufflobrowser-261220-v16.zip
cd bufflobrowser
./build-appimage.sh --install-deps --install
```

Close any old BuffloBrowser window before launching the new build.
Version is at the bottom-right (`bufflobrowser-v16 · v0.16.0 · Chromium …`),
in the tab strip, and in Settings. English by default; Korean in the
top-right language button.

---

# BuffloBrowser (한국어)

탭·OneTab·세션·실드·개인 창이 있는 리눅스 브라우저입니다.
**v15부터 Chromium(Electron) 엔진입니다.**

## v16 (0.16.0) — 다운로드가 실제 다운로드 폴더에 저장됩니다

- **다운로드 위치 수정.** XDG 다운로드 폴더 설정이 없으면 Electron이
  홈 폴더를 다운로드 폴더로 알려줘서 v15 파일이 `~/`에 떨어져
  안 받은 것처럼 보였습니다. v16은 설정한 폴더 → 
  `~/.config/user-dirs.dirs` → 기존 `~/다운로드`/`~/Downloads`
  순서로 실제 폴더를 찾습니다.
- **다운로드 목록**: 도구줄 ⬇ 버튼에서 진행률과 완료 파일을 보고
  열기/폴더에서 보기가 됩니다. 알림을 누르면 목록이 열리고,
  링크 우클릭 "링크 저장"이 생겼으며, 새 창으로 열리는 다운로드
  링크가 남기던 빈 탭은 스스로 닫힙니다.
- **주소 자동완성**: 주소창에 입력하거나 빈 주소창을 누르면
  히스토리·북마크 후보가 뜹니다. 방향키+Enter, Tab은 호스트 완성,
  Esc는 닫기입니다. 새 탭 검색칸도 같은 후보를 씁니다.
- **Chromium 버전 표시**: 탭 줄에 `v0.16.0 · Chromium 134`로
  나오고, 마우스를 올리거나 설정에서 전체 Chromium/Electron/Node
  버전을 봅니다. 기본 사용자 에이전트도 실제 엔진 버전에 맞췄습니다.
- **다운로드 설정**(⚙ 설정): 다운로드 폴더 선택/기본값/열기,
  파일마다 저장 위치 묻기.
- **한 개만 실행**: 다시 실행하면 기존 창이 앞으로 오고 전달된
  주소가 새 탭으로 열립니다.

빌드 / 실행:

```bash
unzip bufflobrowser-261220-v16.zip
cd bufflobrowser
./build-appimage.sh --install-deps --install
```

새 빌드를 실행하기 전에 옛 BuffloBrowser 창을 닫으세요.
버전은 오른쪽 아래(`bufflobrowser-v16 · v0.16.0 · Chromium …`), 탭 줄,
설정에 나옵니다.

---

# BuffloBrowser (한국어)

탭·OneTab·세션·실드·개인 창이 있는 리눅스 브라우저입니다.
**v15에서 엔진을 Chromium(Electron)으로 바꿨습니다.**

## v15 (0.15.0) — Chromium 엔진, 다운로드 수정

- **엔진: WebKitGTK → Chromium.** v14 이하는 Tauri + 시스템 WebKitGTK였고,
  다운로드 핸들러가 없어 다운로드가 조용히 안 됐고 무거운 페이지 로딩이
  느렸습니다. v15는 화면·설정·새 탭과 기능은 그대로 두고 Chromium으로
  렌더링해서 사이트·영상·다운로드가 크롬처럼 동작합니다.
- **다운로드 됩니다**: 다운로드 폴더(XDG)에 저장되고, 같은 이름은
  `이름 (1).확장자`로 피하며, 도구줄에 다운로드 중/완료/실패 알림이
  뜹니다. 우클릭 이미지/페이지 저장, ☰ 메뉴 다운로드 폴더 열기도 됩니다.
  북마크 내보내기도 같은 경로로 저장되고 저장 위치를 알려줍니다.
- **실드가 네트워크 수준**이 됐습니다(Chromium `webRequest`). 막은
  광고/추적 요청은 아예 불러오지 않습니다. 사용자 차단·허용 목록,
  광고 요소 숨기기, 요소 선택도 그대로입니다.
- **껍데기가 가벼워졌습니다**: 2.5초 실드 조회 + 3초 전체 새로고침 폴링을
  없애고, 같은 탭 목록 재렌더를 건너뛰고, 파비콘은 지연/캐시하며,
  숨은 탭은 백그라운드 제한을 받고 보이는 탭만 크기를 바꿉니다.
- **v14에서 유지**: BuffloZip v25 아이콘·폰트 사이즈, 마우스오버 툴팁,
  메뉴 앞 프로그램 이름 없음, 탭/OneTab/세션/고정/휴면, 북마크
  드롭다운, 개인 창(메모리 프로필), 단축키, 카페 카라멜 기본 테마.
- **솔직한 대가**: AppImage에 Chromium이 들어가 약 150–250MB가 되고,
  Electron 보안 업데이트가 나오면 다시 빌드해야 합니다. DRM 영상
  (넷플릭스 등)은 Widevine 라이선스가 없어 여전히 안 될 수 있습니다.
  v14 WebKit 데이터(북마크·설정)는 자동 이전되지 않으니, v14에서
  북마크 HTML로 내보내 여기서 가져오세요. 그래픽 드라이버가 말썽이면
  `BUFFLO_DISABLE_GPU=1`로 GPU 가속을 끌 수 있습니다.

## 빌드 / 실행

```bash
unzip bufflobrowser-261220-v16.zip
cd bufflobrowser
./build-appimage.sh --install-deps --install
```

패키징 없이 빠른 테스트는 `./build-fast.sh`입니다(Node.js 20+ / npm 필요).
버전은 오른쪽 아래(`bufflobrowser-v16 · v0.16.0`), 탭 줄, 개인 창
도구줄에 표시됩니다. 기본 영어, 오른쪽 위 버튼으로 한국어 전환.
