# ROADMAP

記錄未來規劃、待辦、研究及暫緩事項，不代表已承諾時程。隨開發進程即時滾動更新，調整優先順序與剩餘需求，主動淘汰已完成、失效或被取代的事項；歷史由 Git 保存。開始實作時標記已啟動，當前階段與交接資訊以 [NOTE.md](NOTE.md) 為準。維護方式見 [Development workflow](docs/development-workflow.md)。

## Planned

### P13 Productization（本機開發結案，PASS_LOCAL）

- [x] P13.0–P13.7 Linux arm64 本機產品化開發及隔離驗收、封裝／鎖檔演練完成。2026-12-23 已審查、提交並推送 Terminal Toolkit `e68719a`（main）、Tunnel Client `a4ea7ad`（master），遠端 SHA 核對一致。完整結果、證據及限制見 [P13 本機驗收與交付門檻](docs/p13-local-acceptance.md)；原始缺口分析見 [P13.0](docs/p13-productization-gap-analysis.md)。
- **2026-12-24：本機階段結案，回歸既有主線功能開發。** 正式發行、外部平台和完整服務驗收併入下列 Release Readiness，不阻塞與其無關的主線開發；不將待驗收視為 PASS。Production NO-GO。

### MVP Release Readiness（已啟動；承接 P12／P13 外部交付門檻）

- [ ] 正式 P13 候選：核准版本、固定乾淨來源、配套產物及 SPDX SBOM、鎖檔封裝、完整來源與產物校驗；正式 ZIP／離線安裝、簽署待驗收。舊歷史雜湊差異與 Toolkit 舊版來源證據缺口保留。
- [ ] P12.5 遠端 CI：補齊未完成的 Toolkit macOS 與 Tunnel Build binaries 驗收，核對支援平台（含 macOS／Windows 原生）、實際安裝及設定遷移。queued／skipped／deferred 不算 PASS。
- [ ] P12.6／P13 實際產品環境：正式服務管理器、跨程序設定及診斷、GUI、Hosted Control Plane、真實 tunnel、升降版／受保護回退／執行中作業遷移依各自驗收及授權門檻另案進行。
- [ ] 真實發行與部署仍須獨立核准；本機結案不等於正式候選、發行或 Production GO。

- [x] P9 提交及乾淨候選產物建置已由 P12.4 完成；後續發行仍需獨立授權。
- [ ] 🔴 取得限定 Preview 的明確風險決策，或等待 Sandbox / Zod 與通知相依修復。2 High、2 Moderate 尚未解除。
- [ ] 確認 GitHub preview-release 環境保護、既有標籤與草稿流程。Toolkit 0.7.1-preview.4、Tunnel Client 0.0.24-preview.2 為候選版本。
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

- [ ] Unified execute()：部署後驗證 serverInfo、白名單及預設 runtime；macOS、Windows 原生、MSYS2（Windows npm／Pacman npm）、Termux 實機驗證 discovery 與啟動策略。Linux 自動化回歸與平台 fixture 已通過，詳見 NOTE。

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
- 區分協定規範與觀察：MCP 初始化是一般操作前的必要流程；ChatGPT 的快取、Session 生命週期與 instructions 使用方式尚待實測，不應視為已確認的實作保證。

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
