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

## 修復

| 狀況 | 處理 |
|---|---|
| 缺少相依項 | 依安裝預檢提示處理，重新預檢後再安裝。 |
| 設定格式錯誤或同名衝突 | 停止，保留原始檔和備份，核對所選 client，勿覆寫。 |
| stdio 模式查不到 socket | 由 MCP client 檢查自身連線與退出狀態；不是 socket 問題。 |
| 離線診斷缺少模組 | 核對候選建置來源且使用完整候選，而非自動變更依賴。 |

## 驗收及限制

空白 HOME、dry-run 不寫入、同名衝突拒絕、重跑不改設定、保留既有備份、正常打包診斷、本機 initialize 與工具列舉、無害請求與 EOF 正常停止通過。無殘留 socket 或設定項目。證據見 `/tmp/p136.DBcMf8bt/evidence/`，manifest SHA-256 `ed6999b147a043ab60e4f3f6ea254e2547ecbfda0ec4ce9c67c240a15199111c`。未操作正式服務或實際使用者設定。
