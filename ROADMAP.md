# ROADMAP

記錄未來規劃、待辦、研究及暫緩事項，不代表已承諾時程。隨開發進程即時滾動更新，調整優先順序與剩餘需求，主動淘汰已完成、失效或被取代的事項；歷史由 Git 保存。開始實作時標記已啟動，當前階段與交接資訊以 [NOTE.md](NOTE.md) 為準。維護方式見 [Development workflow](docs/development-workflow.md)。

## Planned

### Personal Production (Louis approved 2026-12-26 19:20)
- [x] PP-0 Windows Git direct-install runner resolution and offline diagnose, isolated native MCP regression + npm pack artifact inspection PASS.
  - [x] Fresh GitHub bunx candidate and actual live routed MCP execute verified 2026-12-26 20:30 (2d140bc, multiplexed; interactive Socket Server). Standalone SYSTEM service lifecycle verified 2026-12-27 with 67cc531; low-privilege service identity deferred.
- [ ] PP-1 security/dependency review and parent-child credentials isolation; least-privilege service identity.
- [ ] PP-2 representative real MCP lifecycle, long/short request, cancellation, reconnect and context isolation.
  - [x] Isolated Windows runner diagnostics and strict status enum; correct MSYS2 baseline/candidate cancellation fixture PASS. Actual intermittent status/ready-deadline error root cause unknown; diagnostic bundle deployed, no recurrence in limited ordinary calls; opt-in diagnostic attribution and sustained reliability remain pending.
  - [x] Representative Windows standalone service stop/start/reconnect, harmless execute, and actual cross-dialogue overlap (3.1415ms short dispatcher response during 18.041s long request).
- [ ] PP-3 pinned source/lock/artifact, isolated install and rollback; practical diagnostics. Personal Production acceptance is closure. Public Release/signing/unused Hosted Control Plane and deferred platforms/CI are optional follow-on, not PASS; no independent release mandatory.
  - [x] Manual isolated Windows package staging old/new/old, actual packaged headless MCP execution and clean exit; distinct bundle SHA, rollback preserves old bundle.
  - [x] Actual new GitHub bunx bundle (67cc531) verified by SHA; independent standalone SYSTEM service normal MCP execution and restart/reconnect PASS.
  - [ ] Fresh exact-pin independent dependency installation, actual service rollback, low-privilege account/credential provisioning, full context/cancellation/deadline and sustained reliability remain deferred/follow-ons. No automatic installer claim.

### S — Release signing and trust
- [x] S0 盤點完成；依 Louis 最新要求採 GitHub OIDC keyless＋人工核准，不額外管理私鑰：[Release signing and trust policy](docs/release-signing-trust-design.md)。
- [ ] S1 本機 synthetic fixture policy/schema、既有 verifier binding、拒絕錯 identity/digest/subject/unknown/revoked/replayed key；不修改正式預設。
- [ ] S2 核准 fork provenance policy 與 Toolkit release-sidecar 安裝前驗證；正式 CI 待配額回復及核准。
- [ ] S3（OPTIONAL_DEFERRED、非 PASS）獨立離線 release signer/root ceremony 暫不採用；目前只驗 GitHub keyless 信任材料及核准流程。
- [ ] S4 可信 native 產物安裝、升降版／復原，S5 Hosted Control Plane、正式部署/Production gates。

### MCP forwarding mode observability（本機實作與串接驗收通過）

- [x] 由 Tunnel Client 在 Legacy 實體 initialize 傳遞當前 STDIO router 實際生效的 `serialized` / `multiplexed` 模式（以命名空間隔離，非未生效的 YAML 值、不用環境變數）。Terminal Toolkit `systemInfo()` 從當前請求／連線 context 回報該模式；缺少上游 hint、非 STDIO 或未知值時回報 `unknown`，不得推測。`modeSource` 明確標示 initialize-metadata、request-metadata（舊版 fallback）或 unavailable；診斷 hint 不構成授權、認證或防偽保證。多路連線及共用 Server 不得互相污染；避免覆寫或延長既有 deadline，不記錄憑證或原始請求內容。
- [x] Windows 本機驗收：Tunnel 真實 STDIO 選擇 default/serialized/multiplexed；Toolkit standard/CodeMode（direct/shared proxy）並行隔離、缺少／未知值及 deadline 單元；兩案實際串接 end-to-end 4/4 PASS（兩種模式 × standard/codemode）。
- [ ] 其餘驗收：真實部署後的長短請求／重連、跨平台及完整 Windows 回歸；不重啟現行服務，未通過項維持 DEFERRED。

### MM — Modern MCP 2026-07-28（設計階段，尚未啟動實作）

- [ ] MM0 SDK／規格固定與雙協定可行性；MM1 共用 adapter 與 Legacy parity。
- [ ] MM2 Stateless discovery／tools；MM3 Socket／CodeMode／Identity／Forwarding mode 隔離。
- [ ] MM4 Cache／Guidance／通知契約；MM5 Tunnel 跨專案 E2E。
- [ ] MM6 完整回歸及平台／真實 Client 驗收；MM7 Opt-in Preview／Rollback／Release。
- 詳見 [Modern MCP migration design](docs/modern-mcp-design.md)。不因 discovery 成功即宣稱完整支援；不移除 Legacy fallback。

### W Windows AMD64 / MSYS2 原生驗收（已啟動）

- [x] W1 原生工具鏈、CLI/Runtime、搜尋與 VFS、Windows build/回歸本機通過。Toolkit package-bound native npm 278 tests／268 PASS／10 existing SKIP／0 FAIL；Tunnel native Go 64 test packages PASS／13 no tests／0 FAIL，保存原先失敗證據。見 NOTE。
  - [x] W1-J1：Louis 核准的 Windows Go companion runner（[設計及接受條件](docs/windows-job-runner-design.md)），先 suspended create/Job assign/resume、不可 breakaway、kill-on-close 和樹/handle 空集合合成證明；assignment 失敗須在命令未執行前 fail closed。
    - [x] 原生 source/ownership PoC 及私有 pipe endpoint 原生 14/14 PASS；此僅 native runner acceptance，不等於 Toolkit manager 整合或交付。
  - [x] W1-J2：隔離 control channel、stdin/stdout/stderr、exit code、取消／parent EOF／正常及異常結束；Tree-empty + collectors settle 才宣告成功，未確認按 failed/truncated 回報，不回退不受控 spawn。
  - [x] W1-J3：Windows execution manager 與 Go runner protocol lifecycle 已通過 W1 test-gated 及 W2 package-bound 完整原生回歸（278 tests／268 PASS／10 SKIP／0 FAIL）；正式發行仍待其他門檻。
  - [ ] W1-J4（USER_DEFERRED，非 Production blocker）：本輪 Go-only，保留共用 Windows Job Object backend contract 及未來 Toolkit profile 選擇設計（`go-companion` 預設、`node-addon` 待辦）。不宣稱後端可用或已驗；實作及 Node/Bun ABI、架構、載入、取消/輸出驗收另行進行，不靜默退回非受控 spawn。
- [x] W2 完整 Windows AMD64 回歸與原生三類 Tunnel 產物（full、runtime、runtime-cloudflared）及 Toolkit MCP 相容性；Toolkit 預建 Windows companion runner 隨候選交付（不要求終端使用者 Go），驗證 artifact 架構、版本、SHA、SBOM、離線建置/安裝及 missing/incompatible runner fail-closed；保留具名 SKIP 及未支援項。Toolkit AMD64 預建 runner、重建 SHA、package-bound missing/tamper rejection、offline install、production-mode MCP smoke、完整 regression 278/268/10/0 已本機驗收；Tunnel 三類原生 stage、companion/NOTICE/license/SPDX 及隔離 smoke 同樣本機通過；下一步 W3 隔離生命週期與升降版，不等同正式發行驗收。
- [x] W3 scoped 本機隔離：Toolkit production stdio 2/2、Tunnel profile init/list/refusal、offline doctor/設定保存與 synthetic preview staging gate 通過。
  - [ ] W3 外部待驗：Windows named-pipe status 尚未實作；原生 WinSW/SCM 需專用測試環境與核准權限，真正 native upgrade/rollback 缺可信舊版產物；DEFERRED 非 PASS，不得動現有正式服務。
- [x] W4 Windows AMD64 scoped LOCAL-GO，證據、缺口與 Git 收尾完成；完整 Production 仍 NO-GO。Louis 2026-12-25 23:54–23:59 明確指定 macOS、Windows ARM64、正式遠端 CI 為 USER_DEFERRED 待辦（未驗收、非 PASS），不阻礙本輪結案或 Production 判定；其餘 Production 門檻維持。macOS 待適合實機；正式 CI／Windows ARM64 待 Louis 確認 GitHub Actions 配額恢復後再驗證，不提前觸發。GitHub 官方標準 hosted runners 已提供 `windows-11-arm`／`windows-11-vs2026-arm`（公開／私人 repo 均列出），待確認 repo runner 可用性、原生 Go/Node/產物架構及適用測試，不能以 x64 模擬宣稱 ARM64 PASS。https://docs.github.com/en/actions/reference/runners/github-hosted-runners 。2027-01-01 配額重置後提醒 Louis，確認可用再執行 GitHub runner 原生驗收（macOS／Windows ARM64／正式 CI）。獨立正式 signer/trust、Hosted Control Plane 與正式發行仍各自待驗、另行核准。Production NO-GO。

### P13 Productization（本機開發結案，PASS_LOCAL）

- [x] P13.0–P13.7 Linux arm64 本機產品化開發及隔離驗收、封裝／鎖檔演練完成。2026-12-23 已審查、提交並推送 Terminal Toolkit `e68719a`（main）、Tunnel Client `a4ea7ad`（master），遠端 SHA 核對一致。完整結果、證據及限制見 [P13 本機驗收與交付門檻](docs/p13-local-acceptance.md)；原始缺口分析見 [P13.0](docs/p13-productization-gap-analysis.md)。
- **2026-12-24：本機階段結案，回歸既有主線功能開發。** 正式發行、外部平台和完整服務驗收併入下列 Release Readiness，不阻塞與其無關的主線開發；不將待驗收視為 PASS。Production NO-GO。

### MVP Release Readiness（已啟動；承接 P12／P13 外部交付門檻）

- [ ] 正式候選仍未核准。Toolkit 0.7.1-preview.5（source `16659eb6c0c4c41b88593129c98bb998386906a3`）及 Tunnel 0.0.24-preview.3（source `20daec98fee207da3c842d3dece07eb7cf2df874`）本機 build/install/provenance/SHA/離線 smoke PASS；payload SPDX inventory hash 核對 PASS。Toolkit `check-preview-readiness.sh` exit 0 只驗 Preview artifact/provenance，repo 無 release-sidecar verifier。Tunnel unsigned release-shaped client staging 已用候選 binary SHA `8a96ae1937385243dbcad0a59fe04382a2c627a8629e2597e5a805a7f1e3c39a`、source LICENSE/NOTICE/cloudflared manifest、官方 artifact license report builder 及既有 L6 cloudflared pin 建置；cloudflared 2026.10.2/release commit `002a5ccaf75a4e612bfa451063c1d82a2d13336b`/module sum/manifest/hash 相符，但 binary provenance project HEAD 是舊版 `e84eeb7` 且未簽署。官方 client SBOM positive exit 0，隔離 binary mutation negative exit 1（SHA mismatch）；SBOM `/tmp/tunnel-client-0.0.24-preview.3-linux-arm64.spdx.json` SHA `1fbdc1efdf5d66cce93e1c2bed3ca879753328bc30bab5ccd7bf0df5716c8358`。官方 Tunnel `preview_transition_test.py` 的 OLD/NEW/TOOLKIT source 與 PINS 常數仍是 P12 值，但 `select()` 硬編碼 Toolkit `.3/.5`、Tunnel `.1/.3` 標籤，與來源／hash pins 不一致；現有 Tunnel `.2`、Toolkit `.4` hash 符合 PINS["new"]，候選 `.3/.5` 不符。fixture 未執行。既有 pointer-only rehearsal `/tmp/p15-version-transition/result.json` SHA `398acf33c45834c43f45853aa03558ac724e91642b40bf5f57edcfdfc127eb7f` 不代表 service/config migration。正式 archive provenance、signer/trust、CI、其餘平台、外部服務仍 DEFERRED；Production NO-GO。Evidence index `/tmp/p15-local-candidate-evidence.json` SHA `22e53a91d83b234953c1395e96b8717aaeebc797561dd152ee877766d2f78164`.
- [ ] P12.5 遠端 CI：補齊未完成的 Toolkit macOS 與 Tunnel Build binaries 驗收，核對支援平台（含 macOS／Windows 原生）、實際安裝及設定遷移。queued／skipped／deferred 不算 PASS。
- [ ] P12.6／P13 實際產品環境：正式服務管理器、跨程序設定及診斷、GUI、Hosted Control Plane、真實 tunnel、升降版／受保護回退／執行中作業遷移依各自驗收及授權門檻另案進行。
- [ ] 真實發行與部署仍須獨立核准；本機結案不等於正式候選、發行或 Production GO。

- [x] P9 提交及乾淨候選產物建置已由 P12.4 完成；後續發行仍需獨立授權。
- [ ] 🔴 取得限定 Preview 的明確風險決策，或等待 Sandbox / Zod 與通知相依修復。2 High、2 Moderate 尚未解除。
- [ ] 確認 GitHub preview-release 環境保護、既有標籤與草稿流程。P12 歷史版本為 Toolkit 0.7.1-preview.4、Tunnel Client 0.0.24-preview.2；本機候選提案為 Toolkit 0.7.1-preview.5、Tunnel Client 0.0.24-preview.3，尚未建立 tag 或正式發行。
- [ ] 另行授權推送、建立標籤及發行。跨平台原生與正式環境門檻仍待驗收，Production NO-GO。

### Deadline propagation（已啟動）

- [ ] 部署後驗證實際上游期限、60 秒預設等待對請求堵塞的影響，以及系統時鐘變動；共用期限接線、Runtime／Filesystem 動態等待及四種 MCP 模式的自動化驗證已完成。契約見 [Deadline propagation](docs/deadline-propagation-design.md)，進度見 NOTE。

### Conversation working memory

- [ ] 投胎／重生（已啟動）：暫態單一記憶、今生讀寫／上輩子唯讀；自動化驗收已完成，待正式環境驗收。持久化暫緩。

- [ ] 正式環境驗證 standard MCP / Codemode 對話隔離、重新連線與對話分支；目前實作進度見 NOTE，契約見 [working memory](docs/working-memory.md)。

### Skills 探索分頁（本機開發結案，PASS_LOCAL）

- [x] 2026-12-24：`searchSkills()` 新增 `pageSize`（1–100）與 `offset`，舊 `limit` 相容；頁面 12 KiB、單筆 metadata 4 KiB UTF-8 限制，超大項目列 `omitted`；`searchSkills()`／`describeSkill()` 均套用既有 16 KiB 輸出保護。維持既有 metadata 範圍、排序及過濾。公開 MCP 專項及輸出限制 7/7、build、diff check 通過；本機實際資料三筆（一頁），合成 fixture 驗證多頁遍歷及邊界。01:54 收尾核對 omitted offset 推進、無重複、頁尾終止與舊參數相容；相關公開介面回歸 7 項 exit 0。
- [x] 2026-12-24 03:14：已提交並正常推送 `3f08d153` 至 `origin/main`，遠端 SHA 一致、工作樹乾淨。
- [ ] 完整回歸、其他平台與真實大量 Skills 目錄相容性待驗。現行輸出策略見 [Output policy](docs/output-policy.md)。

### 非阻塞式 MCP 產品化（已啟動）

產品化總覽（2026-12-24；兩案共同維護，以下以驗收範圍區分，不以單一百分比估算）：

| 階段 | 內容 | 狀態 |
| --- | --- | --- |
| M0–M5 / L1–L5 | 基礎行為、生命週期、相容性及本機資源邊界驗收 | PASS_LOCAL；部分舊版協商與 SDK/部署資源門檻保留 |
| L6 / L7 | 來源及產物可靠性、各平台建置證據、隔離回復 | 本機分階段驗收；個別離線建置及跨平台、正式回退仍待 |
| M6 / P12 | 本機通知、Preview 及跨對話驗收 | P12 跨對話使用者確認 PASS；P12.5 遠端 CI、Hosted 通知及服務驗收待辦 |
| P13.0–P13.7 | 缺口盤點、安裝、設定遷移、服務生命週期、診斷、升降版、首次使用、產品驗收 | PASS_LOCAL；P13 本機結案並回主線 |
| 主線產品品質 | Skills 分頁、既有診斷、CLI 相容性 | 本機專項 PASS；完整回歸及真實跨平台介面仍待 |
| MVP Release Readiness | 正式候選來源、鎖檔/封裝、SBOM、簽署、CI 與真實產品驗收 | OPEN；正式上線尚未核准，Production NO-GO |

使用文件：[首次使用、非阻塞式狀態判定與修復](docs/p13-first-use.md)。2026-12-24 已補充本機狀態解讀、逾時/取消、不確定結果與診斷遮蔽說明，完整本機回歸入口已執行：Toolkit 261 PASS／2 SKIP／0 FAIL（263 項，exit 0），Tunnel Go 全套及本機 E2E exit 0。Toolkit 兩項 SKIP 的名稱/條件待核對，不計 PASS。

下一步順序：本機完整回歸與使用文件 → 固定候選及產物證據 → 支援平台原生安裝/遷移、CI 與實際產品環境驗收 → 風險審查與獨立發行核准。已通過的 P12/P13 不重複；保留序列化預設、現行權限、隔離及安全邊界。

- [x] 沿用 P12 Preview 跨對話驗收（2026-12-23 使用者確認通過）及 P13 本機產品化證據，不重複已驗項目。
- [x] 2026-12-24 03:17：既有 Toolkit diagnose 離線摘要六種狀態，下一步提示與敏感欄位遮蔽及輸出保護驗收通過；相關 Skills、輸出限制、diagnose、watchdog、socket lifecycle 14/14、build、diff check PASS。未發現可重現缺陷，沒有新增程式改動。
- [x] 2026-12-24 03:22：既有正常 Skills MCP、分頁、輸出限制、diagnose、設定遷移及 socket lifecycle 本機相容性回歸 exit 0；未發現需修正缺陷。配套 Tunnel `go test ./cmd/client -count=1` 本機 CLI package exit 0。
- [x] 2026-12-24 07:25：Linux ARM64 全套本機 `npm test` exit 0，263 項中 261 PASS／2 SKIP／0 FAIL。Node v22.23.5；HEAD `e3950f2`。既有 diagnose/help 核對，無新程式修改。
- [ ] 07:27 唯讀檢查既有報告 `/tmp/terminal-toolkit-full-test.log` 僅記 SKIP 總數，無逐項名稱；測試定義存在原有 POSIX/PATH 條件，但無法將本次兩項精確對應，不能算 PASS。無變更 skip policy 或 timeout；後續可補報告可觀測性。跨平台、實際使用者介面及其他產品環境驗收仍待，本機測試不等於正式環境驗收。
- [ ] 正式候選、真實服務與跨平台驗收沿用 Release Readiness 門檻；Production NO-GO。

## Backlog

### 搜尋工具 Windows 跨平台驗證

- [ ] 在 Windows（含 MSYS2）實機驗證 `list()`、`grep()`、`find()` 的 timeout、部分結果、AbortSignal、rg/fd 子程序終止與資源回收、路徑及輸出相容性；補齊目前 POSIX 專用子程序測試在 Windows 的對應測試。

### VFS 後續驗收與擴充

- [ ] 正式環境驗收多檔 memory workspace、其他虛擬 Provider 與跨對話隔離；自動化驗證見 NOTE，契約見 [VFS 設計](docs/vfs-design.md)。
- [ ] 實機驗證實體 removeFile/moveFile（Linux、Windows/MSYS2、Termux）；評估是否需要實體目錄移動、跨檔案系統及遞迴刪除，目前刻意不支援。

### Runtime 跨平台驗證

- [ ] Unified execute()：部署後透過 systemInfo() 驗證白名單及預設 runtime；macOS、Windows 原生、MSYS2（Windows npm／Pacman npm）、Termux 實機驗證 discovery 與啟動策略。Linux 自動化回歸與平台 fixture 已通過，詳見 NOTE。

- [ ] Linux、Windows/MSYS2、Termux 實機程序樹終止、檔案權限及異常退出行為。

### Codemode 大型輸出

- [ ] 研究 Codemode text() 超限解方，避免 read(result://...) 再產生 result:// 的循環；現行策略見 [輸出策略](docs/output-policy.md)。

## Research

### Runtime / Python 後續擴充

- [ ] 執行環境設定與可觀測性：Python executable、工作目錄、環境變數、虛擬環境探測及結構化執行結果。
- [ ] 結構化結果與大型輸出：JSON、表格、圖片、檔案及 VFS 整合。
- [ ] Persistent Python Runtime：研究對話隔離、常駐 interpreter、生命週期、序列化及資源上限；先驗證可靠的對話識別。
- [ ] 研究 CPU、記憶體及網路資源限制。
- [ ] 研究外部 Runtime 與 Codemode 的共用生命週期管理及其他語言 Runtime；維持 execute() 統一入口。
- [ ] Node.js Runtime 在 Windows/MSYS2、Termux 實機驗收（PATH 偵測、stdin 執行及取消）。

### Codemode 探索與持續狀態

- [ ] P2：工具數量增加或搜尋品質不足時，評估將 `searchTools()` 的字串比對升級為 BM25；目前非必要。
- [ ] 研究依 ChatGPT 對話識別保留 Codemode QuickJS 全域狀態：先驗證 `RequestContext`／MCP `_meta` 能否穩定區分同一對話的多次 `tools/call`，以及 `@earendil-works/pi-codemode` 是否支援重複 `execute()` 並保留 JavaScript Context。若可行，評估以識別雜湊隔離每個對話的 Sandbox、同一對話呼叫序列化、閒置逾時回收、錯誤／取消時重建；無法可靠識別時維持每次獨立 Sandbox。此項僅供研究，暫不改變現行 `--codemode` 行為。

### MCP Skills 相容性

- [ ] 持續驗證 AI Client 對原生 MCP Skills Extension 的支援；若可用，評估停用現有選用的探索相容層，避免重複介面。

### ChatGPT MCP 初始化、工具快取與指示傳遞

- [ ] 驗證 ChatGPT 手動 Refresh Plugin 時是否呼叫 `tools/list` 並快取工具定義，以及後續新對話、同一對話多次工具呼叫時是否重新請求；以 Tunnel Client 的 MCP JSON-RPC Trace 比對 `initialize`、`notifications/initialized`、`tools/list`、`tools/call` 與連線識別。
- [ ] 比較 `tools/list` 工具 `description` 的指示效果：手動 Refresh Plugin 後於新舊對話測試固定識別字串，與 initialize.instructions 結果對照。
- [ ] 後續評估在 `codemode()` 回傳探索提示／版本或狀態摘要，並以實際工具呼叫統計驗證 Agent 是否使用；避免每次輸出大量固定指示。
- [ ] 研究 `tools/list` 動態揭露的可行性：ChatGPT 可能只在 Plugin 更新時快取工具定義，執行階段即使重複 `initialize` 也未必重新取得工具清單；驗證 `notifications/tools/list_changed` 的支援情況後，再決定是否採用動態清單或固定入口搭配 Codemode `searchTools()` 等執行期探索機制。
- 區分協定規範與觀察：Legacy MCP 初始化是一般操作前的必要流程；Modern MCP 2026-07-28 不依賴初始化；ChatGPT 的快取、Session 生命週期與 instructions 使用方式尚待實測，不應視為已確認的實作保證。

已完成的實驗結論見 [MCP 實驗紀錄](docs/mcp-experiments.md)。

### MCP Response Deadline

- [ ] 補強各工具協作式取消、寫入原子性及重試冪等性；保護 Primary Session。
- [ ] 研究工具執行成功與回覆交付成功的獨立觀測及統計。
- [ ] 在 Client 支援情況改變時重驗 MCP cancellation 端對端行為。

現行策略見 [Request deadline strategy](docs/request-deadline-design.md)。

## Deferred

### MCP Events

- [ ] 待 ChatGPT MCP Events 功能更新再重測端對端投遞。
- 維持實驗開關，不預設啟用；暫不擴充事件種類、重試機制或修改 Payload。

既有實驗能力及驗證結果見 [MCP 實驗紀錄](docs/mcp-experiments.md)。
