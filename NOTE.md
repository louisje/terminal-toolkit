# NOTE

記錄正在進行及最近完成的開發事項，供進度掌握與接續開發之用。隨開發進程即時滾動更新，主動淘汰過時資訊，不作永久流水帳；歷史由 Git 保存。未來規劃見 [ROADMAP.md](ROADMAP.md)，維護方式見 [Development workflow](docs/development-workflow.md)。

## In Progress

### Windows AMD64 / MSYS2 原生驗收（W1，2026-12-25）

- 2026-12-26 00:11（Louis 更新決策）：本輪只完成 Go backend，保留未來 profile/backend 切換設計。Node-API addon 實作與 ABI/交付驗收列 USER_DEFERRED（非 PASS），不阻礙 Production。Windows AMD64 Go 所有權、取消、包裝/驗收及其他未豁免門檻照常；已通知開發任務。

- 2026-12-26 00:09（Louis）：Windows Job Object 兩個 backend 都做，profile 切換；預設 Go companion，Node-API addon 接續階段，兩者共用 ownership/cancellation/collector 契約。選擇後不可因缺件或 ABI 不符而靜默 fallback；欄位和優先序按既有 Toolkit schema 確定。已通知現任工作對話先完成 Go，不同時啟動 addon；不修改使用中 profile、WinSW 或服務。2027-01-01 GitHub Actions 配額重置提醒已安排，macOS/Windows ARM64/正式 CI 保持 USER_DEFERRED，待 Louis 確認配額恢復再驗收。

- 23:59（Louis 明確決策）：macOS、Windows ARM64、正式遠端 CI 皆僅後續待辦，USER_DEFERRED（未驗收，非 PASS），不阻擋 Production 判定或本輪結案；macOS 待實機、Windows ARM64/正式 CI 待 GitHub 配額回復。此決策僅豁免三項前置門檻，未授權跳過目前 Windows AMD64 Job Object／W1–W4、獨立簽署、Hosted Control Plane 等其他門檻，也不等於現在已 Production GO。

- 23:57（Louis 明確核准）：採 Go companion runner 作 Windows Job Object 產品架構，runner 預建隨 Toolkit 交付，終端使用者無需 Go；Windows AMD64 優先，macOS/Windows ARM64/外部 CI 本輪 USER_DEFERRED、保留後續待辦。已派同一 child 01a2adea-3ca5-77bc-ab0d-784da9766cf4 接續原生 runner source/固定依賴/合成驗收，根線負責 TS integration、packaging/Git/docs。成功需 CREATE_SUSPENDED→assign→resume、不可 breakaway、Job active=0 + direct child reaped + output collector settle；失敗前命令不執行，失敗/截斷明確呈現，不回退 unowned spawn。不變更 POSIX 路徑、正式 WinSW/現行服務／發行。持久產品實作尚未驗收。

- 23:57（Louis 修訂）：macOS 驗收保留獨立待辦、正式 CI 待 GitHub 配額恢復才執行。官方 GitHub hosted runner 文件確認 `windows-11-arm`/`windows-11-vs2026-arm` 原生 ARM64，公開/私人 repo 均列出，私人 repository 耗用 included compute（[GitHub Docs](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)）。Windows ARM64 因此保留配額恢復後的 GitHub runner 待驗；先確認 project/runner availability、ARM64 Go/Node/binary identity、native tests，不等同當前已驗。三項仍 USER_DEFERRED 本輪不阻礙結案，非 PASS、不觸發 CI；signer/trust/Hosted Control Plane 仍獨立待驗。

- 23:55：Windows Job Object 可行性 PoC `/tmp/tt-job-object-proof-a1c742/main.go`（Go 1.27.5/既有 x/sys、獨立 tmp）以 CREATE_SUSPENDED→Job assign→ResumeThread，active=1；descendant 繼承 active=2；TerminateJobObject 後 active=0、direct child reaped。Tunnel repo 現有 Job Object 是 e2e 測試 helper，cmd.Start 後 assign 有 race，非 production runner。Toolkit 持久設計候選：預建 Go companion runner（推薦，需 packaging/離線 provenance/Node/Bun/Windows AMD64 交付整合）、或 Node-API addon（ABI/Bun 支援待驗）。已詢問 Louis 選擇，未得決定前僅補獨立 PoC 的 parent 已退出 pipe-holder、assignment fail-before-resume 等邊界，不引入持久 native dependency、不修改正式 runtime/service。

- 23:54（Louis 決策）：本輪明確跳過 macOS、Windows ARM64、正式遠端 CI 驗收，標記 USER_DEFERRED，不視為通過、不再作為當前結案前置門檻，不觸發正式 CI。Windows AMD64 W1–W4、正式 signer/trust 與 Hosted Control Plane 仍各自依路線推進；正式發行／部署仍需各自驗收或核准。Outland 的 CI 路線不受此 Toolkit/Tunnel 決策變更。

- 23:47：child 自有唯一標記合成 Python 已驗：direct PID35988 退出，descendant PID34648 仍持有 pipes；只對已消失 root taskkill /T/F exit128（process not found），descendant 仍活；對 WMI 核對唯一 fixture marker 的自有 descendant 定向清理 exit0。直接退出／taskkill exit0／local pipes close 都不足以證明整棵 tree 已清空，code255 的 OS 原因仍未捕捉。候選強制 drain 改為任何未收到 EOF 的 cancelled execution 在 direct exit + 有界 grace 後 terminal **failed**/truncated（不把 code0 當確認 tree），正常自然 EOF 保留；新一輪待驗，不提交 candidate。已向 Louis 回報並建議借鏡 Tunnel Client Windows Job Object；child `01a2ade2-adb7-75b4-a404-fa26844f4b59` 研究原生 ownership、kill-on-close、tree-empty、Node/Bun/npm artifact 整合與安全 synthetic proof，不用 PID 全域猜測、不更動正式 service。W1 真正 PASS 仍阻礙；無正式部署或發行。

- 23:37：Louis 明確授權正式 MSYS2 安裝 `mingw-w64-ucrt-x86_64-fd`，一般使用者 `pacman -S --needed --noconfirm` 成功、未用 sudo。新呼叫 `pacman -Q` = 10.5.2-1，`command -v fd` = `/ucrt64/bin/fd`、`fd --version` = 10.5.2，無需臨時 PATH 或重啟正式服務。先前獨立 fd 套件校驗證據保留；後續全套可用實際正式已安裝依賴。

- 23:35：取消回收失敗樣本已有 opt-in metadata-only diagnostics（不記錄命令/輸出）。`/tmp/w1-cancel-diag.ME5xl3` headless direct PID11804 exit 1、taskkill /T/F exit 0，無 child close/collector settle；`/tmp/w1-cancel-drain-fixed.aZhoBU` PID15472 taskkill exit255，direct exit 1、pipe 未 EOF。候選 Windows cancelled-drain fallback 只於真實 direct exit 後 750ms 未 EOF 關閉自己 stdout/stderr；taskkill confirmed 才能 terminal cancelled，否則 terminal failed 並標 outputTruncated/error，而正常完成及未退出 child 不動。Build PASS，`/tmp/w1-cancel-drain-bounded.0tTW8S` headless PASS、proxy FAIL（PID36688 taskkill exit255／direct exit1，fallback 約750ms 後 terminal failed、兩collector settled、runner 不再掛住），exit1，SHA checks PASS。這是有界故障處理，不是 tree containment 已驗或整體取消 PASS；child `01a2add6-423f-7488-9cd5-2c15bfaf5e7c` 正查 code255 真正原因/lineage，候選未提交／正式部署，保留失敗證據與原期限。

- 23:20：完整 Windows `npm test` 第二輪，`TERMINAL_TOOLKIT_TEST_CONCURRENCY=1`、已驗證 fd 10.5.2 僅臨時 PATH，build PASS；execution `18e429b8-fb34-487d-ac0c-be4f514ad10c` 最終 exit 1，269 項／258 PASS／10 既有 SKIP／1 FAIL。唯一 fail 是 timeout-warning-e2e 檔案退出：headless/proxy subtests 均印 PASS，但 Node test worker PID 2940 在 300s 仍不退出；先核對實際 commandline、parent 24164、無直接子程序，只終止該自有 synthetic runner，其他測試正常完成，未觸及正式服務。完整證據 `/tmp/w1-toolkit-full-serial.0HgW5h` 六檔 SHA checks PASS，manifest `664407c357996779da28b1a149d0c1605939dbeb845a695d18d770ff9c6771b4`；錄影、搜尋、其餘先前失敗群此次 PASS。追加 timeout-warning fixture 的 cancel→wait 5s→remove 和自有 proxy cleanup，兩 subcases 重新出現實際 status `cancelling` 非 `cancelled`（`/tmp/w1-warning-cleanup.kgIOuR`），不計 PASS；child 01a2adc9-5f62-7576-acca-adec4f671714 專查 Windows cancellation/collector/process reaping。暫不提交未驗 cancellation assertion，保留證據，不放寬原期限、不新增 SKIP。Production NO-GO。

- 23:09：runtime shutdown headless/owned-socket + socket proxy 4/4 PASS、exit 0（`/tmp/w1-shutdown-socket.UIWTpC` SHA verified）；原 Windows runtime-shutdown skip 移除，保留 20s。codemode-plugin 1/1 isolated PASS、原 EPERM 未重現。`fd` 外部依賴缺失：MSYS2 本機 ucrt64 repo 固定 10.5.2-1，官方 mirror package SHA256 `a48e167379b787da9dfd38bb64e23a6c307fc71df1ec27ebeef381e58897bc40` 與既有 sync DB 一致；只用 shipped MSYS2 keyring 暫存 dearmor 作 gpgv VALID signature、未改 pacman keyring；`/tmp/tt-fd-10.5.2.qFhAwN` 只解壓 fd.exe 10.5.2，臨時子程序 PATH，原系統／使用者 PATH 無變更，SHA checks PASS。extra-operators 8/8 PASS；組合 recording-shutdown 仍因 stdin EOF 後 10s exit wait timeout（screen marker 已收到），原證據 `/tmp/w1-find-recording.EODdIP` 8 PASS/1 FAIL 保留。Child 獨立隔離重驗同原期限 exit 0、903 bytes、exitCode null/stopReason server_shutdown、無直接子程序（`/tmp/w1-recording-diagnostic-3GuNX3`），不能宣稱 root FAIL 消失。新增 `TERMINAL_TOOLKIT_TEST_CONCURRENCY` 可選純測試檔案序列化，不改預設、測項與期限；實際 `npm test` 使用 1 及已核對暫存 fd PATH，完整回歸 execution `18e429b8-fb34-487d-ac0c-be4f514ad10c` 背景進行，查同 ID，未確定終態勿重跑。正式設定/服務不變，Production NO-GO。

- 22:56：STDIO SDK 預設 env 未傳 MSYSTEM/TERMINAL_TOOLKIT_SHELL，Windows POSIX fixture 被送 cmd/PowerShell；新 `stdioFixtureEnv` 僅傳已註冊 Bash 與 MSYSTEM（不複製完整環境），隔離 socket 用 named pipe，nested skills fixture 含 USERPROFILE。六檔 `node --test --test-concurrency=1 --import tsx`（codemode、codemode-stats、deadline-integration、runtime-server-info、timeout-warning-e2e、skills）18 PASS/0 FAIL/0 SKIP、exit 0，原 16s/9s deadline 及原測試期限未改；execution `4ab5824b-baa9-4d3b-84a6-a2975b9be78a`，`/tmp/w1-stdio-fixtures.KP9P3M` stdout/stderr/exit SHA checks PASS。Toolkit 前 checkpoint a0341d5、Tunnel Go PASS checkpoint e9fc72f 已遠端核對。未追蹤 54 byte NUL 已確認為自有 `where.exe fd 2>NUL` MSYS Bash 診斷輸出並精確清理，未入 Git。待 child 01a2adb3-b81f-73be-80f5-4e21f3a837d0 診斷 codemode-plugin EPERM、runtime shutdown 及剩餘 fixture，fd/fdfind 未安裝，外部工具缺口仍待。完整 npm 回歸尚未通過，不改現行服務。

- 22:33：三個 PTY output 失敗經 child 隔離 HOME/USERPROFILE + discoverRuntimes Bash 的實際入口 3/3 PASS；將環境固定寫入三個 fixture 後，根線同組重驗 3/3 PASS、0 FAIL/0 SKIP、exit 0、11.34s（`/tmp/w1-pty-isolated.kOAgGS` stdout/stderr/exit SHA verified）。原 24 組 20 PASS + 1 原 Unix-only SKIP，剩餘三項現在逐項通過；此非整體 npm 回歸，初次 53 fail 的其他群待查。隔離 named pipe／HOME，不改正式 service。

- 22:23：interactive-attach/socket-boundary fixture portable Windows named pipe 重驗 24 項：20 PASS、1 既有 Unix-only SKIP、3 FAIL，exit 1；`/tmp/w1-attach-boundary.Wvo00I` stdout/stderr/exit SHA verified。全部 capacity/frame/sandbox/aggregate boundary、owner collision/rebind、custom events、cancel 和 attachment race 通過；剩餘三項均為實際 PTY output 等待逾時（attach、TTY client、detach/reattach），待依實際 shell/input/response 診斷。保留 Unix inode/path 原測項，Windows 以等價 pipe ownership contract 取代不存在的 unlink；未延長期限、不新增 skip。已派 child 01a2ad94-b9f0-7017-822c-846f0ebaab7a 專查，勿重跑 20 PASS。22:04 checkpoint Toolkit 22baeeff、Tunnel 10a8ff1 遠端一致。

- 22:01：新增 Tunnel opt-in `e2e/terminal_toolkit_forwarding_mode_test.go`（build tag `terminal_toolkit_integration`，需明確提供本機 Node 及 Toolkit dist 的絕對路徑，不會靜默 skip）。實際 Tunnel Fx dispatcher → 實體 STDIO → 本機已建置 Toolkit headless `systemInfo` 四個組合（serialized/multiplexed × standard/codemode）全部 PASS，exit 0，4.604s；`/tmp/tt-tunnel-physical.8Vh7Rz` stdout/stderr/exit SHA 校驗通過。隔離 HOME/APPDATA，不使用正式 pipe 或服務；local feature acceptance PASS，真實部署、跨平台及完整 Windows 回歸仍待驗，Production NO-GO。

- 21:57：Tunnel `TestHarnessStdioRealFxModeSelection` 真實生產 Fx graph／合成 STDIO child 的 default、serialized、multiplexed 三個 subcase 均 exit 0，包含實際 downstream ID 及 mode metadata 斷言；default `/tmp/forwarding-mode-integration.g0FQVI`，explicit modes `/tmp/w1-mode-fixtures.wuR6Cj`，SHA 校驗通過。Toolkit `lazy-mcp` 9 項及 socket cancellation 2 項全部 PASS；原 12 項組合 11 PASS／1 FAIL，失敗 stdout READY 診斷 spawnError=none, exit=null, stderr empty。Windows pipe write 可同步阻塞，fixture 改 Windows 在大寫入前發 READY、POSIX 保留寫入後發 READY；stdin EOF 後必須完整接收 5 MB／exit 0 原斷言不變，單檔重驗 1/1 PASS（690ms）。此 Windows 測項不是 POSIX async queue 語義等價證明。兩案 git diff --check PASS。Toolkit direct/shared mode 與 Tunnel actual router 已分別通過，完整串接、重連／全回歸及其他 Windows 失敗群仍待驗；無正式服務、release 或 skip/deadline 變更，Production NO-GO。

- 21:49：Toolkit 已對實際 `dist/index.js` 新增 `test/stdio-forwarding-mode-e2e.test.mjs`，headless standard/codemode 與隔離 named-pipe owner/client 並行 request metadata 2/2 PASS、exit 0（含未知、缺值、modeSource、deadline hint）。非可信授權資訊，真實 Tunnel selected router 的轉送尚未驗收。執行 `ab2b9940-e384-419e-b92a-beb3464d8455` 依序進行 Tunnel default mode physical stdio fixture（新增實際轉送 mode assertion），證據 `/tmp/forwarding-mode-integration.g0FQVI`，待同 execution ID 終態，不重跑；既有 initialization guard 增加合成 child 日誌診斷，不更改 timeout/skip。

- 21:39（台北）：MCP forwarding mode 初步實作：Tunnel 由選定 STDIO router binding 寫入 `terminal-toolkit/stdioForwardingMode`，有效值 `serialized`／`multiplexed`；Toolkit 由 per-request context 回報 `systemInfo.mcp.stdioForwardingMode` 與 `modeSource`（metadata 缺失／不支援時 unknown/unavailable）。保留 deadline 與其他 metadata，非 STDIO 路徑不提供該 hint。這是診斷資訊，不是授權或密碼學證明，直接 caller 仍可能偽造 metadata；未部署。Go dispatcher/internal 專項、Toolkit build、request-context/system-info 10/10 PASS，三組 exit 0；`/tmp/forwarding-mode.I6vNLX` SHA manifest 通過（0b3c11e5-e681-4b72-b7e6-a31867036b1d）。待真實隔離 STDIO routing、standard/codemode、共享 owner/client、重連及完整回歸驗收。先前 Windows named-pipe CLI 隔離 owner→client→接管→退出→新 owner smoke 亦通過；未動正式 pipe。W1 仍未結案，Production NO-GO。

- 21:25：Bridge Windows 兩項原本錯誤斷言改成已回收 ProcessState/PID 契約後 exit 0（17bc8e8c）。Toolkit Bash rcfile env/arg 共用 MSYS path，2 PASS。Windows named-pipe 原生隔離 smoke 確認 hello／close／相同名稱第二 listener EADDRINUSE／close 後重連正常；產品只在 Windows 不做 named pipe inode stat/unlink，Unix ownership guard 原樣保留；三檔不依賴 filesystem 語義的 fixture 改為隔離 pipe helper。`npm run build` exit 0；client-stats/socket-stats/client-close-race/sessionPrompt 四檔 6 PASS/0 FAIL/0 SKIP，exit 0，證據 `/tmp/toolkit-win-pipe.4DKRQu` SHA 校驗通過。CLI owner lifecycle 尚未驗證；shutdown stdout fixture 已能有界退出，但 READY 仍 timeout，診斷待補。Tunnel E2E 及 cloudflared 仍待精確 child startup evidence；不更改現行服務。

- 21:00（台北）：Windows AMD64 完整回歸依序完成，兩案各自 **exit 1**，wrapper exit 0 僅代表證據封存成功。Tunnel `go test ./... -count=1`：cmd/client 全套 OK（35.902s）；e2e HarnessStdioRealFx ModeSelection/Initialization/ConcurrentRouting/ActiveCancellation 失敗，package 原 10m timeout；cloudflared/runtime readiness 與 codexappserver 兩個已回收 process 的 Windows Kill error 斷言失敗。Toolkit `npm test`：263 tests / 196 PASS / 14 SKIP / 53 FAIL；virtual grep 原 20ms/1ms deterministic fixture 通過，主要失敗群包含 Windows socket listen EACCES、headless/codemode、PTY、CLI、fd/rg 及 stdout drain。shutdown drain test 的合成 child 長時間不退出，核對 PID、parent、fixture pathname 後僅停止該合成 child 以讓 harness 完成，未停止正式服務；不計該測項 PASS。完整證據 `/tmp/windows-w1-regression.CV2mW4`，兩案 head/status/runtime/stdout/stderr/exit 的 SHA256SUMS 核對通過，manifest SHA-256 `a068771352e90950ea23f329787be65573b8b0f5c05fbaa2b00f9647af43fa2e`；另診斷 SHA-256 `aa02465e0f9ea0d32921c29517a99d60b0b73ed77b1c6fe486b394352684b93e`。下一步按失敗群分組定位，已新增 Bridge 已回收 PID 的平台中立斷言及 stdout drain fixture 有界清理，待實際專項驗收，不增加 skip/延長原 deadline。Production NO-GO。

- 20:15：Tunnel Windows 兩項 cmd/client 失敗已修正：stop rollback 沿用 graceful grace，必要時 kill 並維持 ctx 有界等待，保留原 bind 錯誤；Doctor profile-file POSIX quoting 斷言修正及新增獨立 quoting 測項。三個指定 cmd/client 專項 exit 0（`b19389dd-710a-4ac4-b89a-e6c5c81282cc`，1.772s，stderr 空），兩既有 stdio stop/restart cancellation fixtures exit 0（0.831s）。Toolkit virtual grep 以受控 setImmediate yield + fake timers 保留 20ms/1ms 期限及兩原斷言，inline 驗證 PASS；正式 fixture 已套用，六檔組合待重驗。兩案正式工作樹無提交／推送，完整 Windows 回歸待續，Production NO-GO。

- 18:37（台北）：原 Windows checkout 已快轉同步，Toolkit main `2b84ec00e153122bb1c014e3a8f1dbb6315c2b35`、Tunnel master `54af38246b6624105409f71f5f020f6f1fb8fa39`，兩工作樹當時乾淨。Windows x64／MSYS2，Node 26.12.1、npm 12.2.0、Go 1.27.4、C: 餘裕約 20 GB。現行服務不變。
- 18:58：Toolkit 原 `npm test` build exit 2（依賴缺失），確認本機 checkout 非現行服務使用來源，`npm ci --no-audit --no-fund` 安裝 316 個套件、exit 0，鎖檔未變，Windows 原生 build PASS。六個測試檔組合為 42 PASS／1 FAIL／1 SKIP、exit 1；virtual grep 20 ms partial-result 測試未收集到 needle，獨立 search-timeout 重測 6 PASS／0 FAIL／1 SKIP、exit 0；Windows physical grep/find 子程序既有 SKIP。組合結果仍未通過，不延長期限或增加 SKIP 以掩蓋失敗。dist/index.js 與 map 是本機建置結果，待 Git 審查。
- Tunnel `go test ./... -count=1` 呼叫逾時，無 executionId 或 exit code，後續查無存活 Go 測試；結果 DEFERRED，不計 PASS。W1.2 接續確定性搜尋 fixture 診斷、Windows Go 編譯與可追蹤專項回歸。外部平台、正式服務、CI、正式簽署及 Hosted Control Plane 保留獨立門檻，Production NO-GO。

- 19:30：Windows native compile-only `go test ./... -run '^$' -count=1`（Go 1.27.5 Windows/AMD64）exit 0；Job Object `TestRuntimeArtifactJobTerminatesChild` exit 0。`go test ./cmd/client -count=1` exit 1：Doctor Windows 路徑 quoting 斷言不一致，以及 busy health port rollback STDIO 子程序退出逾時。待分別修正或確認契約，不增加 skip 或放寬期限。全回歸 execution `e567ab33-5fb8-4297-98c3-885bb1c886c6` 此前進行中、無 exit code；服務重啟後 20:00 查回 Unknown background execution，結果不可確認，不計 PASS。
- 19:36：Outland master 單行 profile 設定 `3418d8d99690174ba1a756a5ed734cba9bf477b2`（cherry-pick 自 `3904b62b`）正常推送，Louis 手動重啟服務。實際 profile 目錄為指向 Outland configs/tunnel-client 的符號連結，確認 `mcp.stdio_forwarding_mode: multiplexed`；未從啟動日誌取得可信實際模式證據。後續兩任務恢復時 19:58 並行 systemInfo 3.257s、statFile 3.636s 皆成功，Louis 亦觀察未持續阻塞；不代表全部長短請求驗收。新增 metadata/systemInfo 可觀測性工項，見 ROADMAP。Production NO-GO。

本機候選：Toolkit 0.7.1-preview.5 source `16659eb6c0c4c41b88593129c98bb998386906a3`；Tunnel 0.0.24-preview.3 source `20daec98fee207da3c842d3dece07eb7cf2df874`。本機 provenance、SHA、offline smoke、升降版預檢及 payload SPDX inventory 核對 PASS。Toolkit readiness exit 0 僅驗 Preview artifact/provenance，無 release-sidecar verifier。Tunnel local unsigned release-shaped client staging 的官方 SBOM 正向 exit 0，隔離 binary mutation 負向 exit 1；既有 cloudflared 2026.10.2 dependency 的 manifest/module pin/hash 相符，來源 project HEAD 為 `e84eeb7`，無外部簽章。官方 `preview_transition_test.py` 的 OLD/NEW/TOOLKIT 來源與 PINS 常數仍是 P12 值，但 `select()` 又硬編碼 Toolkit `.3/.5`、Tunnel `.1/.3` 標籤；目前 Tunnel `.2` 與 Toolkit `.4` hash 符合 PINS["new"]，候選 `.3/.5` 不符合，fixture 內部版本／來源／pin 不一致，未執行；已通過的 pointer-only rehearsal `/tmp/p15-version-transition/result.json` SHA-256 `398acf33c45834c43f45853aa03558ac724e91642b40bf5f57edcfdfc127eb7f` 不代表 service/config migration。完整 external signer/trust、CI、跨平台、正式服務與 release archive gates DEFERRED，Production NO-GO。Evidence index `/tmp/p15-local-candidate-evidence.json` SHA-256 `22e53a91d83b234953c1395e96b8717aaeebc797561dd152ee877766d2f78164`.

- 2026-12-24 07:27（台北）：唯讀收尾完成，Toolkit 報告 `/tmp/terminal-toolkit-full-test.log` 僅列 2 SKIP 總數，既有 POSIX/PATH 條件可查但本次實際跳過名稱無法直接核實；未重跑或改 skip policy/timeout。Tunnel Go 輸出有 77 個 package（含無測試檔），exit 0、無失敗，未提供逐項 skip 計數。兩案 diff check PASS，僅 NOTE、ROADMAP、docs/p13-first-use.md 文件異動及 Tunnel 原有未追蹤項目保留。非阻塞式 MCP 正常本機回歸階段完成（有上述待驗/報告限制）；下一關固定候選、完整交付與外部平台/服務驗收。未提交推送，Production NO-GO。

- 2026-12-24 07:25（台北）：兩案 Linux ARM64 完整本機測試入口依序執行完畢。Toolkit `e3950f2`、Node v22.23.5、`npm test` 先 build 再測試，263 項／261 PASS／2 SKIP／0 FAIL，exit 0；Tunnel `8530808`、Go 1.27.5、`go test ./... -count=1` 所有回報套件（含本機 E2E）exit 0。兩案既有 diagnose/help 提示已核對，無需修正缺陷。Toolkit SKIP 具體條件待核對，不能計為 PASS；外部服務與跨平台未驗，未修改功能、未提交推送。Production NO-GO。

- 2026-12-24 07:21（台北）：Louis 要求完整本機回歸與使用文件。03:22 第一輪紀錄及兩案總路線已正常推送（Toolkit `e3950f2`／Tunnel `8530808`）。Selina 更新 [首次使用、非阻塞式狀態判定與修復](docs/p13-first-use.md)，區分待執行、執行中、失敗、取消待確認及終態，提示逾時/未知結果不得盲目重複具副作用操作；本機摘要與正式服務驗收分開。完整本機回歸進行中，文件未提交推送。Production NO-GO。

- 2026-12-24 03:22（台北）：非阻塞式 MCP 第一輪本機 CLI／相容性回歸結案 PASS_LOCAL。Toolkit 正常 Skills MCP、分頁、輸出限制、diagnose、設定遷移與 socket lifecycle exit 0；配套 Tunnel `go test ./cmd/client -count=1` exit 0。兩案未發現需要修改的缺陷；本機選定測項非全套，跨平台、真實介面、正式交付仍待。Toolkit origin/main `3f08d153` 已核對；本輪新文件修改未提交推送，Production NO-GO。

- 2026-12-24 03:20（台北）：配套 Tunnel Client 自身離線 diagnose、health、doctor 及 CLI 狀態合成專項全部通過，Go 測試 exit 0。兩案本機診斷專項結案，均無新增程式改動；正式候選、完整回歸、跨平台/實際服務驗收仍待，Production NO-GO。

- 2026-12-24 03:17（台北）：非阻塞式 MCP 本機 diagnose／狀態呈現專項通過。以合成 metadata 驗證 starting、running、cancelling、completed、failed、cancelled 可區分、下一步提示一致、敏感合成命令／錯誤欄位／原始 ID 未輸出；describeSkill 16 KiB 輸出保護通過。相關 14 項測試、build、diff check PASS。未發現可重現缺陷，無新增程式修改；完整套件回歸與真實跨平台介面待驗。Production NO-GO。

- 2026-12-24 03:14（台北）：Skills 分頁提交 `3f08d153ac262bdb72723f68c4e2ed1fc277cc3c`，正常推送 origin/main 並核對遠端 SHA，當時工作樹乾淨。Louis 指定接續非阻塞式 MCP 產品化；沿用 P12/P13 已完成驗收，先驗既有狀態、診斷、錯誤呈現及正常操作相容性。本機與跨平台未驗部分分開列示，Production NO-GO。

- 2026-12-24 01:52（台北）：P13 收尾文件已推送（Toolkit `afde9fb`／Tunnel `ee847be`）；回歸主線 Skills 探索分頁。`searchSkills()` 支援 pageSize 1–100、offset、舊 limit 相容；UTF-8 頁面/單筆 12/4 KiB，超大項目列 omitted，共用 16 KiB 輸出保護。公開入口及輸出回歸 7/7、npm run build、diff check PASS；實際既有本機資料三筆只一頁，多頁合成測試通過。完整回歸及跨平台待驗，未提交推送；Tunnel 工作樹未改。 01:54 收尾：合成逐頁前進（含 omitted offset）無重複且正確終止，query/name、目錄排序、舊 limit、無效 offset/pageSize 與 16 KiB 保護核對通過；Skills、輸出限制、setup migration、socket lifecycle、diagnose 相關 7 項 exit 0，未跑外部服務／長測。收尾無額外原始碼修改。

- **2026-12-24 01:40（台北）：P13 本機開發結案，PASS_LOCAL。** P13.0–P13.7 Linux arm64 隔離功能、固定來源獨立建置及本機封裝演練完成；12/23 已審查、原子提交並推送 Toolkit `e68719a`（main）、Tunnel `a4ea7ad`（master），遠端 SHA 核對一致。完整證據及限制見 [驗收與交付門檻](docs/p13-local-acceptance.md)。正式候選版本、外部平台／CI、實際產品環境驗收已轉入 ROADMAP 的 Release Readiness；不阻塞無關主線功能開發。未發行、未操作正式服務，Production NO-GO。
- 2026-12-23 22:25 本機封裝準備：Toolkit WIP npm 封裝／離線安裝／CLI 版本通過；鎖檔演練 215 筆實際依賴吻合、10 筆其他平台選用依賴。一般離線 npm 安裝 213 筆不同依賴組合中 25 筆超出來源鎖檔，正式封裝必須沿用鎖檔流程。Tunnel 既有 A/B 產物與 3,084 筆建置輸入核對通過；兩案拒絕未提交來源與不完整產物；Tunnel 正式 ZIP／離線安裝仍 DEFERRED。未修改原始碼、提交、推送、觸發 CI 或操作正式服務。 證據 `/tmp/p13-pack.O1PSIPdN/`，74 項 SHA-256 通過。
- P13.7 後續比對：歷史雜湊差異無法追溯（P13.6 缺完整輸入/metadata）；不把文件或路徑差異當已證根因。兩案 install.sh 檔尾空白修整、35 檔空白檢查及 bash -n 通過，其餘 33 檔雜湊不變。Tunnel 當前來源以 Go 1.27.5/GCC11.4.0/Linux arm64、獨立空白 cache、既有離線依賴，兩次建置 exit=0、產物 36,080,183 bytes、hash/Build ID/metadata/cmp 一致，SHA-256 `336fe5e8d602d6e508872df0ccc445b8153a0427790d856a678c95c4fd813806`。本次獨立驗收證據 `/tmp/tunnel-repro.4VeuLmU5/`，manifest SHA-256 `50cafe38d3c6a693c39fa70041472a3be4b21f7608e8eca6b985d9790b7f8cd1`；歷史比對 `/tmp/p137-compare.EanY1xDu/`、manifest SHA-256 `c4ac2a7d1f2caf4f2e885dd75b54a799e0271146dcbbbdff167f5d96424c5407`，均核對。保留測試產物、歷史限制及後續正式門檻，未提交、推送、發行或操作正式服務。
- P13.7：候選來源及 SHA 核對、候選設定與工作樹相容、隔離設定逐位元組復原、socket 狀態與 EOF 停止、doctor 缺參照 exit 2/configuration_error 修復後 exit 0/checks_passed、隔離版本切換、跨階段銜接 PASS，integration1.exit=0。14 份既有證據清單及 35 程式/測試來源 SHA 核對通過；兩案追蹤檔 diff check PASS。證據 `/tmp/p137.EMHeJgve/evidence/`，28 檔校驗，SHA256SUMS SHA-256 `89f455169b375bf04700e0607f20883a072667d236098f843c94d806383fbe65`（已核對）。Tunnel 同輪兩次建置一致，但與 P13.6 hash 不同，前輪產物已清理，跨階段可重現性尚未驗收；本輪保留比對副本。P12 原候選未變，P13 工作樹尚未產生新可發行候選。Toolkit 舊來源、跨平台、CI、Hosted Control Plane、正式服務/回退及完整產品驗收待辦；Production NO-GO。
- P13.6：修正一般打包缺少 dist/diagnose.js；setup 提示 stdio 由 client 管理，不適用 socket status。新舊設定、重跑 already-present、同名衝突及 dry-run 保留通過，MCP initialize、35 工具列舉、無害請求及 EOF 正常停止通過。TypeScript PASS。 已整理 [P13 首次使用與修復](docs/p13-first-use.md)。隔離終態 socket 和 HOME/config 設定項均零。證據 `/tmp/p136.DBcMf8bt/evidence/`，SHA256SUMS SHA-256 `ed6999b147a043ab60e4f3f6ea254e2547ecbfda0ec4ce9c67c240a15199111c`（已核對）。跨平台、實際 MCP client 圖形介面、Hosted Control Plane、正式 tunnel 與完整產品驗收待辦，未操作正式服務或實際設定；Production NO-GO。
- P13.5：`scripts/install.sh` 新增升／降版預檢、版本方向、獨立 SHA-256 校驗；隔離 0.7.1-preview.3 → preview.4 → preview.3。舊版 preview.3 只有歷史 SHA-256，缺 clean-commit 來源，普通回退預檢正確拒絕；僅沿用舊 P12 證據作隔離演練，不視為正式回退通過。 雙案正常升降版演練、錯誤版本方向/SHA/損壞產物/缺啟動 runtime/不相容設定拒絕及保留舊版通過。L7 受保護回退需既有正式獨立授權及來源證據，本輪未執行或修改交易機制。證據 `/tmp/p135.dmRwXX2k/evidence/`，SHA256SUMS SHA-256 `ce07a1b0e0b7d6ed78ff7037c986ea1a0ac49bccc0bb063f8a71d4c4ff89740d`（已核對）；保留原始失敗與修正日誌，最終 transition4.exit=0。正式服務切換、執行中作業遷移、跨平台及 L7 授權回退仍待驗收，Production NO-GO。
- P13.4：新增 `diagnose` 離線入口，stdin 單筆 JSON metadata，輸出白名單摘要與可操作提示；六種背景執行狀態、UTC 時間與截斷資訊，不觸發原生依賴自動安裝。TypeScript 建置、3 項專項 PASS。 跨案合成關聯一致性、64 KiB 上限、超限/錯誤格式拒絕、敏感合成文字遮蔽、摘要 ≤512 bytes、CLI 離線系統呼叫檢查 PASS。穩定假名化識別仍需限制分享；不依時間推測真實對應。無實際設定/憑證/敏感日誌讀取、外部連線、遙測或正式服務操作。證據 `/tmp/p134.kL6IT60W/evidence/`，SHA256SUMS SHA-256 `4cb654da7d55dc0b8de8ac9b95e8566b93034faee2baec4bb4c0b297f6b50f33`（已核對）。真實端到端關聯、自動 request/execution 對應及跨平台仍待驗收，Production NO-GO。
- P13.3：新增 `status --socket <PATH>` 使用既有 hello 協定唯讀探測，不啟動 PTY、不接管服務。`--mcp --require-new` 明確拒絕重複新啟動，保留原共用行為；stdio 由 client 管理，socket 由原啟動者管理。首輪 client.count 事件早於 hello 回覆，修正探測器後重測通過，隔離 socket 清理完成。TypeScript 檢查通過。 兩案隔離路徑預檢、狀態/就緒診斷、重複啟動拒絕、原服務保留、正常停止、自有測試程序故障後手動恢復及 socket 清理 PASS。證據 `/tmp/p133.3qc6skbu/evidence/`，SHA256SUMS SHA-256 `6a37ed6ea94375b5b16e1b3c8559936ba2723513016191079032a4f993bf7ce2`（已核對），保留失敗紀錄。沒有正式服務或持久化變更；跨平台、正式服務管理器及產品環境待驗收，Production NO-GO。
- P13.2：JSON/TOML 結構預檢、同名自訂項目衝突拒絕、既有設定保留及備份、多 client 預檢、錯誤 CLI 選項拒絕、解析錯誤不輸出原文。CLI 優先於 TERMINAL_TOOLKIT_* 與預設值；`setup --dry-run --client gemini,codex`。TypeScript --noEmit PASS，隔離專項 4/4 PASS。首輪 HOME 測試方式錯誤導致指向主機既有設定路徑，ENOENT 未成功寫入；改為啟動時隔離 HOME 及路徑斷言後通過。 兩案 diff check PASS。證據 `/tmp/p13-2-evidence.DD4hzKLI/`，SHA256SUMS 已校驗，manifest SHA-256 `ecab0a23732d50cc9b6e5e21036fd7fcda9f20fc10059b39be9c448693f35f8d`；保留初次失敗紀錄。P13.1 原始同步測試未單獨存 log，本輪保留四支腳本的原有雜湊核對，非重跑證據。跨平台、真實使用者設定遷移、跨程序同步寫入與兩案執行期整合仍待驗收；Production NO-GO。
- P13.1：新增 `scripts/install.sh` 及 `scripts/install-test.sh`，沿用既有 Preview 來源、SHA 驗證和不覆寫契約。Node.js ≥22.19.0、npm、make、C++ 編譯工具預檢；缺相依項目明確拒絕。實測 0.7.1-preview.4（0631ca0）。 既有 P12.4–P12.6 證據校驗、唯讀預檢、隔離乾淨安裝、版本確認、錯誤產物／平台拒絕、重跑保留原版本、正式安裝拒絕均 PASS。測試輸出 `PASS install and repeat protection`。入口 `./scripts/install.sh --help`；隔離 check/install 使用指定產物來源與新的輸出目錄。跨平台、遠端 CI、正式安裝/服務啟用維持待驗收，Production NO-GO。未提交、推送或觸發 CI。
- 交接：Terminal Toolkit main 基線 4134086，Tunnel Client master 基線 0a37535；兩案本機路線圖及 P13 分析文件尚未提交。候選版本分別為 0.7.1-preview.4、0.0.24-preview.2，原始建置提交為 0631ca0、beed5fd；產物位於 /tmp/p12-4-0631ca0-beed5fd/，證據見 docs/evidence/p12-4 至 p12-6。不得將文件提交誤認為產物來源。
- 開發約束：execute(timeout=10)，getExecution 非阻塞查詢，不重複啟動、不自行建立 worktree；保留無關未追蹤檔案。遠端 CI 暫緩，queued/skipped 不算 PASS；未解除的風險不視為接受。未另行授權不得觸發 CI、推送、發行或重啟正式服務。Production NO-GO。平台及服務管理器範圍於對應階段確認。

- P12.6 Preview Operational Readiness: isolated operational smoke passed. Toolkit private socket startup, MCP initialization, tool listing and execute passed. Local Tunnel proxy loaded synthetic profiles, reported readiness and forwarded MCP for previous → current → previous pairs. No production activation was performed. Evidence [SHA256SUMS](docs/evidence/p12-6/SHA256SUMS); see [operations](docs/preview-operations.md). Remote CI remains DEFERRED. Production NO-GO.


- P12.5 Preview Release Readiness: remote CI acceptance DEFERRED. The last Toolkit CI #134 snapshot had 6 successful jobs and 4 queued macOS jobs (build/test, Node 22/24). Tunnel release #54 and its seven jobs were skipped; no Build binaries run was observed for ea54db0. Skipped and queued remain unverified. Local read-only artifact preflight and incorrect-source rejection passed for the P12.4 clean artifacts. Evidence [SHA256SUMS](docs/evidence/p12-5/SHA256SUMS). No new CI, publication or service changes. Production NO-GO.


- P12.4 clean Preview build and isolated acceptance passed. Toolkit source 0631ca025842216dc4449a57ae179b0a5b7d2d29 (0.7.1-preview.4), Tunnel source beed5fdeb896c97df180ee9edb9b7299816edd1d (0.0.24-preview.2). Build, provenance and checksum verification passed. Isolated version switching and rollback passed; Toolkit stdio initialize and tools/list passed for preview.3 and preview.4. The legacy Toolkit preview.3 baseline has historical checksum evidence only. Tunnel runtime smoke covers version reporting. Evidence [SHA256SUMS](docs/evidence/p12-4/SHA256SUMS). No activation or publication. Production NO-GO.


- MVP P9 Preview 提交前審查：已修正乾淨 Git 封存來源隔離、產物原子輸出、版本與鎖定檔綁定、精確產物清單及發行權限隔離。P8 的 61 筆證據與 18 檔已核對。
- P9 提交及乾淨建置已由 P12.4 完成；Preview 草稿仍需受保護環境及與產物來源一致的標籤。🔴 2 High、2 Moderate 風險尚未接受，Production NO-GO。
- P9 歷史證據位於 /tmp/mvp9.YiKmZdmc；當時尚未提交、推送、發行或重啟服務。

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
