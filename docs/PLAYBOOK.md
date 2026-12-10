# KOL-Dashboard — Engineering Playbook（踩坑紀錄與防錯手冊）

> **用途**：記錄本專案在 Code Review / QA 中抓到的真實 Bug、根因分析、正確寫法與防呆清單。
> **使用時機**：所有實作 Agent（`mcode` / `dashboard-data` / `dashboard-ui`）**開工前與提交前**必讀；每次 Review 發現新問題時持續追加。

---

## 一、已記錄 Bug 案例（M1 Review）

### PB-001：ID Prefix 切割漏計分隔符（Off-by-One 導致負數與撞號）

- **影響檔案**：`src/context/CrmEntitiesContext.tsx`（`nextEntityId`）
- **現象 / Symptom**：
  現有 Seed 資料為 `ENT-CLI-001`、`ENT-CLI-002`。新增第 1 筆 Client 時產生 `ENT-CLI-000`，新增第 2 筆時產生 `ENT-CLI-001`，直接與 Seed 碰撞，破壞 React `key`、`updateEntity` 與 `removeEntity`。
- **根因 / Root Cause**：
  `ID_PREFIX[type]` 值為 `"ENT-CLI"`（不含尾端 `-`）。程式碼用 `e.id.slice(prefix.length)` 切割後得到 `"-001"`，經 `Number("-001")` 轉成 `-1`，`Math.max(-1, -2) + 1` 結果為 `0`（進而算出 `000`、`001`）。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：prefix 缺少分隔符 '-'，slice 後帶入負號且沒過濾 <= 0
  const prefix = ID_PREFIX[type]; // "ENT-CLI"
  const used = existing
    .filter((e) => e.type === type && e.id.startsWith(prefix))
    .map((e) => Number(e.id.slice(prefix.length))) // Number("-001") === -1
    .filter((n) => Number.isFinite(n));
  return `${prefix}-${String(next).padStart(3, "0")}`;

  // ✅ 正確：prefix 必須包含分隔符 '-'，且只接受正整數
  const prefix = `${ID_PREFIX[type]}-`; // "ENT-CLI-"
  const used = existing
    .filter((e) => e.type === type && e.id.startsWith(prefix))
    .map((e) => Number(e.id.slice(prefix.length))) // Number("001") === 1
    .filter((n) => Number.isFinite(n) && n > 0);
  return `${prefix}${String(next).padStart(3, "0")}`;
  ```
- **預防規則 / Rule**：
  凡是做 `prefix + delimiter + seq` 流水號解析時，`prefix` 必須顯式包含 delimiter（或使用 `split("-").pop()`），且數字過濾一律加上 `Number.isFinite(n) && n > 0`。寫完必須手動推演「Seed 已有 `-001`、`-002` 時，連續新增兩筆會產出什麼字串」。

---

### PB-002：表單可選子物件（Sub-object）判斷條件漏掉部分欄位導致靜默丟失資料

- **影響檔案**：`src/components/crm/EntityDialog.tsx`（`handleSubmit`）
- **現象 / Symptom**：
  在 Staff 分頁新增員工時，若先填寫 `Monthly amount (HK$)`（例如 `28000`）與 `Payout day`（`28`），但暫時留空 `Account name` / `FPS / account no.`，儲存後該筆 `payoutDetails` 直接變為 `undefined`，導致「Generate Monthly Staff Payouts」完全抓不到該員工。
- **根因 / Root Cause**：
  判斷是否要建立可選子物件 `payoutDetails` 的 guard `hasPayout`，只檢查了 `accountName` 與 `accountRef`，漏掉了同一區塊下的 `bankName`、`monthlyBaseAmount` 與 `payoutDayOfMonth`。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：漏檢同區塊的 bankName、monthlyBaseAmount、payoutDayOfMonth
  const hasPayout =
    form.accountName.trim().length > 0 || form.accountRef.trim().length > 0;

  // ✅ 正確：子物件內任一有效欄位有值即應保留
  const validAmount = Number.isFinite(amount) && amount > 0;
  const validDay = Number.isFinite(day) && day > 0 && day <= 31;
  const hasPayout =
    form.accountName.trim().length > 0 ||
    form.accountRef.trim().length > 0 ||
    form.bankName.trim().length > 0 ||
    validAmount ||
    validDay;
  ```
- **預防規則 / Rule**：
  當表單中有「可選群組 / 子物件」（例如 `payoutDetails`、`address`）並用布林 guard 決定存物件還是 `undefined` 時，guard 條件必須 **100% 覆蓋該區塊底下的每一個輸入欄位**，絕不可只抽檢其中一兩個欄位。

---

### PB-003：Edit Dialog 畫面可改但 Submit 漏傳欄位（UI 與 Payload 不一致）

- **影響檔案**：`src/components/settlements/SettlementDialog.tsx`（`handleSubmit`）
- **現象 / Symptom**：
  編輯現有的 `draft` Settlement 時，畫面上的 `Category` 與 `Entity` 下拉選單皆可自由更改，但按下「Save changes」後，分類與對象會悄悄回復原狀、修改沒有存進去。
- **根因 / Root Cause**：
  `createSettlement(...)` 分支有傳遞 `category`、`entityType`、`entityId`、`entityName`，而底層 `applySettlementEdit` 亦明確支援在非鎖定狀態修改這些欄位；但 `updateSettlement(...)` 分支漏傳了這 4 個欄位。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：編輯分支漏掉畫面上可修改的 category 與 entity 欄位
  if (settlement) {
    updateSettlement(settlement.id, {
      description: description.trim() || meta.label,
      amountHkd: value,
      referenceId: referenceId.trim() || undefined,
      dueDate: dueDate || undefined,
      notes: notes.trim() || undefined,
    });
  }

  // ✅ 正確：UI 可改的所有欄位必須完整送進 update payload
  if (settlement) {
    updateSettlement(settlement.id, {
      category,
      entityType: meta.entityType,
      entityId: entity.id,
      entityName: entity.name,
      description: description.trim() || meta.label,
      amountHkd: value,
      referenceId: referenceId.trim() || undefined,
      dueDate: dueDate || undefined,
      notes: notes.trim() || undefined,
    });
  }
  ```
- **預防規則 / Rule**：
  寫共用 Create/Edit 的 Dialog 時，逐一核對表單 JSX 中的每一個 `<input>` / `<select>`：若該欄位在 Edit 模式下**沒有被 `disabled`**，它就必須出現在 `update` payload 中；若該欄位在 Edit 模式下不可修改，就應該在 UI 上明確 `disabled` 或隱藏，不可「畫面可選、存檔忽略」。

---

### PB-004：`String.replace("_", " ")` 只換第一個底線 & 未重用既有 Badge 元件

- **影響檔案**：`src/components/applications/ApplicationSettlementSection.tsx`
- **現象 / Symptom**：
  `synced_to_xero` 經過 `settlement.status.replace("_", " ")` 後顯示成 `"synced to_xero"`（第二個底線殘留），同時也未重用專案已建好的狀態徽章元件。
- **根因 / Root Cause**：
  JavaScript 的 `String.prototype.replace("_", " ")` 只會替換第一個匹配字元；且開發時手寫了純文字格式化，而非直接引用 `SettlementStatusBadge`。另外在 lookup 邏輯中，若 `application.settlementId` 指向已不存在的 ID，三元運算子不會 fallback 到 `getByReference(application.id)`。
- **錯誤寫法 vs 正確寫法**：
  ```tsx
  // ❌ 錯誤：只換第一個 '_'，且沒重用 Badge；三元運算子無 fallback
  const settlement = application.settlementId
    ? getById(application.settlementId)
    : getByReference(application.id);
  // ...
  {settlement.status.replace("_", " ")}

  // ✅ 正確：使用 ?? 做 fallback，並重用共享 Badge 元件
  const settlement =
    (application.settlementId ? getById(application.settlementId) : undefined) ??
    getByReference(application.id);
  // ...
  <SettlementStatusBadge status={settlement.status} />
  ```
- **預防規則 / Rule**：
  1. 顯示 enum / status 一律優先使用 `components/shared/` 對應的 Badge（或查表 `Record<Status, string>`），**禁止使用 `.replace("_", " ")` 湊顯示文字**（若真需字串替換請用 `replaceAll`）。
  2. ID lookup 有次要鍵（如 `referenceId`）時，用 `(id ? getById(id) : undefined) ?? getByReference(...)` 確保 fallback 生效。

---

## 二、已記錄 Bug 案例（M2 Review）

### PB-005：Edge Function Upsert 漏傳 NOT NULL 欄位 ＋ 無條件覆寫洗白既有資料

- **影響檔案**：`supabase/functions/public-apply/index.ts`
- **現象 / Symptom**：
  1. 回頭 KOL 再次申請 Campaign 時，對 `crm_entities` 走 `POST ...?on_conflict=workspace_id,code` 卻漏傳 `code`（`NOT NULL`），PostgREST 直接拋出 `23502` 導致回傳 `500`。
  2. `kol_profiles` 以 `POST` + `resolution=merge-duplicates` 無條件寫入預設值（`er: 0`、`tier: "Micro"`、`rate_card: "$0"`、`rating: 0`、`niches: []`、`posts: []`），導致既有 KOL 原本累積的貼文、評分與標籤被洗白。
- **根因 / Root Cause**：
  把「新建（INSERT）」和「更新（UPDATE）」混成同一個帶預設值的 `POST upsert` payload，忘記在 PostgREST 中 `POST` 會先驗證所有 `NOT NULL` 欄位，且 `merge-duplicates` 會直接用送去的欄位覆蓋既有列。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：對既有紀錄仍送完整預設值 POST upsert（少傳 code 直接炸 500，且洗掉 posts/rating/tags）
  await rest(config, restPath("crm_entities", { on_conflict: "workspace_id,code" }), {
    method: "POST",
    body: { workspace_id, type: "kol", name, whatsapp, email, tags: [] },
    prefer: "resolution=merge-duplicates",
  });

  // ✅ 正確：既有紀錄一律走 PATCH（僅更新允許變動的欄位）；全新紀錄才走 POST
  if (entity) {
    await rest(config, restPath("crm_entities", { id: "eq." + entity.id }), {
      method: "PATCH",
      body: { name, whatsapp, email, updated_at: new Date().toISOString() },
    });
  }
  // kol_profiles 同理：profileOfEntity 存在時只 PATCH followers 與合併後的 platforms
  ```
- **預防規則 / Rule**：
  **新增與更新必須分流。** 針對既有 CRM 紀錄的公開表單回填，一律用 `PATCH` 只更新聯絡方式與合併陣列（如 `platforms`），絕對不可用帶初始預設值（`posts: []`、`tags: []`、`rating: 0`）的 `POST upsert` 覆蓋既有檔案。

---

### PB-006：前後端必填驗證不一致 ＋ Error Code 映射漏鍵導致靜默失敗

- **影響檔案**：`src/components/public/ApplicationForm.tsx` vs `supabase/functions/public-apply/index.ts`
- **現象 / Symptom**：
  前端 `Followers (approx.)` 未設 `required`，但後端 `REQUIRED_FIELDS` 包含 `"followers"`，留空送出時後端回傳 `400 { reason: "missing_fields" }`；而前端 `rejectionCopy` 字典缺少 `"missing_fields"` 且沒有 `?? fallback`，導致 `setError(undefined)` — 使用者按送出後畫面完全沒有任何錯誤提示。
- **根因 / Root Cause**：
  1. 表單欄位必填性（UI `required` + 前端 validation）與後端 `REQUIRED_FIELDS` 沒對齊。
  2. 錯誤碼查表（`rejectionCopy[result.reason]`）假設每個後端 reason 都在表內，未加 fallback。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：少對齊一個必填欄，且字典查無鍵時 setError(undefined)
  if (!result.ok || !result.applicationId) {
    setError(rejectionCopy[result.reason ?? "server_error"]);
    return;
  }

  // ✅ 正確：前後端必填欄位 1:1 對齊，字典補齊所有 reason 並強制 ?? fallback
  if (!result.ok || !result.applicationId) {
    setError(
      rejectionCopy[result.reason ?? "server_error"] ?? rejectionCopy.server_error,
    );
    return;
  }
  ```
- **預防規則 / Rule**：
  後端 `REQUIRED_FIELDS` 每一項都必須對應前端 `required` 屬性與送出前檢查；所有錯誤碼查表一律補齊所有 enum 鍵並加上 `?? fallbackMessage`，嚴禁出現 `setError(undefined)` 的靜默失敗。

---

### PB-007：`SECURITY DEFINER` Helper 接收外部 `user_id` 參數導致跨租戶探測風險

- **影響檔案**：`supabase/migrations/0001_legionone_m2_core.sql`（`workspace_member_role`、`guard_locked_settlement`、`anon` grants）
- **現象 / Symptom**：
  `public.workspace_member_role(p_workspace_id uuid, p_user_id uuid)` 是 `SECURITY DEFINER` 且開放給 `authenticated` 呼叫，但它直接信任傳入的 `p_user_id` 參數而非內部強制比對 `auth.uid()`，任何已登入用戶皆可直接透過 RPC 探測其他用戶在任意 workspace 的角色。另 `guard_locked_settlement()` 漏設 `search_path`，且 `revoke all ... from anon` 漏掉 `public.workspaces`。
- **根因 / Root Cause**：
  撰寫給 RLS policy 使用的 `SECURITY DEFINER` function 時，順手開了 `p_user_id` 參數，忽略該函式在 `public` schema 下也會暴露給 `authenticated` 透過 PostgREST RPC 直接呼叫。
- **錯誤寫法 vs 正確寫法**：
  ```sql
  -- ❌ 錯誤：由呼叫端傳入 user_id，可被用於跨用戶角色探測
  create function public.workspace_member_role(p_workspace_id uuid, p_user_id uuid)
  returns text language sql stable security definer
  set search_path = public, pg_temp as $$
    select wm.role from public.workspace_members wm
    where wm.workspace_id = p_workspace_id and wm.user_id = p_user_id limit 1;
  $$;

  -- ✅ 正確：只接收 workspace_id，永遠在函式內部綁定 (select auth.uid())
  create function public.workspace_member_role(p_workspace_id uuid)
  returns text language sql stable security definer
  set search_path = public, pg_temp as $$
    select wm.role from public.workspace_members wm
    where wm.workspace_id = p_workspace_id and wm.user_id = (select auth.uid()) limit 1;
  $$;
  ```
- **預防規則 / Rule**：
  1. 任何 `SECURITY DEFINER` 函式都必須固定加上 `set search_path = public, pg_temp`。
  2. 用於權限/角色判斷的 RPC 或 RLS helper **嚴禁從參數接收 `user_id`**，一律在函式內直接讀取 `(select auth.uid())`。
  3. Migration 的 `revoke all ... from anon` 清單必須與建表清單 100% 核對，一張都不能漏。

---

### PB-008：登入後異步載入 Workspace 閃現錯誤頁 ＋ 登出未清空常駐 Context 記憶體

- **影響檔案**：`src/context/AuthContext.tsx`、`KolContext.tsx`、`CampaignsContext.tsx`、`ApplicationsContext.tsx`、`CrmEntitiesContext.tsx`、`SettlementsContext.tsx`
- **現象 / Symptom**：
  1. 使用者登入後，`session` 先就緒而 `loadWorkspaces()` 還在抓資料，導致 `loading` 提前變為 `false`、`activeWorkspaceId` 仍為 `null`，畫面短暫閃現 `"No workspace yet"` 錯誤頁。
  2. `KolProvider`、`CampaignsProvider`、`ApplicationsProvider` 位於 `<DashboardGate>` 外層，登出時不會 unmount；若 `repo` 變為 `null` 時沒有主動清空 state，同一瀏覽器切換另一租戶帳號時，前一個租戶的資料會短暫殘留在記憶體裡。
- **根因 / Root Cause**：
  `AuthContext` 的 `loading` 只追蹤 `getSession()`（`ready`），未納入後續異步 `loadWorkspaces`（`workspacesLoading`）；而外層資料 Context 的 `useEffect` 在 `if (!repo) return;` 時直接提早結束，未在 multi-tenant 模式下重置 React state。
- **錯誤寫法 vs 正確寫法**：
  ```ts
  // ❌ 錯誤：session 一回來就當作載入完成；登出 repo 變 null 時沒清空 React state
  loading: !ready
  // ...
  useEffect(() => {
    if (!repo) return;
    ...
  }, [repo]);

  // ✅ 正確：loading 涵蓋 workspacesLoading；!repo 且為 Supabase 模式時立刻歸零
  loading: !ready || workspacesLoading
  // ...
  useEffect(() => {
    if (!repo) {
      if (isSupabaseConfigured) setKols([]);
      return;
    }
    ...
  }, [repo]);
  ```
- **預防規則 / Rule**：
  Auth Gate 的 `loading` 狀態必須涵蓋「完成身份驗證 + 載入完預設租戶（Workspace）」整條鏈路；所有在 `Router` / `Gate` 外層常駐的資料 Context，當 `repo` 切回 `null`（登出或切換無權限）時，必須明確清空 React 記憶體中的租戶資料。

---

## 三、Coder 收工前自檢清單（Pre-Review Checklist）

在呼叫 `npm run lint` / `npm run build` 交差前，請逐項核對：

1. **ID / Slug 生成**：
   - 解析流水號的 `prefix` 是否包含分隔符（例如 `"-"`）？
   - 是否過濾 `Number.isFinite(n) && n > 0`？
   - 推演「已有 `-001`、`-002` 時再連續新增兩筆」是否完全不撞號？
2. **Create / Edit 表單對齊**：
   - 表單中每一個未 `disabled` 的欄位，是否都同時送進 `create` 與 `update` payload？
   - 可選子物件（如 `payoutDetails`）的 guard 條件，是否涵蓋該子物件的所有欄位？
   - 前後端 `REQUIRED_FIELDS` 是否 1:1 對齊？錯誤碼查表是否覆蓋所有後端 reason 且有 `?? fallback`？
3. **Enum / Status 顯示**：
   - 是否重用 `src/components/shared/` 既有的 Badge 元件（`StatusBadge`、`SettlementStatusBadge`、`PlatformBadge`）？
   - 有沒有殘留單次 `.replace("_", " ")`？
4. **Supabase / Edge Function / 安全邊界**：
   - 更新既有紀錄是否改用 `PATCH` 只寫允許變動的欄位，避免帶預設值的 `POST upsert` 洗掉 CRM 資料？
   - `SECURITY DEFINER` 函式是否設定 `set search_path = public, pg_temp`，且不接收外部 `user_id`（固定綁 `auth.uid()`）？
   - `PublicLayout` / `PublicCampaignPage`（`#/c/:slug`）是否零引入 `AuthContext`、`CrmEntitiesContext`、`SettlementsContext`？
   - 登出或切換帳號時，`AuthContext.loading` 是否涵蓋 workspace 載入，且常駐 Context 記憶體是否清空？
   - 不可變狀態（如 `locked` / `synced_to_xero` / `paid`）的保護是否同時存在於 UI、Context 與 SQL Trigger？
5. **Build Gate**：
   - `npm run lint`（`tsc --noEmit`）與 `npm run lint:functions`（若有）Exit Code `0`，無任何 unused locals / parameters。
   - `npm run build` Exit Code `0`。
   - **嚴禁自行執行 `git commit` 或 `git push`。**
