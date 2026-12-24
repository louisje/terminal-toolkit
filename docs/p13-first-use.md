# P13 首次使用與修復（本機 Preview）

> 2026-12-23：Linux arm64 隔離驗收通過。Production NO-GO；不代表正式部署授權。實際 MCP client 圖形介面、其他平台和完整產品環境仍待驗收。

## 使用前

- 先依 [Preview operations](preview-operations.md) 核對候選來源、版本及 SHA-256；正式安裝另行核准。
- 選定指定的 MCP client 及具有明確歸屬的設定目錄。先使用 dry-run。
- 保留既有設定及備份；衝突時停止並核對，而非強制覆寫。

## 已驗證的本機路徑

在授權的隔離 HOME 與已安裝候選中：

```sh
terminal-toolkit setup --client gemini --dry-run
terminal-toolkit setup --client gemini
```

第二條只在確認預檢內容正確後執行。相同設定重跑會顯示 `already-present`，不應更改內容。實際圖形介面未驗收。stdio 模式應由 MCP client 管理（`--headless`）；不是可透過 socket status 查詢的服務。另行啟動的 socket 由啟動者管理，不接管既有服務。診斷可在本機以合成、非敏感 metadata 測試離線 `diagnose` 入口。

## 非阻塞式 MCP：理解執行狀態

當已授權的本機操作未在前景等待期限內結束，請先確認目前狀態，而不是把逾時等同於失敗。若介面回傳背景執行識別碼，保留原識別碼，在原對話的工作範圍內查看同一作業的狀態；只有確認上一項已結束且確實需要時才重新執行。不確定是否送達或是否完成時，不要重複送出會改變資料的操作。

| 狀態 | 意義及建議 |
|---|---|
| `starting` | 正在啟動，尚無完成結果。 |
| `running` | 作業尚未完成，等待後再查閱狀態。 |
| `cancelling` | 已提出取消，仍等待終態；不當作已停止。 |
| `completed` | 作業已結束；按實際 exit code 和結果判斷成功。 |
| `failed` | 發生錯誤；先診斷原因、資料是否已改變，勿直接重跑。 |
| `cancelled` | 作業已取消；依實際結果核對是否有部分副作用。 |

本機 `diagnose` 是離線摘要工具；先查看 `--help` 確認目前安裝版本的參數。診斷時只使用不含私密資料的 metadata；輸出與診斷摘要限制見 [Output policy](output-policy.md)。識別碼、指令內容、設定或機密不需要提供給不相關的第三方。對於未核准的服務、其他對話或無法辨識歸屬的作業，不嘗試存取。

## 修復

| 狀況 | 處理 |
|---|---|
| 缺少相依項 | 依安裝預檢提示處理，重新預檢後再安裝。 |
| 設定格式錯誤或同名衝突 | 停止，保留原始檔和備份，核對所選 client，勿覆寫。 |
| stdio 模式查不到 socket | 由 MCP client 檢查自身連線與退出狀態；不是 socket 問題。 |
| 離線診斷缺少模組 | 核對候選建置來源且使用完整候選，而非自動變更依賴。 |

## 驗收及限制

空白 HOME、dry-run 不寫入、同名衝突拒絕、重跑不改設定、保留既有備份、正常打包診斷、本機 initialize 與工具列舉、無害請求與 EOF 正常停止通過。無殘留 socket 或設定項目。證據見 `/tmp/p136.DBcMf8bt/evidence/`，manifest SHA-256 `ed6999b147a043ab60e4f3f6ea254e2547ecbfda0ec4ce9c67c240a15199111c`。未操作正式服務或實際使用者設定。

## 候選 sidecar 驗收限制

Toolkit `scripts/check-preview-readiness.sh ARTIFACT_DIR FULL_COMMIT` exit 0，核驗 preview artifact/provenance；它沒有 sidecar 參數，repo 未提供 release-sidecar verifier。Toolkit payload SPDX 與 candidate archive/source SHA 在獨立 local evidence index 中關聯，未封裝為正式 release sidecar。

Tunnel 的原候選 staging 只有 `SHA256SUMS`、`preview-provenance.json`、`tunnel-client-linux-arm64`，故 `scripts/verify_release_sbom.sh --flavor client --staged-dir PATH --sbom PATH` 曾以 exit 1 拒絕。其 allowlist 要求 `LICENSE`、`NOTICE`、`tunnel-client`（Windows 為 `.exe`）、sidecar stem 對應的 `*-licenses.txt`，及 client flavor 的 `cloudflared` 和 `cloudflared-manifest.json`。現已在 `/tmp/tunnel-client-preview3-release-shaped` 以候選 binary（SHA `8a96ae1937385243dbcad0a59fe04382a2c627a8629e2597e5a805a7f1e3c39a`）、來源 commit 20daec98 的 LICENSE/NOTICE/manifest、官方 license report builder、及既有 L6 cloudflared 2026.10.2 binary 組成本機 unsigned staging；cloudflared release commit/module sum/manifest 與 repo pin 核對一致，該既有 binary 的 project HEAD 為 e84eeb7，provenance 未簽署。官方 `generate_sbom.sh --flavor client` + `verify_release_sbom.sh` 正向 exit 0；隔離副本改動 tunnel-client 後負向 exit 1（SHA256 mismatch）。SBOM 為 `/tmp/tunnel-client-0.0.24-preview.3-linux-arm64.spdx.json`，SHA-256 `1fbdc1efdf5d66cce93e1c2bed3ca879753328bc30bab5ccd7bf0df5716c8358`。

這只驗 release-shaped payload 的本機 SPDX/檔案完整性；沒有建立正式 archive 或把 sidecar 加入核准候選。簽署及外部來源信任、CI、其他平台及正式服務仍 DEFERRED；不得宣稱正式 release PASS。Evidence index：`/tmp/p15-local-candidate-evidence.json`，SHA-256 `22e53a91d83b234953c1395e96b8717aaeebc797561dd152ee877766d2f78164`。

## 版本轉移 fixture 範圍

官方 Tunnel `scripts/preview_transition_test.py` 的 OLD/NEW/TOOLKIT source 與 PINS 常數仍是 P12 值，但 `select()` 硬編碼 Toolkit preview.3/preview.5、Tunnel preview.1/preview.3 標籤，與 source/hash pins 不一致；目前 Tunnel preview.2、Toolkit preview.4 hash 僅符合 PINS["new"]，preview.3/preview.5 候選不符。fixture 未執行，不能宣稱 current transition PASS。已存的 `/tmp/p15-version-transition/result.json` 是隔離目錄 pointer/version rehearsal（SHA-256 `398acf33c45834c43f45853aa03558ac724e91642b40bf5f57edcfdfc127eb7f`），不驗證正式服務或設定遷移。Toolkit readiness 已通過，未重跑。
