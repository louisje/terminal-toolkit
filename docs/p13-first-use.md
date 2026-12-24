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
