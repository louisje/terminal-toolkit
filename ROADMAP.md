# ROADMAP

記錄未來規劃、待辦、研究及暫緩事項，不代表已承諾時程。隨開發進程即時滾動更新，調整優先順序與剩餘需求，主動淘汰已完成、失效或被取代的事項；歷史由 Git 保存。開始實作時標記已啟動，當前階段與交接資訊以 [NOTE.md](NOTE.md) 為準。維護方式見 [Development workflow](docs/development-workflow.md)。

## Planned

### P13 Productization（進行中）

P13.0 已完成兩專案缺口分析。既有 Preview 建置、來源驗證及隔離升降版驗收沿用，Production 維持 NO-GO。逐階段範圍與驗收條件見 [P13.0 缺口分析](docs/p13-productization-gap-analysis.md)。

- [x] P13.1 安裝入口與平台依賴預檢（2026-12-23 Linux arm64 隔離驗收通過）；乾淨安裝、錯誤產物／平台拒絕、重跑不覆寫；其他平台、正式安裝及遠端 CI 仍待驗收。
- [x] P13.2 設定對接、有效值來源及相容遷移（2026-12-23 合成設定隔離驗收通過）；真實使用者設定遷移、跨程序同步寫入及跨平台仍待驗收。
- [x] P13.3 服務管理責任及隔離啟停／恢復（2026-12-23 Linux arm64 專項通過）；正式服務管理器、跨平台及完整產品環境仍待驗收。
- [x] P13.4 離線診斷及關聯摘要（2026-12-23 Linux arm64 合成專項通過）；真實端到端關聯、自動 request/execution 對應及跨平台待驗收。
- [x] P13.5 隔離版本切換與失敗復原演練（2026-12-23 Linux arm64 專項通過）；Toolkit 舊版 clean-commit 來源證據缺失、正式授權回退及跨平台仍待驗收，普通回退預檢正確拒絕舊版。
- [x] P13.6 首次使用與修復（2026-12-23 Linux arm64 隔離驗收通過）；[快速入門與修復](docs/p13-first-use.md)，真實 GUI/Hosted Control Plane/正式 tunnel 與跨平台仍待驗收。
- [x] P13.7 Linux arm64 隔離整合功能及當前 Tunnel 固定來源獨立建置 PASS_LOCAL（2026-12-23）。[本機驗收及交付門檻](docs/p13-local-acceptance.md)：舊跨階段雜湊原因仍未查明；新 P13 候選、正式產品、跨平台、CI、回退等門檻待驗收，Production NO-GO。
- [x] P13 本機封裝準備及鎖檔演練（22:25）：Toolkit WIP 本機封裝／鎖檔安裝通過；Tunnel 既有建置輸入及版本校驗通過。正式候選仍待核准乾淨來源、版本與配套產物、正式封裝驗收。


- [ ] P12.6: operational acceptance passed in isolation. Real service activation and rollback remain separate release decisions. Production NO-GO.


- [ ] P12.5: remote CI acceptance DEFERRED. Finish queued Toolkit macOS jobs and obtain a Tunnel Build binaries result when CI capacity is available. Review remaining release risks before publication; Production NO-GO.


### MVP Release Readiness（已啟動）

- [x] P9 提交及乾淨候選產物建置已由 P12.4 完成；後續發行仍需獨立授權。
- [ ] 🔴 取得限定 Preview 的明確風險決策，或等待 Sandbox / Zod 與通知相依修復。2 High、2 Moderate 尚未解除。
- [ ] 確認 GitHub preview-release 環境保護、既有標籤與草稿流程。Toolkit 0.7.1-preview.4、Tunnel Client 0.0.24-preview.2 為候選版本。
- [ ] 另行授權推送、建立標籤及發行。跨平台原生與正式環境門檻仍待驗收，Production NO-GO。

### Deadline propagation（已啟動）

- [ ] 部署後驗證實際上游期限、60 秒預設等待對請求堵塞的影響，以及系統時鐘變動；共用期限接線、Runtime／Filesystem 動態等待及四種 MCP 模式的自動化驗證已完成。契約見 [Deadline propagation](docs/deadline-propagation-design.md)，進度見 NOTE。

### Conversation working memory

- [ ] 投胎／重生（已啟動）：暫態單一記憶、今生讀寫／上輩子唯讀；自動化驗收已完成，待正式環境驗收。持久化暫緩。

- [ ] 正式環境驗證 standard MCP / Codemode 對話隔離、重新連線與對話分支；目前實作進度見 NOTE，契約見 [working memory](docs/working-memory.md)。

### Skills 探索分頁

- [ ] 為 `searchSkills()`、`describeSkill()` 設計分頁及容量控制；保留完整 metadata、穩定排序、過濾與逐頁取得能力，處理多位元組文字、單筆過大及邊界值。現行輸出策略見 [Output policy](docs/output-policy.md)。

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
