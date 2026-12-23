# NOTE

記錄正在進行及最近完成的開發事項，供進度掌握與接續開發之用。隨開發進程即時滾動更新，主動淘汰過時資訊，不作永久流水帳；歷史由 Git 保存。未來規劃見 [ROADMAP.md](ROADMAP.md)，維護方式見 [Development workflow](docs/development-workflow.md)。

## In Progress

- P12.6 Preview Operational Readiness: isolated operational smoke passed. Toolkit private socket startup, MCP initialization, tool listing and execute passed. Local Tunnel proxy loaded synthetic profiles, reported readiness and forwarded MCP for previous → current → previous pairs. No production activation was performed. Evidence [SHA256SUMS](docs/evidence/p12-6/SHA256SUMS); see [operations](docs/preview-operations.md). Remote CI remains DEFERRED. Production NO-GO.


- P12.5 Preview Release Readiness: remote CI acceptance DEFERRED. The last Toolkit CI #134 snapshot had 6 successful jobs and 4 queued macOS jobs (build/test, Node 22/24). Tunnel release #54 and its seven jobs were skipped; no Build binaries run was observed for ea54db0. Skipped and queued remain unverified. Local read-only artifact preflight and incorrect-source rejection passed for the P12.4 clean artifacts. Evidence [SHA256SUMS](docs/evidence/p12-5/SHA256SUMS). No new CI, publication or service changes. Production NO-GO.


- P12.4 clean Preview build and isolated acceptance passed. Toolkit source 0631ca025842216dc4449a57ae179b0a5b7d2d29 (0.7.1-preview.4), Tunnel source beed5fdeb896c97df180ee9edb9b7299816edd1d (0.0.24-preview.2). Build, provenance and checksum verification passed. Isolated version switching and rollback passed; Toolkit stdio initialize and tools/list passed for preview.3 and preview.4. The legacy Toolkit preview.3 baseline has historical checksum evidence only. Tunnel runtime smoke covers version reporting. Evidence [SHA256SUMS](docs/evidence/p12-4/SHA256SUMS). No activation or publication. Production NO-GO.


- MVP P9 Preview 提交前審查：已修正乾淨 Git 封存來源隔離、產物原子輸出、版本與鎖定檔綁定、精確產物清單及發行權限隔離。P8 的 61 筆證據與 18 檔已核對。
- 等待兩專案 Atomic Commit 授權。提交後須從乾淨提交重建並驗收；Preview 草稿需受保護環境及同提交標籤。🔴 2 High、2 Moderate 風險尚未接受，Production NO-GO。
- P9 證據位於 /tmp/mvp9.YiKmZdmc；未提交、推送、發行或重啟服務。

- M6 local conditional closure: notification publisher and local wire-session
  fixtures pass; Go full and Race regressions pass. TypeScript Build and live stdio MCP now pass; hosted notification dispatch remains deferred.
  Evidence: /tmp/tunnel-m6-final.tyq8skSa. No deployment or hosted dispatch.

- M6.c：本機 Go MCP SDK 與 Node wire fixture 已完成通知、取消、輪詢及重連驗收。
  TypeScript Build 與真實 stdio MCP 已通過，Hosted Dispatch 仍暫緩。證據
  /tmp/tunnel-m6c.ORyjCn8b；Hosted Dispatch 關閉。

- M6.b local execution notifications: opt-in trusted binding, output-finalization
  barrier and bounded per-connection publisher implemented. Local Node tests
  and a real child-to-Go receiver probe passed. SDK adapter tested with a
  double; live SDK/typecheck pending because node_modules is absent. Evidence
  /tmp/tunnel-m6b.J8Nqbakv. No deployment or hosted dispatch.

- Node.js Runtime：沿用 PATH 絕對路徑白名單與 stdin 執行；tools/runtime 公開工具併入 tools/core，內部模組不變。更新 Agent Guidance、15 組搜尋關鍵字及文件；完整回歸 237 項（235 通過、2 略過、0 失敗），以隔離 fdfind 補足測試 PATH；build 成功，lint 0 errors／26 warnings。未提交、未部署；Windows/MSYS2、Termux 實機待驗收。

- execute() Agent Guidance：修正 Codemode 搜尋摘要、標準 MCP 描述、namespace、systemInfo 及內建 Skill 過時 API；九組查詢由 3/9 改善至 9/9（全工具及 runtime namespace），專項 17/17，完整回歸 235 項（233 通過、2 略過、0 失敗），lint 0 errors／26 warnings。未改執行機制，待部署後 Agent 實際使用驗收。

- Unified execute(): Runtime Registry、Socket Server/MCP serverInfo、systemInfo、標準工具及 Codemode 接線完成初版；build 成功，針對性回歸 31/31；新增 Runtime Discovery 與 direct/socket serverInfo 專項 8/8，完整回歸 232 項（230 通過、2 略過、0 失敗），lint 0 errors／26 warnings。Windows/MSYS2、Termux 策略 fixture 通過，實機未驗證；Linux 回歸以隔離 fdfind 補足依賴。待部署及實機驗收，正式服務尚未重啟。詳見 [Runtime design](docs/runtime-execution-design.md)。

- Reincarnation：新增暫態記憶投胎／重生、一次性信令、上一代唯讀、同來源身分隔離及內建 Skill；建置成功，工具數量斷言已同步；針對性回歸 27/27，完整 npm test 224 項（222 通過、2 略過、0 失敗），lint 0 errors／26 warnings。四種 MCP 整合模式均驗證多次輪迴、唯讀及隔離；待提交、部署及實際 ChatGPT 跨對話驗收。契約見 [working memory](docs/working-memory.md)。

- Deadline propagation：以 `af628dd` 為基線，Runtime 預設 60 秒／上限 90 秒及工具描述同步完成；新增共用期限 helper 與 RequestContext.localDeadlineAt，build 與針對性測試 21/21 通過。已接入 CodeMode、WatchDog 與 Runtime 動態等待；build 及回歸 30/30、含新增期限背景化及 waitExecution 測試 23/23 通過。Filesystem 動態等待已實作，timeout=0 仍遵守父期限，預算不足回傳空的部分結果。初次測試更新舊 WatchDog 行為斷言後，並行測試 19/20（既有實體搜尋子程序首筆結果時序失敗），單獨重跑 search-timeout 7/7 通過。跨 Socket／Headless × Standard／CodeMode 四種期限整合測試 4/4 通過；新增副作用預算防護及選用 DEADLINE_TRACE，build 與針對性回歸 31/31 通過。完整 npm test 222 項（220 通過、2 略過、0 失敗），既有 timeout warning 與取消測試通過；lint 0 errors／26 warnings。此階段實作與自動化驗收完成；後續新增獨立 5 秒通訊裕度（保留既有 10 秒工具收尾裕度），巢狀期限不重複扣除，build 與針對性測試 13/13 通過；完整回歸 223 項（221 通過、2 略過、0 失敗）。下一步部署後驗收實際上游期限、堵塞及時鐘變動，詳見 [設計](docs/deadline-propagation-design.md)。尚未部署。

- VFS workspace：以 `996b3f6` 為基線，統一虛擬 Provider 分派，擴充 memory 多檔及巢狀目錄，保留 execution 串流與 result 唯讀，增加 builtin 目錄搜尋。詳見 [VFS 設計](docs/vfs-design.md)。針對性測試 28/28、完整回歸 211 項（209 通過、2 略過、0 失敗），包含 direct/socket MCP 與 Codemode 四種整合模式。第二階段新增 mkdir/removeFile/moveFile/statFile，空目錄、原子記憶操作及 Socket MCP result:// 分派修正。完整回歸先因舊工具數量斷言失敗（已修正），再次因搜尋逾時測試未收到首筆結果失敗；單獨重跑 search/memory integration 與 VFS 7/7 通過。第三階段將實體 backend 移入 physicalProvider.ts，所有核心檔案工具統一 Provider 分派，保留原生 rg/fd、串流及取消。針對性測試 22/22，完整回歸 212 項（210 通過、2 略過、0 失敗），Lint 0 errors / 26 warnings。第四階段新增實體 removeFile（檔案、symlink、空目錄）及 moveFile（同 filesystem regular file、link/unlink 不覆寫），不支援實體遞迴刪除及目錄移動。內建 Skills 與 Outland Todo Skill 已更新，VFS 針對性測試 6/6 通過。第四階段首次全量回歸有 1 項既有 Timeout Warning 時序失敗，針對性重跑 9/9 通過；最終完整回歸 213 項（211 通過、2 略過、0 失敗），補齊唯讀 Provider 修改拒絕測試。待提交及正式環境部署驗收。

- Conversation working memory：已實作 memory://scratchpad.md、六支核心檔案工具及內建 scratchpad Skill；完整回歸 207 項（205 通過、2 略過、0 失敗），四種 MCP SDK 整合模式通過；內建 Skills 優先排序及相關測試通過。已提交 `5be9fb3`，待部署驗收。新增 getToolStat() conversation scope，四種整合模式及探索隔離測試通過，完整回歸 207 項（205 通過、2 略過、0 失敗），待提交。詳見 [設計](docs/working-memory.md)。

- read() 擴充：負數 offset、timeout/AbortSignal、獨立大小與行數 metadata，維持 16 KiB suppress；已實作並通過完整回歸（205 項，203 通過、2 略過、0 失敗），待提交及正式環境重啟驗收。詳見 [輸出策略](docs/output-policy.md)。

- 搜尋工具逾時與取消：實作及 macOS 自動化驗測完成（204 項，202 通過、2 略過、0 失敗），待提交及正式環境重啟驗收。MCP SDK 四種路徑連續五輪 20/20 通過；初次偶發整合失敗未重現，另一次全量測試的 PID 就緒時序問題已修正並通過回歸。Windows/MSYS2 實機驗證留在 ROADMAP。詳見 [設計與驗證](docs/search-operators-timeout-design.md)。

- 三道死線策略：已提交 `d2811ba`，完整回歸測試 196 項（194 通過、2 略過、0 失敗），待正式環境驗收。
  - 下一步：更新並重啟 Terminal Toolkit Socket Server 與 MCP Server，確認載入新版；Tunnel Client 無須更新版本。
  - 驗收：確認一般工具、Runtime 背景化、waitExecution、取消及各層死線行為；完整 90／100 秒及上游 deadline 實機時序尚未驗證。
  - 參照 [死線設計](docs/request-deadline-design.md)、[預警協定](docs/response-timeout-warning.md)。

## Recently Completed

- Runtime agent guidance：shell()/python() 預設自然背景化，timeout=0 僅供明確要求或必要並行；同步標準 MCP、Codemode、namespace、內建 Skill、背景回覆及文件。初次完整回歸 1 項舊描述斷言失敗；已更新斷言並補齊 Codemode 指引，針對性測試 6/6、build 及完整回歸通過，待提交與部署驗收。

- Runtime Execution Manager v1：2026-11-24 完成 macOS 驗收（`fa2ed74`），詳見 [設計與驗收](docs/runtime-execution-design.md)。
- Response timeout warning：已部署初版（Toolkit `0fb6217`、Tunnel Client `62e43a6`），正式環境基本功能正常；未刻意觸發上游逾時。
- In-Memory Result Store：詳見 [輸出策略](docs/output-policy.md)。

## P11 Preview — scoped local acceptance

- Clean committed source builds: Toolkit `cd68ef9` (0.7.1-preview.4), Tunnel Client `3854782` (0.0.24-preview.1). Locked offline installation, artifact provenance, direct MCP concurrency, background query/cancellation, request cancellation/session continuity, reconnect, Fx serialized/multiplexed fixtures, generation unit fixtures and full Go regression passed. Toolkit isolated preview.3 → preview.4 → preview.3 smoke and version checks passed.
- Evidence: `/tmp/mvp11.e7L60Tc8/`, 26 SHA-256 entries verified; manifest SHA-256 `749bb28a626fdd48b99012e224a598b9b5e3b735f18bd6eaec60721dc2b457ff`.
- Deferred for local checkpoint only: actual socket attachment and default socket migration, physical cross-generation stale-result isolation, Tunnel Client binary upgrade/rollback, fresh full Node/Python/Go Race regression, native macOS/Windows and remote release workflow acceptance. No claim of full production acceptance.
- Serialized remains default; multiplexed is experimental. Existing 2 High / 2 Moderate dependency findings remain unaccepted (not freshly audited). Preview publication and Production remain NO-GO. No push, tag, release or service restart.
