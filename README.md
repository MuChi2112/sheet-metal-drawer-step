# 鈑金抽屜 STEP 產生器

**[開啟網頁版](https://muchi2112.github.io/sheet-metal-drawer-step/)** ｜ **[Windows v1.0.0 及範例 STEP](https://github.com/MuChi2112/sheet-metal-drawer-step/releases/tag/v1.0.0)**

輸入內長（深度）、內寬、內高及板厚（mm），就能下載 `.step`。底部折彎內半徑、上緣回折內半徑及回折直邊長可選填。網頁版在瀏覽器內生成檔案，無須帳號，也不會上傳尺寸或 CAD 檔。

- 開口四邊有向外 180° 的開口回折，切口朝下；回折不縮窄內部空間，但增加最外寬和最外長。
- 內長和內寬量相對內壁，內高從底板上表面量到回折頂端。
- 預設底部內半徑為 1.5 倍板厚，回折內半徑為 0.75 倍板厚，回折直邊長取 6 mm 或 3 倍板厚中較大者。
- 模型有四角避空，無 DXF 展開、焊縫或安裝孔。請和製造商確認可折性及去毛邊。模型不代表承重已驗證。

## 檔案

- `index.html`：GitHub Pages 表單。
- `drawer-engine.js`：瀏覽器 STEP 產生器。
- `drawer.py`：Windows 版的 Open CASCADE 建模原始碼。可攜版、所需執行環境及六個範例都在 [v1.0.0 Release](https://github.com/MuChi2112/sheet-metal-drawer-step/releases/tag/v1.0.0)。

### English

A browser-based STEP generator for sheet-metal drawers with outward open hems. Enter inside dimensions and sheet thickness (mm), adjust the optional bend parameters, and download a folded 3D model. Export runs locally in the browser.
