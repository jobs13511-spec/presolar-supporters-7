(() => {
  const CFG = window.PRESOLAR_CONFIG || {};
  const HAS_SUPABASE = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase);
  const sb = HAS_SUPABASE ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY) : null;
  const STORAGE_KEY = "presolar_7_portal_v1";
  const BRANDING_KEY = "presolar_7_branding_v1";
  const DEADLINE_KEY = "presolar_7_m3_start_v1";

  const state = {
    supporters: [],
    publicMissions: [], // { supporterId, missionNumber, reelsUrl, profileLinkDone, isInspected, updatedAt }
    selectedSupporter: null, // { id, category, name, instaId }
    selectedMissionNumber: 1,
    boardSortKey: "default",
    boardSortDir: "asc",
    adminPassword: "",
    adminSupporters: [],
    adminMissions: [],
    adminConversions: [],
    adminUtmRows: [],
    adminUtmFirst: null,
    adminUtmLast: null,
    adminDropouts: null
  };

  const el = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function normalizeInsta(str) {
    return String(str ?? "").trim().replace(/^@+/, "").toLowerCase();
  }

  function isValidInstagramUrl(url) {
    if (!url) return true;
    return /^https?:\/\/(www\.)?instagram\.com\/.+/i.test(url.trim());
  }

  function formatNumber(n) {
    return Number(n || 0).toLocaleString("ko-KR");
  }

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }

  let toastTimer = null;
  function showToast(msg, isError = false) {
    const t = el("toast");
    t.textContent = msg;
    t.className = isError ? "toast error" : "toast";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add("hidden"), 3000);
  }

  function applyBrandingFromStorage() {
    try {
      if (!localStorage.getItem("presolar_logo_migrated_v2")) {
        const oldRaw = localStorage.getItem(BRANDING_KEY);
        if (oldRaw) {
          const oldParsed = JSON.parse(oldRaw);
          delete oldParsed.logoDataUrl;
          localStorage.setItem(BRANDING_KEY, JSON.stringify(oldParsed));
        }
        localStorage.setItem("presolar_logo_migrated_v2", "1");
      }
      const raw = localStorage.getItem(BRANDING_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved.logoDataUrl) el("brandLogoImg").src = saved.logoDataUrl;
      if (saved.bannerDataUrl) el("heroBannerImg").src = saved.bannerDataUrl;
    } catch (_) {}
  }

  function saveBrandingKey(field, value) {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(BRANDING_KEY) || "{}");
    } catch (_) {}
    if (value) saved[field] = value;
    else delete saved[field];
    localStorage.setItem(BRANDING_KEY, JSON.stringify(saved));
    applyBrandingFromStorage();
  }

  function handleImageUpload(inputEl, field, label) {
    const file = inputEl.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      saveBrandingKey(field, reader.result);
      showToast(`${label} 이미지가 변경되었습니다.`);
    };
    reader.readAsDataURL(file);
  }

  // --- Demo LocalStorage Store ---
  function loadLocalDb() {
    let db = null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.supporters) && parsed.supporters.length > 0) {
          db = parsed;
        }
      } catch (_) {}
    }
    if (!db) {
      db = {
        supporters: (window.SUPPORTERS_SEED || []).map((s) => ({
          ...s,
          followers: s.followers || 0,
          adminNote: ""
        })),
        missions: []
      };
    }
    // Merge verified initial mission seeds if missing or 0
    const seeds = window.INITIAL_MISSIONS_SEED || [];
    let changed = !raw;
    for (const sup of db.supporters) {
      if (sup.followers === undefined) {
        sup.followers = 0;
        changed = true;
      }
      const seedSup = (window.SUPPORTERS_SEED || []).find((s) => s.id === sup.id);
      if (seedSup) {
        if (sup.instaId !== seedSup.instaId) {
          sup.instaId = seedSup.instaId;
          changed = true;
        }
        if (seedSup.followers && Number(sup.followers || 0) === 0) {
          sup.followers = seedSup.followers;
          changed = true;
        }
      }
    }
    for (const seed of seeds) {
      const idx = db.missions.findIndex(
        (m) => m.supporterId === seed.supporterId && m.missionNumber === seed.missionNumber
      );
      if (idx < 0) {
        db.missions.push({ ...seed, updatedAt: new Date().toISOString() });
        changed = true;
      } else {
        const cur = db.missions[idx];
        if (Number(cur.viewCount || 0) === 0 && seed.viewCount) {
          cur.viewCount = seed.viewCount;
          changed = true;
        }
        if (Number(cur.likeCount || 0) === 0 && seed.likeCount) {
          cur.likeCount = seed.likeCount;
          changed = true;
        }
        if (Number(cur.commentCount || 0) === 0 && seed.commentCount) {
          cur.commentCount = seed.commentCount;
          changed = true;
        }
        if (!cur.reelsUrl && seed.reelsUrl) {
          cur.reelsUrl = seed.reelsUrl;
          changed = true;
        }
      }
    }
    if (changed) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    }
    return db;
  }

  function saveLocalDb(db) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
  }

  // --- Data API Abstraction ---
  async function fetchPublicBoard() {
    if (HAS_SUPABASE) {
      const { data, error } = await sb.rpc("get_public_board");
      if (error) throw error;
      state.supporters = data.supporters || [];
      state.publicMissions = data.missions || [];
      return;
    }
    const db = loadLocalDb();
    state.supporters = db.supporters.map(({ id, category, name, instaId }) => ({ id, category, name, instaId }));
    state.publicMissions = db.missions
      .filter((m) => m.reelsUrl || m.profileLinkDone)
      .map(({ supporterId, missionNumber, reelsUrl, profileLinkDone, isInspected, updatedAt }) => ({
        supporterId,
        missionNumber,
        reelsUrl,
        profileLinkDone,
        isInspected,
        updatedAt
      }));
  }

  async function saveSupporterMission(supporterId, missionNumber, reelsUrl, profileLinkDone) {
    const cleanUrl = reelsUrl.trim();
    if (cleanUrl && !isValidInstagramUrl(cleanUrl)) {
      throw new Error("올바른 인스타그램 URL을 입력해 주세요. (예: https://www.instagram.com/reel/...)");
    }

    if (HAS_SUPABASE) {
      const { error } = await sb.rpc("submit_supporter_mission", {
        p_supporter_id: supporterId,
        p_mission_number: missionNumber,
        p_reels_url: cleanUrl,
        p_profile_link_done: profileLinkDone
      });
      if (error) throw error;
      await fetchPublicBoard();
      return;
    }

    const db = loadLocalDb();
    const sup = db.supporters.find((s) => s.id === supporterId);
    if (!sup) {
      throw new Error("서포터즈 정보를 찾을 수 없습니다.");
    }
    const idx = db.missions.findIndex((m) => m.supporterId === supporterId && m.missionNumber === missionNumber);
    const now = new Date().toISOString();
    if (idx >= 0) {
      db.missions[idx] = { ...db.missions[idx], reelsUrl: cleanUrl, profileLinkDone, updatedAt: now };
    } else {
      db.missions.push({
        supporterId,
        missionNumber,
        reelsUrl: cleanUrl,
        profileLinkDone,
        isInspected: false,
        viewCount: 0,
        likeCount: 0,
        commentCount: 0,
        updatedAt: now
      });
    }
    saveLocalDb(db);
    await fetchPublicBoard();
  }

  async function fetchAdminDashboard(password) {
    if (HAS_SUPABASE) {
      const { data, error } = await sb.rpc("admin_get_dashboard", { p_password: password });
      if (error) throw error;
      state.adminSupporters = data.supporters || [];
      state.adminMissions = data.missions || [];
      state.adminConversions = data.conversions || [];
      state.adminUtmRows = data.utmRows || [];
      state.adminUtmFirst = data.utmFirst || null;
      state.adminUtmLast = data.utmLast || null;
      state.adminDropouts = data.dropouts || null;
      return;
    }
    throw new Error("실시간 DB(Supabase)가 연결되어 있지 않습니다.");
  }

  async function updateAdminMissionMetrics(supporterId, missionNumber, viewCount, likeCount, commentCount, isInspected, isLate = null) {
    const cleanViews = Math.max(0, parseInt(viewCount, 10) || 0);
    const cleanLikes = Math.max(0, parseInt(likeCount, 10) || 0);
    const cleanComments = Math.max(0, parseInt(commentCount, 10) || 0);
    if (HAS_SUPABASE) {
      const { error } = await sb.rpc("admin_update_mission_metrics", {
        p_password: state.adminPassword,
        p_supporter_id: supporterId,
        p_mission_number: missionNumber,
        p_view_count: cleanViews,
        p_like_count: cleanLikes,
        p_comment_count: cleanComments,
        p_is_inspected: Boolean(isInspected),
        p_is_late: isLate
      });
      if (error) throw error;
      await fetchAdminDashboard(state.adminPassword);
      return;
    }
    throw new Error("실시간 DB(Supabase)가 연결되어 있지 않습니다.");
  }

  async function updateAdminSupporterMeta(supporterId, followers, adminNote, conversionAmount = null) {
    const cleanFollowers = Math.max(0, parseInt(followers, 10) || 0);
    const cleanConv = conversionAmount === null ? null : Math.max(0, parseInt(conversionAmount, 10) || 0);
    if (HAS_SUPABASE) {
      const { error } = await sb.rpc("admin_update_supporter_meta", {
        p_password: state.adminPassword,
        p_supporter_id: supporterId,
        p_followers: cleanFollowers,
        p_admin_note: adminNote,
        p_conversion_amount: cleanConv
      });
      if (error) throw error;
      await fetchAdminDashboard(state.adminPassword);
      return;
    }
    throw new Error("실시간 DB(Supabase)가 연결되어 있지 않습니다.");
  }

  async function upsertAdminConversion(conversionId, supporterId, missionNumber, amount, memo) {
    const { error } = await sb.rpc("admin_upsert_conversion", {
      p_password: state.adminPassword,
      p_conversion_id: conversionId || null,
      p_supporter_id: Number(supporterId),
      p_mission_number: missionNumber ? Number(missionNumber) : null,
      p_amount: Math.max(0, parseInt(amount, 10) || 0),
      p_memo: memo || ""
    });
    if (error) throw error;
    await fetchAdminDashboard(state.adminPassword);
  }

  async function deleteAdminConversion(conversionId) {
    const { error } = await sb.rpc("admin_delete_conversion", {
      p_password: state.adminPassword,
      p_conversion_id: Number(conversionId)
    });
    if (error) throw error;
    await fetchAdminDashboard(state.adminPassword);
  }

  async function importAdminUtmRows(rows) {
    const { data, error } = await sb.rpc("admin_import_utm", {
      p_password: state.adminPassword,
      p_rows: rows
    });
    if (error) throw error;
    await fetchAdminDashboard(state.adminPassword);
    return data;
  }

  function switchAdminSubtab(target) {
    document.querySelectorAll(".admin-subtab-btn").forEach((b) => b.classList.toggle("active", b.dataset.adminSub === target));
    ["utm", "performance", "dropouts", "public-board"].forEach((name) => {
      el(`admin-sub-${name}`)?.classList.toggle("hidden", name !== target);
    });
  }

  function renderConversionModal() {
    const list = state.adminConversions || [];
    const totalAmt = list.reduce((sum, c) => sum + Number(c.amount || 0), 0);
    el("convModalSummary").textContent = `총 ${list.length}건 · 합계 ${formatNumber(totalAmt)}원`;

    const supSel = el("convAddSupporter");
    if (supSel && supSel.options.length === 0) {
      supSel.innerHTML = state.adminSupporters
        .map((s) => `<option value="${s.id}">${s.id}. ${escapeHtml(s.name)} (@${escapeHtml(s.instaId)})</option>`)
        .join("");
    }

    const tbody = el("convModalTableBody");
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="center-col muted" style="padding:20px;">등록된 구매 전환 내역이 없습니다.</td></tr>`;
      return;
    }

    tbody.innerHTML = list.map((c) => {
      const mOptions = `<option value="" ${c.missionNumber == null ? "selected" : ""}>미지정</option>` +
        Array.from({ length: 10 }, (_, i) => `<option value="${i + 1}" ${Number(c.missionNumber) === i + 1 ? "selected" : ""}>미션 ${i + 1}</option>`).join("");
      return `
        <tr>
          <td><strong>${escapeHtml(c.name)}</strong></td>
          <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(c.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(c.instaId)}</a></td>
          <td><select class="conv-row-mission" data-cid="${c.id}" data-sid="${c.supporterId}" style="min-width:96px;padding:5px 7px;font-size:12.5px;">${mOptions}</select></td>
          <td class="center-col"><input class="view-input hl-conv conv-row-amount" type="number" min="0" step="100" data-cid="${c.id}" data-sid="${c.supporterId}" value="${c.amount || 0}" /></td>
          <td><input class="note-input conv-row-memo" type="text" data-cid="${c.id}" data-sid="${c.supporterId}" value="${escapeHtml(c.memo || "")}" placeholder="메모" /></td>
          <td class="center-col"><button class="btn btn-outline btn-sm conv-del-btn" data-cid="${c.id}" type="button" style="padding:4px 9px;color:var(--danger);">삭제</button></td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll(".conv-row-mission, .conv-row-amount, .conv-row-memo").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const cid = Number(inp.dataset.cid);
        const sid = Number(inp.dataset.sid);
        const row = inp.closest("tr");
        const mVal = row.querySelector(".conv-row-mission")?.value || null;
        const aVal = row.querySelector(".conv-row-amount")?.value ?? 0;
        const memoVal = row.querySelector(".conv-row-memo")?.value ?? "";
        try {
          await upsertAdminConversion(cid, sid, mVal, aVal, memoVal);
          renderConversionModal();
          renderAdminDashboard();
          showToast("구매 전환 내역이 수정되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    tbody.querySelectorAll(".conv-del-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!confirm("이 구매 전환 내역을 삭제할까요?")) return;
        try {
          await deleteAdminConversion(btn.dataset.cid);
          renderConversionModal();
          renderAdminDashboard();
          showToast("삭제되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  // --- UI Helpers ---
  function getPublicMissionMap(supporterId) {
    const map = {};
    for (const m of state.publicMissions) {
      if (m.supporterId === supporterId) {
        map[m.missionNumber] = m;
      }
    }
    return map;
  }

  function getAdminMissionMap(supporterId) {
    const map = {};
    for (const m of state.adminMissions) {
      if (m.supporterId === supporterId) {
        map[m.missionNumber] = m;
      }
    }
    return map;
  }

  function renderSupporterDropdown() {
    const datalist = el("supporterNameList");
    datalist.innerHTML = state.supporters
      .map((s) => `<option value="${escapeHtml(s.name)}">${s.id}. ${escapeHtml(s.category)}</option>`)
      .join("");
  }

  function renderMissionRadioList() {
    const group = el("missionRadioGroup");
    const map = state.selectedSupporter ? getPublicMissionMap(state.selectedSupporter.id) : {};
    group.innerHTML = "";

    for (let i = 1; i <= 10; i++) {
      const m = map[i];
      const isChecked = state.selectedMissionNumber === i;
      const badge = m?.isInspected
        ? `<span class="status-pill inspected">검수완료</span>`
        : m?.reelsUrl
          ? `<span class="status-pill submitted">제출됨</span>`
          : `<span class="status-pill">미제출</span>`;

      const label = document.createElement("label");
      label.className = `radio-option ${isChecked ? "selected" : ""}`;
      label.innerHTML = `
        <span class="radio-option-left">
          <input type="radio" name="missionNumberRadio" value="${i}" ${isChecked ? "checked" : ""} />
          <span>미션 ${i}</span>
        </span>
        ${state.selectedSupporter ? badge : ""}
      `;
      label.querySelector("input").addEventListener("change", () => {
        state.selectedMissionNumber = i;
        renderMissionRadioList();
        syncFormWithSelectedMission();
      });
      group.appendChild(label);
    }
  }

  function syncFormWithSelectedMission() {
    const sup = state.selectedSupporter;
    const mNum = state.selectedMissionNumber;
    const urlInput = el("missionUrlInput");
    const hint = el("existingSubmissionHint");
    const updatedEl = el("formLastUpdated");
    const openBtn = el("openExistingUrlBtn");
    const submitBtn = el("submitMissionFormBtn");
    const radios = document.querySelectorAll('input[name="profileLinkStatus"]');

    if (!sup) {
      urlInput.value = "";
      radios.forEach((r) => { r.checked = r.value === "pending"; });
      hint.textContent = "";
      updatedEl.textContent = "";
      openBtn.classList.add("hidden");
      submitBtn.textContent = "제출하기";
      return;
    }

    const m = getPublicMissionMap(sup.id)[mNum];
    if (m && (m.reelsUrl || m.profileLinkDone)) {
      urlInput.value = m.reelsUrl || "";
      radios.forEach((r) => { r.checked = r.value === (m.profileLinkDone ? "done" : "pending"); });
      hint.textContent = `미션 ${mNum} 기존 제출 내역이 불러와졌습니다. 수정 후 저장할 수 있습니다.`;
      hint.className = "field-msg success";
      updatedEl.textContent = m.updatedAt ? `최근 저장: ${formatDate(m.updatedAt)}` : "";
      if (m.reelsUrl) {
        openBtn.href = m.reelsUrl;
        openBtn.classList.remove("hidden");
      } else {
        openBtn.classList.add("hidden");
      }
      submitBtn.textContent = "수정 저장";
    } else {
      urlInput.value = "";
      radios.forEach((r) => { r.checked = r.value === "pending"; });
      hint.textContent = `미션 ${mNum}은 아직 미제출 상태입니다.`;
      hint.className = "field-msg";
      updatedEl.textContent = "";
      openBtn.classList.add("hidden");
      submitBtn.textContent = "제출하기";
    }
  }

  function toggleBoardSort(key) {
    if (state.boardSortKey === key) {
      if (state.boardSortDir === "asc") state.boardSortDir = "desc";
      else {
        state.boardSortKey = "default";
        state.boardSortDir = "asc";
      }
    } else {
      state.boardSortKey = key;
      state.boardSortDir = "asc";
    }
    renderPublicBoard();
  }

  function sortIndicator(key) {
    if (state.boardSortKey !== key) return `<span class="sort-ind" style="opacity:0.35">↕</span>`;
    return `<span class="sort-ind">${state.boardSortDir === "asc" ? "▲" : "▼"}</span>`;
  }

  function renderPublicBoard() {
    const cat = el("boardCategoryFilter").value;
    const mFilter = el("boardMissionFilter").value;
    const sFilter = el("boardStatusFilter")?.value || "all";
    const q = el("boardSearchInput").value.trim().toLowerCase();

    const baseRows = state.supporters.filter((s) => {
      if (cat !== "all" && s.category !== cat) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.instaId.toLowerCase().includes(q) && String(s.id) !== q) return false;
      return true;
    }).map((s) => {
      const map = getPublicMissionMap(s.id);
      let doneCnt = 0;
      for (let i = 1; i <= 10; i++) {
        if (map[i]?.reelsUrl) doneCnt++;
      }
      return { ...s, map, doneCnt };
    });

    const statsEl = el("boardMissionStats");
    if (statsEl) {
      let doneN = 0;
      if (mFilter === "all") {
        doneN = baseRows.filter((s) => s.doneCnt > 0).length;
      } else {
        const mNum = Number(mFilter);
        doneN = baseRows.filter((s) => Boolean(s.map[mNum]?.reelsUrl)).length;
      }
      const missN = baseRows.length - doneN;
      statsEl.innerHTML = `<span class="stat-done">완료자: ${doneN}명</span><span>·</span><span class="stat-miss">미완료자: ${missN}명</span>`;
    }

    const rows = baseRows.filter((s) => {
      if (sFilter === "all") return true;
      if (mFilter === "all") {
        return sFilter === "completed" ? s.doneCnt > 0 : s.doneCnt === 0;
      }
      const mNum = Number(mFilter);
      const isDone = Boolean(s.map[mNum]?.reelsUrl);
      return sFilter === "completed" ? isDone : !isDone;
    });

    if (state.boardSortKey !== "default") {
      const dir = state.boardSortDir === "asc" ? 1 : -1;
      const key = state.boardSortKey;
      const mNum = mFilter === "all" ? 0 : Number(mFilter);
      rows.sort((a, b) => {
        let va, vb;
        if (key === "category") { va = a.category; vb = b.category; }
        else if (key === "name") { va = a.name; vb = b.name; }
        else if (key === "instaId") { va = a.instaId.toLowerCase(); vb = b.instaId.toLowerCase(); }
        else if (key === "doneCnt") { return (a.doneCnt - b.doneCnt) * dir || a.id - b.id; }
        else if (key.startsWith("m_")) {
          const n = Number(key.slice(2));
          va = a.map[n]?.reelsUrl ? 1 : 0;
          vb = b.map[n]?.reelsUrl ? 1 : 0;
          return (va - vb) * dir || a.id - b.id;
        }
        else if (key === "status" && mNum) {
          va = a.map[mNum]?.reelsUrl ? 1 : 0;
          vb = b.map[mNum]?.reelsUrl ? 1 : 0;
          return (va - vb) * dir || a.id - b.id;
        }
        else if (key === "profile" && mNum) {
          va = a.map[mNum]?.profileLinkDone ? 1 : 0;
          vb = b.map[mNum]?.profileLinkDone ? 1 : 0;
          return (va - vb) * dir || a.id - b.id;
        }
        else if (key === "url" && mNum) {
          va = a.map[mNum]?.reelsUrl || "";
          vb = b.map[mNum]?.reelsUrl || "";
        }
        if (typeof va === "string" && typeof vb === "string") {
          return va.localeCompare(vb, "ko") * dir || a.id - b.id;
        }
        return a.id - b.id;
      });
    }

    const head = el("publicBoardHead");
    const body = el("publicBoardBody");

    if (mFilter === "all") {
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th class="sortable-th" data-sort="category">분류${sortIndicator("category")}</th>
          <th class="sortable-th" data-sort="name">이름${sortIndicator("name")}</th>
          <th class="sortable-th" data-sort="instaId">인스타 아이디${sortIndicator("instaId")}</th>
          <th class="center-col sortable-th" data-sort="doneCnt">진행률${sortIndicator("doneCnt")}</th>
          ${Array.from({ length: 10 }, (_, i) => `<th class="center-col sortable-th" data-sort="m_${i + 1}">M${i + 1}${sortIndicator(`m_${i + 1}`)}</th>`).join("")}
        </tr>
      `;
      body.innerHTML = rows.map((s, idx) => {
        const cells = [];
        for (let i = 1; i <= 10; i++) {
          const m = s.map[i];
          if (m?.reelsUrl) {
            cells.push(`<td class="center-col"><a class="ox-badge done" href="${escapeHtml(m.reelsUrl)}" target="_blank" rel="noopener noreferrer" title="미션 ${i} 릴스 보기">O</a></td>`);
          } else {
            cells.push(`<td class="center-col"><span class="ox-badge empty">-</span></td>`);
          }
        }
        const catCls = s.category.includes("임산부") ? "cat-badge pregnant" : "cat-badge";
        return `
          <tr>
            <td class="num-col">${idx + 1}</td>
            <td><span class="${catCls}">${escapeHtml(s.category)}</span></td>
            <td><strong>${escapeHtml(s.name)}</strong></td>
            <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(s.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(s.instaId)}</a></td>
            <td class="center-col"><strong>${s.doneCnt} / 10</strong></td>
            ${cells.join("")}
          </tr>
        `;
      }).join("");
    } else {
      const mNum = Number(mFilter);
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th class="sortable-th" data-sort="category">분류${sortIndicator("category")}</th>
          <th class="sortable-th" data-sort="name">이름${sortIndicator("name")}</th>
          <th class="sortable-th" data-sort="instaId">인스타 아이디${sortIndicator("instaId")}</th>
          <th class="center-col sortable-th" data-sort="status">진행 현황${sortIndicator("status")}</th>
          <th class="center-col sortable-th" data-sort="profile">프로필/개별 링크${sortIndicator("profile")}</th>
          <th class="sortable-th" data-sort="url">업로드 URL (미션 ${mNum})${sortIndicator("url")}</th>
        </tr>
      `;
      body.innerHTML = rows.map((s, idx) => {
        const m = s.map[mNum];
        const hasUrl = Boolean(m?.reelsUrl);
        const catCls = s.category.includes("임산부") ? "cat-badge pregnant" : "cat-badge";
        return `
          <tr>
            <td class="num-col">${idx + 1}</td>
            <td><span class="${catCls}">${escapeHtml(s.category)}</span></td>
            <td><strong>${escapeHtml(s.name)}</strong></td>
            <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(s.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(s.instaId)}</a></td>
            <td class="center-col">${hasUrl ? `<span class="ox-badge done">O</span>` : `<span class="ox-badge empty">-</span>`}</td>
            <td class="center-col">${m?.profileLinkDone ? `<span class="ox-badge done">O</span>` : `<span class="ox-badge empty">-</span>`}</td>
            <td>${hasUrl ? `<a class="insta-link" href="${escapeHtml(m.reelsUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.reelsUrl)}</a>` : `<span class="muted">미제출</span>`}</td>
          </tr>
        `;
      }).join("");
    }

    head.querySelectorAll("th.sortable-th").forEach((th) => {
      th.addEventListener("click", () => toggleBoardSort(th.dataset.sort));
    });
  }

  // --- Admin Dashboard ---
  function getMissionDeadline(mNum) {
    if (mNum < 3) return null;
    const baseStr = el("m3StartDateInput")?.value || localStorage.getItem(DEADLINE_KEY) || "2026-12-28";
    const base = new Date(`${baseStr}T00:00:00`);
    if (Number.isNaN(base.getTime())) return null;
    // Monday start -> Sunday 23:59:59 (+6 days)
    const end = new Date(base.getTime() + ((mNum - 3) * 7 + 6) * 86400000);
    end.setHours(23, 59, 59, 999);
    return end;
  }

  function isMissionLate(mNum, missionObj) {
    if (missionObj?.isLate) return true;
    if (mNum === 1) return !missionObj?.reelsUrl;
    if (mNum === 2) return false; // 미션 2 진행 중
    if (!missionObj?.reelsUrl || !missionObj?.updatedAt) return false;
    const dl = getMissionDeadline(mNum);
    if (!dl) return false;
    return new Date(missionObj.updatedAt).getTime() > dl.getTime();
  }

  function getViewHighlightInfo(mNum, viewCount, m1ViewCount) {
    const v = Number(viewCount || 0);
    const m1 = Number(m1ViewCount || 0);
    const isTier1 = v >= 1000;
    const isTier2 = mNum >= 2 && v >= 500 && v > m1;
    let cls = "";
    if (isTier1 && isTier2) cls = "hl-both";
    else if (isTier1) cls = "hl-tier1";
    else if (isTier2) cls = "hl-tier2";
    return { cls, isTier1, isTier2 };
  }

  function renderDropoutManagement() {
    const ds = state.adminDropouts || { applied: 0, kakaoJoined: 0, activeNow: 0, droppedOut: 0, byStage: [], reasons: [] };
    const joinRate = ds.applied > 0 ? ((ds.kakaoJoined / ds.applied) * 100).toFixed(1) : "0.0";
    const activeRate = ds.applied > 0 ? ((ds.activeNow / ds.applied) * 100).toFixed(1) : "0.0";
    const dropRate = ds.kakaoJoined > 0 ? ((ds.droppedOut / ds.kakaoJoined) * 100).toFixed(1) : "0.0";

    el("dropoutKpiGrid").innerHTML = `
      <div class="kpi-card"><span>지원 인원</span><strong>${ds.applied}명</strong></div>
      <div class="kpi-card kpi-brown"><span>카톡 입장</span><strong>${ds.kakaoJoined}명 <small>${joinRate}%</small></strong></div>
      <div class="kpi-card kpi-accent"><span>현재 진행 인원</span><strong>${ds.activeNow}명 <small>${activeRate}%</small></strong></div>
      <div class="kpi-card kpi-danger"><span>이탈 인원 (카톡 입장 기준)</span><strong style="color:var(--danger)">${ds.droppedOut}명 <small>${dropRate}%</small></strong></div>
    `;

    // Funnel visualization bar
    const unjoined = Math.max(0, ds.applied - ds.kakaoJoined);
    const activePct = ds.applied > 0 ? (ds.activeNow / ds.applied) * 100 : 0;
    const droppedPct = ds.applied > 0 ? (ds.droppedOut / ds.applied) * 100 : 0;
    const unjoinedPct = ds.applied > 0 ? (unjoined / ds.applied) * 100 : 0;
    if (el("dropoutFunnel")) {
      el("dropoutFunnel").innerHTML = `
        <div class="funnel-bar" role="img" aria-label="진행 ${ds.activeNow}명, 이탈 ${ds.droppedOut}명, 미입장 ${unjoined}명">
          <div class="funnel-seg active-seg" style="width:${activePct.toFixed(1)}%"></div>
          <div class="funnel-seg dropped-seg" style="width:${droppedPct.toFixed(1)}%"></div>
          <div class="funnel-seg unjoined-seg" style="width:${unjoinedPct.toFixed(1)}%"></div>
        </div>
        <div class="funnel-legend">
          <span class="funnel-legend-item"><i class="funnel-dot" style="background:var(--brand-brown)"></i>현재 진행 <strong>${ds.activeNow}명</strong> (<span class="funnel-pct">${activePct.toFixed(1)}%</span>)</span>
          <span class="funnel-legend-item"><i class="funnel-dot" style="background:var(--danger)"></i>이탈 <strong>${ds.droppedOut}명</strong> (<span class="funnel-pct">${dropRate}%</span> / 입장 기준)</span>
          <span class="funnel-legend-item"><i class="funnel-dot" style="background:#D4CCC0"></i>카톡 미입장 <strong>${unjoined}명</strong> (<span class="funnel-pct">${unjoinedPct.toFixed(1)}%</span>)</span>
        </div>
      `;
    }

    const totalSup = Math.max(1, state.adminSupporters.length || 81);
    const missionCounts = Array(11).fill(0);
    for (const m of state.adminMissions) {
      if (m.reelsUrl && m.missionNumber >= 1 && m.missionNumber <= 10) {
        missionCounts[m.missionNumber]++;
      }
    }
    const compStrip = el("dropoutMissionCompletions");
    compStrip.innerHTML = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      const cnt = missionCounts[n];
      const pct = Math.round((cnt / totalSup) * 100);
      return `
        <button type="button" class="m-total-box clickable ${cnt === 0 ? "is-empty" : ""}" data-jump-mission="${n}" title="미션 ${n} 전체 진행 현황 보기">
          <span>미션 ${n}</span>
          <strong>${cnt}명</strong>
          <div class="m-spark-track"><div class="m-spark-fill" style="width:${pct}%"></div></div>
          <div class="m-total-sub">${pct}% 완료</div>
        </button>
      `;
    }).join("");
    compStrip.querySelectorAll("[data-jump-mission]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mNum = btn.dataset.jumpMission;
        switchAdminSubtab("public-board");
        el("boardMissionFilter").value = mNum;
        renderPublicBoard();
      });
    });

    const maxVal = Math.max(4, ...ds.byStage.map((d) => d.count));
    if (el("dropoutGridlines")) {
      const steps = 4;
      el("dropoutGridlines").innerHTML = Array.from({ length: steps + 1 }, (_, i) => {
        const val = Math.round((maxVal * (steps - i)) / steps);
        return `<div class="dropout-gridline"><span>${val}</span></div>`;
      }).join("");
    }
    el("dropoutChart").innerHTML = ds.byStage.map((d) => {
      const pct = d.count > 0 ? Math.max(6, Math.round((d.count / maxVal) * 100)) : 0;
      const valBottom = d.count > 0 ? `calc(${pct}% + 6px)` : "8px";
      const barHtml = d.count > 0
        ? `<div class="dropout-bar-fill" style="height:${pct}%"></div>`
        : `<div class="dropout-bar-zero"></div>`;
      return `
        <div class="dropout-bar-col">
          <div class="dropout-bar-track">
            <span class="dropout-bar-val ${d.count === 0 ? "is-zero" : ""}" style="bottom:${valBottom}">${d.count}명</span>
            ${barHtml}
          </div>
          <span class="dropout-bar-lbl">${d.label}</span>
        </div>
      `;
    }).join("");

    const reasonCls = ["reason-accent", "reason-accent", "reason-danger"];
    el("dropoutReasonsList").innerHTML = ds.reasons.map((r, idx) => `
      <div class="reason-card ${reasonCls[idx] || ""}">
        <div class="reason-card-top">
          <span class="reason-stage">${escapeHtml(r.stage)}</span>
          <span class="reason-count">${escapeHtml(r.count)}</span>
        </div>
        <h4>${escapeHtml(r.title)}</h4>
        <p>${escapeHtml(r.desc)}</p>
      </div>
    `).join("");
  }

  function getAdminUtmMap(supporterId) {
    const map = {};
    for (const u of state.adminUtmRows) {
      if (Number(u.supporterId) === Number(supporterId)) {
        map[u.missionNumber] = u;
      }
    }
    return map;
  }

  function formatCtr(visits, views) {
    const v = Number(visits || 0);
    const vw = Number(views || 0);
    if (vw <= 0) return { text: "-", val: -1, cls: "" };
    const pct = (v / vw) * 100;
    const cls = pct >= 1.0 ? "high" : pct >= 0.3 ? "mid" : "";
    return { text: `${pct.toFixed(2)}%`, val: pct, cls };
  }

  function parseStatDate(rawVal) {
    if (rawVal == null || rawVal === "") return "";
    if (typeof rawVal === "number" && window.XLSX?.SSF?.parse_date_code) {
      const parsed = window.XLSX.SSF.parse_date_code(rawVal);
      if (parsed && parsed.y && parsed.m && parsed.d) {
        return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
      }
    }
    if (rawVal instanceof Date && !Number.isNaN(rawVal.getTime())) {
      return `${rawVal.getFullYear()}-${String(rawVal.getMonth() + 1).padStart(2, "0")}-${String(rawVal.getDate()).padStart(2, "0")}`;
    }
    const str = String(rawVal).trim();
    const m = str.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
    return "";
  }

  function matchSupporterByInsta(rawHandle) {
    const clean = normalizeInsta(rawHandle);
    if (!clean) return null;
    const exact = state.adminSupporters.find((s) => normalizeInsta(s.instaId) === clean);
    if (exact) return exact;
    const stripped = clean.replace(/[._]/g, "");
    const candidates = state.adminSupporters.filter((s) => normalizeInsta(s.instaId).replace(/[._]/g, "") === stripped);
    return candidates.length === 1 ? candidates[0] : null;
  }

  function renderUtmDashboard() {
    if (!state.adminPassword || !el("utmKpiGrid")) return;
    const supporters = state.adminSupporters;
    const mFilterVal = el("utmMissionFilter")?.value || "all";
    const selectedMNum = mFilterVal === "all" ? null : Number(mFilterVal);
    const cat = el("utmCategoryFilter")?.value || "all";
    const sort = el("utmSortSelect")?.value || "visits_desc";
    const q = (el("utmSearchInput")?.value || "").trim().toLowerCase();

    // Aggregate per-mission totals across all supporters
    const mStats = Array.from({ length: 11 }, () => ({ visits: 0, uv: 0, joins: 0, buys: 0, qty: 0, rev: 0, views: 0 }));
    for (const m of state.adminMissions) {
      const n = Number(m.missionNumber);
      if (n >= 1 && n <= 10) mStats[n].views += Number(m.viewCount || 0);
    }
    for (const u of state.adminUtmRows) {
      const n = Number(u.missionNumber);
      if (n >= 1 && n <= 10) {
        mStats[n].visits += Number(u.visits || 0);
        mStats[n].uv += Number(u.uv || 0);
        mStats[n].joins += Number(u.joins || 0);
        mStats[n].buys += Number(u.buys || 0);
        mStats[n].qty += Number(u.qty || 0);
        mStats[n].rev += Number(u.rev || 0);
      }
    }

    const totalScope = selectedMNum ? mStats[selectedMNum] : mStats.slice(1).reduce((acc, cur) => ({
      visits: acc.visits + cur.visits,
      uv: acc.uv + cur.uv,
      joins: acc.joins + cur.joins,
      buys: acc.buys + cur.buys,
      qty: acc.qty + cur.qty,
      rev: acc.rev + cur.rev,
      views: acc.views + cur.views
    }), { visits: 0, uv: 0, joins: 0, buys: 0, qty: 0, rev: 0, views: 0 });

    const overallCtr = formatCtr(totalScope.visits, totalScope.views);
    const buyRate = totalScope.uv > 0 ? ((totalScope.buys / totalScope.uv) * 100).toFixed(1) : "0.0";

    const getScopedConv = (supporterId, fallbackTotal = 0) => {
      const convRows = (state.adminConversions || []).filter((c) => Number(c.supporterId) === Number(supporterId));
      if (selectedMNum) {
        return convRows
          .filter((c) => Number(c.missionNumber) === selectedMNum)
          .reduce((sum, c) => sum + Number(c.amount || 0), 0);
      }
      if (convRows.length > 0) {
        return convRows.reduce((sum, c) => sum + Number(c.amount || 0), 0);
      }
      return Number(fallbackTotal || 0);
    };

    let manualConvTotal = 0;
    let manualConvCnt = 0;
    for (const s of supporters) {
      const amt = getScopedConv(s.id, s.conversionAmount);
      if (amt > 0) {
        manualConvTotal += amt;
        manualConvCnt++;
      }
    }

    const scopeLabel = selectedMNum ? ` (미션 ${selectedMNum})` : "";
    el("utmKpiGrid").innerHTML = `
      <div class="kpi-card kpi-brown"><span>총 방문 수${scopeLabel}</span><strong>${formatNumber(totalScope.visits)} <small>방문자 ${formatNumber(totalScope.uv)}명</small></strong></div>
      <div class="kpi-card kpi-accent"><span>클릭률 (방문 ÷ 조회수)</span><strong style="color:var(--accent)">${overallCtr.text} <small>조회수 ${formatNumber(totalScope.views)} 기준</small></strong></div>
      <div class="kpi-card"><span>총 결제수 (자사몰 UTM)</span><strong>${formatNumber(totalScope.buys)}건 <small>회원가입 ${formatNumber(totalScope.joins)}명</small></strong></div>
      <div class="kpi-card kpi-success"><span>UTM 결제금액</span><strong style="color:var(--success-text)">${formatNumber(totalScope.rev)}원 <small>전환율 ${buyRate}%</small></strong></div>
      <div id="openConversionModalCard" class="kpi-card kpi-success kpi-clickable" role="button" tabindex="0" title="클릭하여 구매 전환 상세 보기">
        <span>수동 구매 전환${scopeLabel}</span>
        <strong style="color:var(--success-text)">${formatNumber(manualConvTotal)}원 <small>${manualConvCnt}명</small></strong>
        <span class="kpi-click-hint">클릭하여 성함·미션별 상세 보기</span>
      </div>
    `;
    const convCard = el("openConversionModalCard");
    if (convCard) {
      const openConv = () => {
        renderConversionModal();
        el("conversionDetailModal").classList.remove("hidden");
      };
      convCard.addEventListener("click", openConv);
      convCard.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openConv(); } });
    }

    const dateTextEl = el("utmDateRangeText");
    if (dateTextEl) {
      dateTextEl.textContent = state.adminUtmFirst && state.adminUtmLast
        ? `집계 기간: ${state.adminUtmFirst} ~ ${state.adminUtmLast} · 서포터즈 7기(sp7)만 자동 추출`
        : "아직 업로드된 자사몰 UTM 데이터가 없습니다. 엑셀/CSV를 업로드해 주세요.";
    }

    const maxVisits = Math.max(1, ...mStats.slice(1).map((x) => x.visits));
    const strip = el("utmMissionStrip");
    if (strip) {
      strip.innerHTML = Array.from({ length: 10 }, (_, idx) => {
        const n = idx + 1;
        const st = mStats[n];
        const ctr = formatCtr(st.visits, st.views);
        const pct = st.visits > 0 ? Math.max(5, Math.round((st.visits / maxVisits) * 100)) : 0;
        const isPeak = st.visits > 0 && st.visits === maxVisits;
        const isSel = selectedMNum === n;
        return `
          <button type="button" class="m-total-box clickable ${isSel ? "is-selected" : (isPeak ? "is-peak" : "")} ${st.visits === 0 ? "is-empty" : ""}" data-utm-mission="${n}">
            <span>미션 ${n}</span>
            <strong>${formatNumber(st.visits)}</strong>
            <div class="m-spark-track"><div class="m-spark-fill" style="width:${pct}%"></div></div>
            <div class="m-total-sub">클릭 ${ctr.text} · 결제 ${st.buys}건</div>
          </button>
        `;
      }).join("");
      strip.querySelectorAll("[data-utm-mission]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const val = btn.dataset.utmMission;
          el("utmMissionFilter").value = el("utmMissionFilter").value === val ? "all" : val;
          renderUtmDashboard();
        });
      });
    }

    const rows = supporters.map((s) => {
      const mMap = getAdminMissionMap(s.id);
      const uMap = getAdminUtmMap(s.id);
      let views = 0, visits = 0, uv = 0, joins = 0, buys = 0, qty = 0, rev = 0;
      if (selectedMNum) {
        views = Number(mMap[selectedMNum]?.viewCount || 0);
        const u = uMap[selectedMNum];
        if (u) {
          visits = Number(u.visits || 0);
          uv = Number(u.uv || 0);
          joins = Number(u.joins || 0);
          buys = Number(u.buys || 0);
          qty = Number(u.qty || 0);
          rev = Number(u.rev || 0);
        }
      } else {
        for (let i = 1; i <= 10; i++) {
          views += Number(mMap[i]?.viewCount || 0);
          const u = uMap[i];
          if (u) {
            visits += Number(u.visits || 0);
            uv += Number(u.uv || 0);
            joins += Number(u.joins || 0);
            buys += Number(u.buys || 0);
            qty += Number(u.qty || 0);
            rev += Number(u.rev || 0);
          }
        }
      }
      const ctr = formatCtr(visits, views);
      return { ...s, views, visits, uv, joins, buys, qty, rev, ctr };
    }).filter((s) => {
      if (cat !== "all" && s.category !== cat) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.instaId.toLowerCase().includes(q) && String(s.id) !== q) return false;
      return true;
    });

    if (sort === "visits_desc") rows.sort((a, b) => b.visits - a.visits || b.rev - a.rev || b.views - a.views || a.id - b.id);
    else if (sort === "ctr_desc") rows.sort((a, b) => b.ctr.val - a.ctr.val || b.visits - a.visits || a.id - b.id);
    else if (sort === "rev_desc") rows.sort((a, b) => b.rev - a.rev || b.buys - a.buys || b.visits - a.visits || a.id - b.id);
    else if (sort === "buys_desc") rows.sort((a, b) => b.buys - a.buys || b.rev - a.rev || b.visits - a.visits || a.id - b.id);
    else if (sort === "views_desc") rows.sort((a, b) => b.views - a.views || b.visits - a.visits || a.id - b.id);
    else rows.sort((a, b) => a.id - b.id);

    const head = el("utmTableHead");
    const body = el("utmTableBody");
    const mTitle = selectedMNum ? ` (M${selectedMNum})` : "";
    head.innerHTML = `
      <tr>
        <th class="num-col">번호</th>
        <th>분류</th>
        <th>이름</th>
        <th>인스타 아이디</th>
        <th class="num-right">인스타 조회수${mTitle}</th>
        <th class="num-right">방문${mTitle}</th>
        <th class="num-right">방문자</th>
        <th class="center-col">클릭률</th>
        <th class="num-right">결제수</th>
        <th class="num-right">결제금액</th>
        <th class="num-right">회원가입</th>
      </tr>
    `;
    body.innerHTML = rows.map((s) => {
      const convAmt = getScopedConv(s.id, s.conversionAmount);
      const convTitle = selectedMNum
        ? `미션 ${selectedMNum} 수동 구매 전환 ${formatNumber(convAmt)}원`
        : `수동 구매 전환 ${formatNumber(convAmt)}원`;
      const convTag = convAmt > 0 ? `<span class="hl-tag conv" title="${convTitle}">수동 전환</span>` : "";
      return `
        <tr class="${convAmt > 0 ? "row-converted" : ""}">
          <td class="num-col">${s.id}</td>
          <td>${escapeHtml(s.category)}</td>
          <td><strong>${escapeHtml(s.name)}</strong>${convTag}</td>
          <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(s.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(s.instaId)}</a></td>
          <td class="num-right ${s.views === 0 ? "utm-empty-cell" : ""}">${formatNumber(s.views)}</td>
          <td class="num-right ${s.visits > 0 ? "visits-cell" : "utm-empty-cell"}">${formatNumber(s.visits)}</td>
          <td class="num-right ${s.uv === 0 ? "utm-empty-cell" : ""}">${formatNumber(s.uv)}</td>
          <td class="center-col">${s.ctr.val >= 0 ? `<span class="ctr-pill ${s.ctr.cls}">${s.ctr.text}</span>` : `<span class="utm-empty-cell">-</span>`}</td>
          <td class="num-right ${s.buys > 0 ? "visits-cell" : "utm-empty-cell"}">${formatNumber(s.buys)}</td>
          <td class="num-right ${s.rev > 0 ? "rev-cell" : "utm-empty-cell"}">${formatNumber(s.rev)}원</td>
          <td class="num-right ${s.joins === 0 ? "utm-empty-cell" : ""}">${formatNumber(s.joins)}</td>
        </tr>
      `;
    }).join("");
  }

  function exportUtmCsv() {
    const headers = [
      "번호", "분류", "이름", "인스타 아이디",
      "총 조회수", "총 방문", "총 방문자", "클릭률(%)", "총 결제수", "총 결제수량", "총 결제금액(원)", "총 회원가입", "수동 구매 전환(원)",
      ...Array.from({ length: 10 }, (_, i) => `M${i + 1}_방문`),
      ...Array.from({ length: 10 }, (_, i) => `M${i + 1}_결제수`),
      ...Array.from({ length: 10 }, (_, i) => `M${i + 1}_결제금액`)
    ];
    const lines = [headers.join(",")];
    for (const s of state.adminSupporters) {
      const mMap = getAdminMissionMap(s.id);
      const uMap = getAdminUtmMap(s.id);
      let views = 0, visits = 0, uv = 0, buys = 0, qty = 0, rev = 0, joins = 0;
      const mv = [], mb = [], mr = [];
      for (let i = 1; i <= 10; i++) {
        views += Number(mMap[i]?.viewCount || 0);
        const u = uMap[i];
        const v1 = Number(u?.visits || 0);
        const b1 = Number(u?.buys || 0);
        const r1 = Number(u?.rev || 0);
        visits += v1;
        uv += Number(u?.uv || 0);
        buys += b1;
        qty += Number(u?.qty || 0);
        rev += r1;
        joins += Number(u?.joins || 0);
        mv.push(v1); mb.push(b1); mr.push(r1);
      }
      const ctr = views > 0 ? ((visits / views) * 100).toFixed(2) : "";
      const row = [s.id, s.category, s.name, s.instaId, views, visits, uv, ctr, buys, qty, rev, joins, s.conversionAmount || 0, ...mv, ...mb, ...mr]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
      lines.push(row.join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `프리솔라_서포터즈7기_UTM성과리포트_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleUtmFileUpload(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    if (!window.XLSX) {
      showToast("엑셀 파서를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.", true);
      return;
    }

    const statusEl = el("utmUploadStatus");
    if (statusEl) statusEl.textContent = "파일 분석 중...";

    let totalRowsRead = 0;
    let sp7MatchedRows = 0;
    const unmatchedHandles = new Set();
    const missingDateCount = { n: 0 };
    const aggMap = new Map();

    const getVal = (row, keys) => {
      for (const k of keys) {
        if (row[k] !== undefined && row[k] !== "") return row[k];
      }
      const normKeys = Object.keys(row);
      for (const k of keys) {
        const target = k.replace(/\s+/g, "").toLowerCase();
        const found = normKeys.find((rk) => rk.replace(/\s+/g, "").toLowerCase() === target);
        if (found && row[found] !== undefined && row[found] !== "") return row[found];
      }
      return "";
    };

    try {
      for (const file of files) {
        const isCsv = /\.csv$/i.test(file.name);
        let wb;
        if (isCsv) {
          const text = (await file.text()).replace(/^\uFEFF/, "");
          wb = window.XLSX.read(text, { type: "string" });
        } else {
          const buf = await file.arrayBuffer();
          wb = window.XLSX.read(buf, { type: "array" });
        }
        const sheetName = wb.SheetNames[0];
        if (!sheetName) continue;
        const rows = window.XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: "", raw: true });
        totalRowsRead += rows.length;

        for (const r of rows) {
          const campaign = String(getVal(r, ["utmCampaign", "utm_campaign", "캠페인"])).trim();
          const cm = campaign.match(/^sp7-m(\d+)-(.+)$/i);
          if (!cm) continue;

          const mNum = Number(cm[1]);
          if (mNum < 1 || mNum > 10) continue;

          const handle = cm[2].trim();
          const sup = matchSupporterByInsta(handle);
          if (!sup) {
            unmatchedHandles.add(`${campaign}`);
            continue;
          }

          const statDate = parseStatDate(getVal(r, ["집계시간", "집계일", "날짜", "stat_date", "date"]));
          if (!statDate) {
            missingDateCount.n++;
            continue;
          }

          const toInt = (val) => Math.max(0, Math.round(Number(String(val || 0).replace(/,/g, "")) || 0));
          const key = `${statDate}|${sup.id}|${mNum}`;
          const prev = aggMap.get(key) || {
            statDate, supporterId: sup.id, missionNumber: mNum,
            visits: 0, uv: 0, joins: 0, buys: 0, qty: 0, rev: 0
          };
          prev.visits += toInt(getVal(r, ["전체 방문 횟수", "방문 횟수", "방문수", "visits"]));
          prev.uv += toInt(getVal(r, ["방문자 수", "방문자", "uv"]));
          prev.joins += toInt(getVal(r, ["회원가입자 수", "회원가입", "joins"]));
          prev.buys += toInt(getVal(r, ["구매자 수", "결제수", "구매수", "buys"]));
          prev.qty += toInt(getVal(r, ["구매량", "수량", "qty"]));
          prev.rev += toInt(getVal(r, ["총 구매금액", "결제금액", "구매금액", "rev"]));
          aggMap.set(key, prev);
          sp7MatchedRows++;
        }
      }

      const payload = Array.from(aggMap.values());
      if (payload.length === 0) {
        const msg = `총 ${totalRowsRead}행 중 저장할 sp7 데이터가 없습니다.`;
        if (statusEl) statusEl.textContent = msg;
        showToast(msg, true);
        return;
      }

      const res = await importAdminUtmRows(payload);
      renderUtmDashboard();
      renderAdminDashboard();

      const extra = [];
      if (unmatchedHandles.size > 0) extra.push(`미매칭 ${unmatchedHandles.size}건`);
      if (missingDateCount.n > 0) extra.push(`날짜없음 ${missingDateCount.n}건`);
      const summary = `총 ${totalRowsRead}행 중 sp7 ${sp7MatchedRows}건 추출 · ${res?.upserted ?? payload.length}건 저장${extra.length ? ` (${extra.join(", ")})` : ""}`;
      if (statusEl) statusEl.textContent = summary;
      showToast(summary);
      if (unmatchedHandles.size > 0) {
        console.warn("UTM unmatched sp7 campaigns:", Array.from(unmatchedHandles));
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `업로드 실패: ${err.message}`;
      showToast(err.message || "UTM 파일 업로드 중 오류가 발생했습니다.", true);
    }
  }

  function renderAdminDashboard() {
    if (!state.adminPassword) return;
    renderUtmDashboard();
    renderDropoutManagement();
    const supporters = state.adminSupporters;
    const missions = state.adminMissions;

    let totalSubmissions = 0;
    let totalViews = 0;
    let totalInspected = 0;
    const measuredViews = [];
    const missionViewTotals = Array(11).fill(0);

    for (const m of missions) {
      if (m.reelsUrl) totalSubmissions++;
      if (m.isInspected) totalInspected++;
      const v = Number(m.viewCount || 0);
      totalViews += v;
      if (v > 0) measuredViews.push(v);
      if (m.missionNumber >= 1 && m.missionNumber <= 10) {
        missionViewTotals[m.missionNumber] += v;
      }
    }

    measuredViews.sort((a, b) => a - b);
    const avgViews = measuredViews.length > 0 ? Math.round(totalViews / measuredViews.length) : 0;
    const medianViews = measuredViews.length > 0
      ? (measuredViews.length % 2 === 1
          ? measuredViews[Math.floor(measuredViews.length / 2)]
          : Math.round((measuredViews[measuredViews.length / 2 - 1] + measuredViews[measuredViews.length / 2]) / 2))
      : 0;

    el("adminKpiGrid").innerHTML = `
      <div class="kpi-card kpi-brown"><span>전체 서포터즈</span><strong>${supporters.length}명</strong></div>
      <div class="kpi-card"><span>총 미션 제출 건수</span><strong>${formatNumber(totalSubmissions)}건</strong></div>
      <div class="kpi-card kpi-accent"><span>전체 누적 조회수</span><strong style="color:var(--accent)">${formatNumber(totalViews)}</strong></div>
      <div class="kpi-card"><span>평균 / 중앙값 조회수</span><strong>${formatNumber(avgViews)} <small>중앙값 ${formatNumber(medianViews)}</small></strong></div>
      <div class="kpi-card"><span>검수 완료 건수</span><strong>${formatNumber(totalInspected)}건</strong></div>
    `;

    const selectedMFilter = el("adminMissionFilter")?.value || "all";
    const maxMissionViews = Math.max(1, ...missionViewTotals.slice(1));
    el("missionTotalsStrip").innerHTML = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      const v = missionViewTotals[n];
      const pct = v > 0 ? Math.max(5, Math.round((v / maxMissionViews) * 100)) : 0;
      const isPeak = v > 0 && v === maxMissionViews;
      const isSel = selectedMFilter === String(n);
      return `
        <button type="button" class="m-total-box clickable ${isSel ? "is-selected" : (isPeak ? "is-peak" : "")} ${v === 0 ? "is-empty" : ""}" data-view-mission="${n}">
          <span>미션 ${n}</span>
          <strong>${formatNumber(v)}</strong>
          <div class="m-spark-track"><div class="m-spark-fill" style="width:${pct}%"></div></div>
        </button>
      `;
    }).join("");
    el("missionTotalsStrip").querySelectorAll("[data-view-mission]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.viewMission;
        el("adminMissionFilter").value = el("adminMissionFilter").value === val ? "all" : val;
        renderAdminDashboard();
      });
    });

    const mode = el("adminViewMode").value;
    const mFilterVal = el("adminMissionFilter")?.value || "all";
    const selectedMNum = mFilterVal === "all" ? null : Number(mFilterVal);

    const cat = el("adminCategoryFilter").value;
    const sort = el("adminSortSelect").value;
    const q = el("adminSearchInput").value.trim().toLowerCase();

    const enriched = supporters.map((s) => {
      const map = getAdminMissionMap(s.id);
      const m1Views = Number(map[1]?.viewCount || 0);
      const m1Missing = !map[1]?.reelsUrl;
      let sViews = 0;
      let sLikes = 0;
      let sComments = 0;
      let sDone = 0;
      let lateCount = 0;
      let hasTier1 = false;
      let hasTier2 = false;
      for (let i = 1; i <= 10; i++) {
        if (map[i]?.reelsUrl) sDone++;
        if (isMissionLate(i, map[i])) lateCount++;
        const v = Number(map[i]?.viewCount || 0);
        sViews += v;
        sLikes += Number(map[i]?.likeCount || 0);
        sComments += Number(map[i]?.commentCount || 0);
        const hl = getViewHighlightInfo(i, v, m1Views);
        if (hl.isTier1) hasTier1 = true;
        if (hl.isTier2) hasTier2 = true;
      }
      return { ...s, map, m1Views, m1Missing, totalViews: sViews, totalLikes: sLikes, totalComments: sComments, completedCount: sDone, lateCount, hasTier1, hasTier2, awardTag: "" };
    });

    // 최우수(1명) / 우수(5명) 유력 후보 산정: 미션 5 이상 진행 시에만 표시 (지각 0회 & M1 누락 없음 & 조회수 높은 순)
    const maxActiveMission = enriched.reduce((mx, s) => {
      for (let i = 10; i >= 1; i--) if (s.map[i]?.reelsUrl && i > mx) return i;
      return mx;
    }, 1);
    if (maxActiveMission >= 5) {
      const eligible = enriched
        .filter((s) => s.lateCount === 0 && !s.m1Missing && s.name !== "박수지" && s.totalViews > 0)
        .sort((a, b) => b.completedCount - a.completedCount || b.totalViews - a.totalViews);
      eligible.forEach((s, idx) => {
        if (idx === 0) s.awardTag = `<span class="hl-tag top-best">🏆 최우수 유력</span>`;
        else if (idx <= 5) s.awardTag = `<span class="hl-tag top-good">⭐ 우수 유력</span>`;
      });
    }

    const filtered = enriched.filter((s) => {
      if (cat !== "all" && s.category !== cat) return false;
      if (q && !s.name.toLowerCase().includes(q) && !s.instaId.toLowerCase().includes(q) && String(s.id) !== q) return false;
      return true;
    });

    if (sort === "views_desc") {
      if (selectedMNum) {
        filtered.sort((a, b) => Number(b.map[selectedMNum]?.viewCount || 0) - Number(a.map[selectedMNum]?.viewCount || 0) || a.id - b.id);
      } else {
        filtered.sort((a, b) => b.totalViews - a.totalViews || a.id - b.id);
      }
    } else if (sort === "completed_desc") {
      filtered.sort((a, b) => b.completedCount - a.completedCount || a.id - b.id);
    } else if (sort === "conversion_desc") {
      filtered.sort((a, b) => Number(b.conversionAmount || 0) - Number(a.conversionAmount || 0) || a.id - b.id);
    } else {
      filtered.sort((a, b) => a.id - b.id);
    }

    const head = el("adminTableHead");
    const body = el("adminTableBody");

    if (mode === "summary" && selectedMNum) {
      const mNum = selectedMNum;
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th>분류</th>
          <th>이름</th>
          <th>인스타 아이디</th>
          <th class="center-col">팔로워</th>
          <th class="center-col">미션 ${mNum} 제출</th>
          <th class="center-col">미션 ${mNum} 조회수</th>
          <th class="center-col">좋아요</th>
          <th class="center-col">댓글</th>
          <th>비고</th>
        </tr>
      `;
      body.innerHTML = filtered.map((s) => {
        const m = s.map[mNum] || { reelsUrl: "", isInspected: false, isLate: false, viewCount: 0, likeCount: 0, commentCount: 0 };
        const hasUrl = Boolean(m.reelsUrl);
        const late = isMissionLate(mNum, m);
        const hl = getViewHighlightInfo(mNum, m.viewCount || 0, s.m1Views);
        return `
          <tr class="${late ? "row-late-gray" : ""}">
            <td class="num-col">${s.id}</td>
            <td>${escapeHtml(s.category)}</td>
            <td><strong>${escapeHtml(s.name)}</strong>${late ? `<span class="hl-tag late">지각/미제출</span>` : ""}</td>
            <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(s.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(s.instaId)}</a></td>
            <td class="center-col">${formatNumber(s.followers || 0)}</td>
            <td class="center-col">${hasUrl ? `<a class="ox-badge done" href="${escapeHtml(m.reelsUrl)}" target="_blank" rel="noopener noreferrer" title="릴스 열기">O</a>` : `<span class="ox-badge empty">-</span>`}</td>
            <td class="center-col"><input class="view-input admin-view-input ${hl.cls}" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.viewCount || 0}" /></td>
            <td class="center-col"><input class="view-input admin-like-input" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.likeCount || 0}" /></td>
            <td class="center-col"><input class="view-input admin-comment-input" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.commentCount || 0}" /></td>
            <td><input class="note-input admin-note-input" type="text" data-sid="${s.id}" value="${escapeHtml(s.adminNote)}" placeholder="비고" /></td>
          </tr>
        `;
      }).join("");
    } else if (mode === "summary") {
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th>분류</th>
          <th>이름</th>
          <th>인스타 아이디</th>
          <th class="center-col">팔로워</th>
          <th class="center-col">제출</th>
          <th class="center-col">총 조회수</th>
          <th class="center-col">평균 조회수</th>
          <th class="center-col">총 좋아요</th>
          <th class="center-col">총 댓글</th>
          <th class="center-col">구매 전환(원)</th>
          <th>비고</th>
        </tr>
      `;
      body.innerHTML = filtered.map((s) => {
        const avg = s.completedCount > 0 ? Math.round(s.totalViews / s.completedCount) : 0;
        const convAmt = Number(s.conversionAmount || 0);
        const convTag = convAmt > 0 ? `<span class="hl-tag conv">구매 전환</span>` : "";
        const lateTag = s.m1Missing ? `<span class="hl-tag late">M1 미제출</span>` : (s.lateCount > 0 ? `<span class="hl-tag late">지각 ${s.lateCount}회</span>` : "");
        const tags = `${convTag}${s.awardTag}${s.hasTier1 ? `<span class="hl-tag tier1">1,000+</span>` : ""}${s.hasTier2 ? `<span class="hl-tag tier2">M1↑</span>` : ""}${lateTag}`;
        return `
          <tr class="${s.m1Missing ? "row-late-gray" : ""}${convAmt > 0 ? " row-converted" : ""}">
            <td class="num-col">${s.id}</td>
            <td>${escapeHtml(s.category)}</td>
            <td><strong>${escapeHtml(s.name)}</strong>${tags}</td>
            <td><a class="insta-link" href="https://www.instagram.com/${encodeURIComponent(s.instaId)}/" target="_blank" rel="noopener noreferrer">@${escapeHtml(s.instaId)}</a></td>
            <td class="center-col"><input class="view-input admin-follower-input" type="number" min="0" data-sid="${s.id}" value="${s.followers || 0}" /></td>
            <td class="center-col"><strong>${s.completedCount} / 10</strong></td>
            <td class="center-col total-views-cell">${formatNumber(s.totalViews)}</td>
            <td class="center-col">${formatNumber(avg)}</td>
            <td class="center-col">${formatNumber(s.totalLikes)}</td>
            <td class="center-col">${formatNumber(s.totalComments)}</td>
            <td class="center-col"><input class="view-input admin-conversion-input ${convAmt > 0 ? "hl-conv" : ""}" type="number" min="0" step="100" data-sid="${s.id}" value="${convAmt}" /></td>
            <td><input class="note-input admin-note-input" type="text" data-sid="${s.id}" value="${escapeHtml(s.adminNote)}" placeholder="비고" /></td>
          </tr>
        `;
      }).join("");
    } else if (mode === "matrix" && !selectedMNum) {
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th>이름</th>
          <th class="center-col">총 조회수</th>
          <th class="center-col">평균 조회수</th>
          ${Array.from({ length: 10 }, (_, i) => `<th class="center-col">M${i + 1} 조회수</th>`).join("")}
          <th class="center-col">팔로워</th>
          <th>비고</th>
        </tr>
      `;
      body.innerHTML = filtered.map((s) => {
        const avg = s.completedCount > 0 ? Math.round(s.totalViews / s.completedCount) : 0;
        const viewCells = Array.from({ length: 10 }, (_, idx) => {
          const mNum = idx + 1;
          const m = s.map[mNum];
          const v = m?.viewCount ?? 0;
          const hasUrl = Boolean(m?.reelsUrl);
          const hl = getViewHighlightInfo(mNum, v, s.m1Views);
          return `
            <td class="center-col">
              <input class="view-input admin-view-input ${hl.cls}" type="number" min="0"
                data-sid="${s.id}" data-m="${mNum}" value="${v}"
                title="${hasUrl ? escapeHtml(m.reelsUrl) : '미제출'}" />
            </td>
          `;
        }).join("");
        return `
          <tr class="${s.m1Missing ? "row-late-gray" : ""}">
            <td class="num-col">${s.id}</td>
            <td><strong>${escapeHtml(s.name)}</strong>${s.awardTag}</td>
            <td class="center-col total-views-cell">${formatNumber(s.totalViews)}</td>
            <td class="center-col">${formatNumber(avg)}</td>
            ${viewCells}
            <td class="center-col"><input class="view-input admin-follower-input" type="number" min="0" data-sid="${s.id}" value="${s.followers || 0}" /></td>
            <td><input class="note-input admin-note-input" type="text" data-sid="${s.id}" value="${escapeHtml(s.adminNote)}" placeholder="비고" /></td>
          </tr>
        `;
      }).join("");
    } else {
      const mNum = selectedMNum || 1;
      head.innerHTML = `
        <tr>
          <th class="num-col">번호</th>
          <th>이름</th>
          <th>인스타 아이디</th>
          <th class="center-col">팔로워</th>
          <th>업로드 URL (미션 ${mNum})</th>
          <th class="center-col">지각</th>
          <th class="center-col">검수</th>
          <th>조회수</th>
          <th>좋아요</th>
          <th>댓글</th>
          <th class="center-col">총 조회수</th>
        </tr>
      `;
      body.innerHTML = filtered.map((s) => {
        const m = s.map[mNum] || { reelsUrl: "", isInspected: false, isLate: false, viewCount: 0, likeCount: 0, commentCount: 0 };
        const hl = getViewHighlightInfo(mNum, m.viewCount || 0, s.m1Views);
        const late = isMissionLate(mNum, m);
        return `
          <tr class="${late ? "row-late-gray" : ""}">
            <td class="num-col">${s.id}</td>
            <td><strong>${escapeHtml(s.name)}</strong></td>
            <td>@${escapeHtml(s.instaId)}</td>
            <td class="center-col">${formatNumber(s.followers || 0)}</td>
            <td>${m.reelsUrl ? `<a class="insta-link" href="${escapeHtml(m.reelsUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(m.reelsUrl)}</a>` : `<span class="muted">미제출</span>`}</td>
            <td class="center-col"><input class="admin-late-cb" type="checkbox" data-sid="${s.id}" data-m="${mNum}" ${late ? "checked" : ""} /></td>
            <td class="center-col"><input class="admin-inspect-cb" type="checkbox" data-sid="${s.id}" data-m="${mNum}" ${m.isInspected ? "checked" : ""} /></td>
            <td><input class="view-input admin-view-input ${hl.cls}" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.viewCount || 0}" /></td>
            <td><input class="view-input admin-like-input" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.likeCount || 0}" /></td>
            <td><input class="view-input admin-comment-input" type="number" min="0" data-sid="${s.id}" data-m="${mNum}" value="${m.commentCount || 0}" /></td>
            <td class="center-col total-views-cell">${formatNumber(s.totalViews)}</td>
          </tr>
        `;
      }).join("");
    }

    // Bind inline edits
    body.querySelectorAll(".admin-view-input, .admin-like-input, .admin-comment-input").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const sid = Number(inp.dataset.sid);
        const mNum = Number(inp.dataset.m);
        const row = inp.closest("tr");
        const m = getAdminMissionMap(sid)[mNum] || {};
        const vVal = row.querySelector(`.admin-view-input[data-m="${mNum}"]`)?.value ?? m.viewCount ?? 0;
        const lVal = row.querySelector(`.admin-like-input[data-m="${mNum}"]`)?.value ?? m.likeCount ?? 0;
        const cVal = row.querySelector(`.admin-comment-input[data-m="${mNum}"]`)?.value ?? m.commentCount ?? 0;
        try {
          await updateAdminMissionMetrics(sid, mNum, vVal, lVal, cVal, m.isInspected ?? false);
          renderAdminDashboard();
          showToast("수치가 저장되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    body.querySelectorAll(".admin-inspect-cb").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const sid = Number(cb.dataset.sid);
        const mNum = Number(cb.dataset.m);
        const m = getAdminMissionMap(sid)[mNum] || {};
        try {
          await updateAdminMissionMetrics(sid, mNum, m.viewCount ?? 0, m.likeCount ?? 0, m.commentCount ?? 0, cb.checked);
          renderAdminDashboard();
          showToast("검수 상태가 변경되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    body.querySelectorAll(".admin-late-cb").forEach((cb) => {
      cb.addEventListener("change", async () => {
        const sid = Number(cb.dataset.sid);
        const mNum = Number(cb.dataset.m);
        const m = getAdminMissionMap(sid)[mNum] || {};
        try {
          await updateAdminMissionMetrics(sid, mNum, m.viewCount ?? 0, m.likeCount ?? 0, m.commentCount ?? 0, m.isInspected ?? false, cb.checked);
          renderAdminDashboard();
          showToast("지각 여부가 저장되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    body.querySelectorAll(".admin-follower-input, .admin-conversion-input, .admin-note-input").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const sid = Number(inp.dataset.sid);
        const row = inp.closest("tr");
        const sup = state.adminSupporters.find((s) => s.id === sid) || {};
        const followersVal = row.querySelector(".admin-follower-input")?.value ?? sup.followers ?? 0;
        const convVal = row.querySelector(".admin-conversion-input")?.value ?? sup.conversionAmount ?? 0;
        const noteVal = row.querySelector(".admin-note-input")?.value ?? sup.adminNote ?? "";
        try {
          await updateAdminSupporterMeta(sid, followersVal, noteVal, convVal);
          renderAdminDashboard();
          showToast("서포터즈 정보가 저장되었습니다.");
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function exportAdminCsv() {
    const headers = [
      "번호", "분류", "이름", "인스타 아이디", "팔로워", "구매 전환(원)",
      ...Array.from({ length: 10 }, (_, i) => `미션${i + 1}_URL`),
      ...Array.from({ length: 10 }, (_, i) => `미션${i + 1}_조회수`),
      ...Array.from({ length: 10 }, (_, i) => `미션${i + 1}_좋아요`),
      ...Array.from({ length: 10 }, (_, i) => `미션${i + 1}_댓글`),
      "총 조회수", "총 좋아요", "총 댓글", "비고"
    ];
    const lines = [headers.join(",")];
    for (const s of state.adminSupporters) {
      const map = getAdminMissionMap(s.id);
      let totalV = 0, totalL = 0, totalC = 0;
      const urls = [], views = [], likes = [], comments = [];
      for (let i = 1; i <= 10; i++) {
        const m = map[i];
        urls.push(m?.reelsUrl || "");
        const v = Number(m?.viewCount || 0);
        const l = Number(m?.likeCount || 0);
        const c = Number(m?.commentCount || 0);
        views.push(v); likes.push(l); comments.push(c);
        totalV += v; totalL += l; totalC += c;
      }
      const row = [s.id, s.category, s.name, s.instaId, s.followers || 0, s.conversionAmount || 0, ...urls, ...views, ...likes, ...comments, totalV, totalL, totalC, s.adminNote || ""]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`);
      lines.push(row.join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `프리솔라_서포터즈7기_성과리포트_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function parseBulkViews(text) {
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const matches = [];
    for (const line of lines) {
      const parts = line.split(/[\t,]+/).map((p) => p.trim());
      if (parts.length < 2) continue;
      const key = normalizeInsta(parts[0]);
      const views = parseInt(parts[1].replace(/,/g, ""), 10);
      if (Number.isNaN(views)) continue;
      const sup = state.adminSupporters.find((s) =>
        normalizeInsta(s.instaId) === key || s.name.trim() === parts[0].trim()
      );
      if (sup) matches.push({ supporter: sup, views: Math.max(0, views) });
    }
    return matches;
  }

  // --- Navigation & Events ---
  function switchTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tabName));
    document.querySelectorAll(".tab-panel").forEach((p) => p.classList.toggle("active", p.id === `tab-${tabName}`));
  }

  function bindPublicEvents() {
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    el("supporterNameInput").addEventListener("input", (e) => {
      const nameVal = e.target.value.trim();
      const matched = state.supporters.find((s) => s.name === nameVal);
      const msg = el("nameMatchMsg");
      if (matched) {
        state.selectedSupporter = matched;
        msg.textContent = `${matched.id}번 · ${matched.category} 확인됨`;
        msg.className = "field-msg success";
      } else {
        state.selectedSupporter = null;
        msg.textContent = nameVal ? "명단에 없는 성함입니다. 정확한 본명을 입력해 주세요." : "";
        msg.className = nameVal ? "field-msg error" : "field-msg";
      }
      renderMissionRadioList();
      syncFormWithSelectedMission();
    });

    el("submitMissionFormBtn").addEventListener("click", async () => {
      if (!state.selectedSupporter) {
        showToast("먼저 성함(본명)을 입력하거나 선택해 주세요.", true);
        el("supporterNameInput").focus();
        return;
      }
      const mNum = state.selectedMissionNumber;
      const urlVal = el("missionUrlInput").value;
      const profVal = document.querySelector('input[name="profileLinkStatus"]:checked')?.value === "done";
      if (!profVal) {
        el("profileLinkAlertModal")?.classList.remove("hidden");
        return;
      }
      const btn = el("submitMissionFormBtn");
      btn.disabled = true;
      try {
        await saveSupporterMission(state.selectedSupporter.id, mNum, urlVal, profVal);
        renderMissionRadioList();
        syncFormWithSelectedMission();
        renderPublicBoard();
        showToast(`${state.selectedSupporter.name}님 미션 ${mNum}이 저장되었습니다.`);
      } catch (err) {
        showToast(err.message || "저장 중 오류가 발생했습니다.", true);
      } finally {
        btn.disabled = false;
      }
    });

    el("closeProfileLinkAlertBtn")?.addEventListener("click", () => el("profileLinkAlertModal").classList.add("hidden"));
    el("profileLinkAlertBackdrop")?.addEventListener("click", () => el("profileLinkAlertModal").classList.add("hidden"));

    ["boardCategoryFilter", "boardMissionFilter", "boardStatusFilter"].forEach((id) => el(id)?.addEventListener("change", renderPublicBoard));
    el("boardSearchInput").addEventListener("input", renderPublicBoard);
  }

  function bindAdminEvents() {
    el("submitAdminLoginBtn").addEventListener("click", async () => {
      const pw = el("adminPasswordInput").value;
      try {
        await fetchAdminDashboard(pw);
        state.adminPassword = pw;
        el("adminAuthGate").classList.add("hidden");
        el("tab-admin").classList.remove("hidden");
        el("adminLogoutBtn").classList.remove("hidden");
        await fetchPublicBoard();
        renderPublicBoard();
        renderAdminDashboard();
        showToast("담당자 대시보드에 로그인했습니다.");
      } catch (err) {
        el("adminLoginMsg").textContent = err.message || "로그인 실패";
      }
    });

    el("adminPasswordInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") el("submitAdminLoginBtn").click();
    });

    el("adminLogoutBtn").addEventListener("click", () => {
      state.adminPassword = "";
      state.adminSupporters = [];
      state.adminMissions = [];
      state.adminConversions = [];
      state.adminUtmRows = [];
      state.adminUtmFirst = null;
      state.adminUtmLast = null;
      const supSel = el("convAddSupporter");
      if (supSel) supSel.innerHTML = "";
      el("tab-admin").classList.add("hidden");
      el("adminLogoutBtn").classList.add("hidden");
      el("adminAuthGate").classList.remove("hidden");
      el("adminPasswordInput").value = "";
      el("adminLoginMsg").textContent = "";
      showToast("담당자 로그아웃되었습니다.");
    });

    ["adminViewMode", "adminMissionFilter", "adminCategoryFilter", "adminSortSelect"].forEach((id) =>
      el(id)?.addEventListener("change", renderAdminDashboard)
    );
    ["utmCategoryFilter", "utmMissionFilter", "utmSortSelect"].forEach((id) =>
      el(id)?.addEventListener("change", renderUtmDashboard)
    );
    el("utmSearchInput")?.addEventListener("input", renderUtmDashboard);
    el("exportUtmCsvBtn")?.addEventListener("click", exportUtmCsv);
    el("utmFileInput")?.addEventListener("change", async (e) => {
      await handleUtmFileUpload(e.target.files);
      e.target.value = "";
    });
    document.querySelectorAll(".admin-subtab-btn").forEach((btn) => {
      btn.addEventListener("click", () => switchAdminSubtab(btn.dataset.adminSub));
    });
    ["boardCategoryFilter", "boardMissionFilter", "boardStatusFilter"].forEach((id) => el(id)?.addEventListener("change", renderPublicBoard));
    el("boardSearchInput")?.addEventListener("input", renderPublicBoard);
    const savedM3Start = localStorage.getItem(DEADLINE_KEY);
    if (savedM3Start) el("m3StartDateInput").value = savedM3Start;
    el("m3StartDateInput").addEventListener("change", (e) => {
      localStorage.setItem(DEADLINE_KEY, e.target.value);
      renderAdminDashboard();
    });
    el("adminSearchInput").addEventListener("input", renderAdminDashboard);
    el("exportCsvBtn").addEventListener("click", exportAdminCsv);

    // Conversion detail modal
    el("closeConvModalBtn")?.addEventListener("click", () => el("conversionDetailModal").classList.add("hidden"));
    el("convModalBackdrop")?.addEventListener("click", () => el("conversionDetailModal").classList.add("hidden"));
    el("convAddBtn")?.addEventListener("click", async () => {
      const sid = el("convAddSupporter").value;
      const mVal = el("convAddMission").value || null;
      const aVal = el("convAddAmount").value;
      const memoVal = el("convAddMemo").value.trim();
      if (!sid || !aVal || Number(aVal) <= 0) {
        showToast("서포터즈와 0원 이상의 금액을 입력해 주세요.", true);
        return;
      }
      el("convAddBtn").disabled = true;
      try {
        await upsertAdminConversion(null, sid, mVal, aVal, memoVal);
        el("convAddAmount").value = "";
        el("convAddMemo").value = "";
        renderConversionModal();
        renderAdminDashboard();
        showToast("구매 전환 내역이 추가되었습니다.");
      } catch (err) {
        showToast(err.message, true);
      } finally {
        el("convAddBtn").disabled = false;
      }
    });

    // Bulk views modal
    el("openBulkViewsBtn").addEventListener("click", () => {
      el("bulkTextarea").value = "";
      el("bulkPreviewMsg").textContent = "";
      el("bulkViewsModal").classList.remove("hidden");
    });
    el("cancelBulkBtn").addEventListener("click", () => el("bulkViewsModal").classList.add("hidden"));
    el("bulkTextarea").addEventListener("input", () => {
      const matched = parseBulkViews(el("bulkTextarea").value);
      el("bulkPreviewMsg").textContent = matched.length > 0 ? `${matched.length}명 매칭 확인됨` : "";
      el("bulkPreviewMsg").className = "field-msg success";
    });
    el("applyBulkBtn").addEventListener("click", async () => {
      const mNum = Number(el("bulkMissionSelect").value);
      const matched = parseBulkViews(el("bulkTextarea").value);
      if (matched.length === 0) {
        showToast("매칭되는 데이터가 없습니다. 형식을 확인해 주세요.", true);
        return;
      }
      el("applyBulkBtn").disabled = true;
      try {
        for (const item of matched) {
          const existing = getAdminMissionMap(item.supporter.id)[mNum] || {};
          await updateAdminMissionMetrics(item.supporter.id, mNum, item.views, existing.likeCount ?? 0, existing.commentCount ?? 0, existing.isInspected ?? false);
        }
        el("bulkViewsModal").classList.add("hidden");
        renderAdminDashboard();
        showToast(`미션 ${mNum} 조회수 ${matched.length}건이 일괄 반영되었습니다.`);
      } catch (err) {
        showToast(err.message, true);
      } finally {
        el("applyBulkBtn").disabled = false;
      }
    });
  }

  async function init() {
    const isAdminPage = Boolean(el("adminDashboardRoot"));
    el("modeBadge").textContent = HAS_SUPABASE ? "실시간 DB 연동" : (isAdminPage ? "로컬 미리보기 모드" : "서포터즈 7기 포털");
    applyBrandingFromStorage();

    if (isAdminPage) {
      bindAdminEvents();
      el("adminPasswordInput")?.focus();
      return;
    }

    bindPublicEvents();
    try {
      await fetchPublicBoard();
      renderSupporterDropdown();
      renderMissionRadioList();
      syncFormWithSelectedMission();
      renderPublicBoard();
    } catch (err) {
      showToast("데이터를 불러오는 중 오류가 발생했습니다.", true);
      console.error(err);
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
