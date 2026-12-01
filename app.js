(() => {
  const LS_CUSTOM_SUBJECTS = "fpt_hub_custom_subjects_v1";
  const LS_MISTAKES = "fpt_hub_mistakes_v1";
  const LS_STARRED = "fpt_hub_starred_v1";
  const LS_HISTORY = "fpt_hub_history_v1";
  const LS_THEME = "fpt_hub_theme_v1";

  const state = {
    view: "dashboard", // dashboard | subject | runner | review | mistakes | starred | import
    subjectId: null,
    exam: null, // active exam object
    runner: null, // { questions, answers, flagged, instantCheck, submitted, secondsLeft, timerId }
    reviewHideAns: false,
    searchQuery: "",
    customSubjects: loadLS(LS_CUSTOM_SUBJECTS, []),
    mistakes: loadLS(LS_MISTAKES, {}), // qid -> question snapshot
    starred: loadLS(LS_STARRED, {}),   // qid -> question snapshot
    history: loadLS(LS_HISTORY, []),   // [{ date, subjectCode, examTitle, score, total, pct }]
  };

  function loadLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveLS(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  function getAllSubjects() {
    const builtins = Array.isArray(window.BUILTIN_SUBJECTS) ? window.BUILTIN_SUBJECTS : [];
    const merged = builtins.map((s) => ({ ...s, exams: [...(s.exams || [])], isBuiltin: true }));
    state.customSubjects.forEach((cs) => {
      const existing = merged.find((m) => m.id === cs.id);
      if (existing) {
        existing.exams = [...existing.exams, ...(cs.exams || [])];
      } else {
        merged.push({ ...cs, isBuiltin: false });
      }
    });
    return merged;
  }

  function getSubject(id) {
    return getAllSubjects().find((s) => s.id === id) || null;
  }

  function normPrompt(s) {
    return String(s || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }

  function getUniqueSubjectQuestions(subj) {
    const out = [];
    const seen = new Set();
    (subj.exams || []).forEach((e) => {
      (e.questions || []).forEach((q) => {
        const key = normPrompt(q.prompt);
        if (!key || seen.has(key)) return;
        seen.add(key);
        out.push(q);
      });
    });
    return out;
  }

  function esc(str) {
    return String(str || "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function formatExp(txt) {
    return esc(txt).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  }

  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function clearTimer() {
    if (state.runner && state.runner.timerId) {
      clearInterval(state.runner.timerId);
      state.runner.timerId = null;
    }
  }

  function applyTheme(dark) {
    document.body.classList.toggle("dark", dark);
    saveLS(LS_THEME, dark ? "dark" : "light");
    const label = dark ? "☀️ Chế độ Sáng" : "🌙 Chế độ Tối";
    const btn = document.getElementById("themeToggle");
    const btnM = document.getElementById("themeToggleMobile");
    if (btn) btn.textContent = label;
    if (btnM) btnM.textContent = dark ? "☀️" : "🌙";
  }

  function renderSidebar() {
    document.getElementById("navMistakeCount").textContent = Object.keys(state.mistakes).length;
    document.getElementById("navStarCount").textContent = Object.keys(state.starred).length;

    document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === state.view);
    });

    const list = document.getElementById("sidebarSubjects");
    const subjects = getAllSubjects();
    list.innerHTML = subjects.map((s) => {
      const active = (state.view === "subject" || state.view === "runner" || state.view === "review") && state.subjectId === s.id;
      const qCount = s.uniqueCount || getUniqueSubjectQuestions(s).length;
      return `
        <button class="nav-item ${active ? "active" : ""}" data-subject="${esc(s.id)}">
          <span class="subj-dot" style="background:${esc(s.color || "#2563eb")}"></span>
          <span>${esc(s.code)}</span>
          <span class="nav-pill">${qCount}</span>
        </button>`;
    }).join("");

    list.querySelectorAll("[data-subject]").forEach((btn) => {
      btn.onclick = () => {
        closeMobileSidebar();
        openSubject(btn.dataset.subject);
      };
    });
  }

  function closeMobileSidebar() {
    document.getElementById("sidebar").classList.remove("open");
  }

  function navigate(view) {
    clearTimer();
    state.view = view;
    state.searchQuery = "";
    closeMobileSidebar();
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openSubject(id) {
    clearTimer();
    state.subjectId = id;
    state.view = "subject";
    state.searchQuery = "";
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function startExam(subjectId, exam, instantCheck = true) {
    clearTimer();
    state.subjectId = subjectId;
    state.exam = exam;
    state.view = "runner";
    const mins = exam.durationMinutes || 60;
    state.runner = {
      questions: exam.questions || [],
      answers: {},
      flagged: new Set(),
      instantCheck,
      submitted: false,
      secondsLeft: mins * 60,
      timerId: null,
    };
    state.runner.timerId = setInterval(() => {
      if (!state.runner || state.runner.submitted) return;
      state.runner.secondsLeft = Math.max(0, state.runner.secondsLeft - 1);
      const tEl = document.getElementById("timerDisplay");
      if (tEl) tEl.textContent = fmtTime(state.runner.secondsLeft);
      if (state.runner.secondsLeft === 0) {
        submitExam();
      }
    }, 1000);
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function startReview(subjectId, exam) {
    clearTimer();
    state.subjectId = subjectId;
    state.exam = exam;
    state.reviewHideAns = false;
    state.searchQuery = "";
    state.view = "review";
    render();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function fmtTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function toggleStar(q, subjectCode) {
    if (state.starred[q.id]) {
      delete state.starred[q.id];
      toast("Đã bỏ lưu câu hỏi");
    } else {
      state.starred[q.id] = { ...q, subjectCode: subjectCode || q.subjectCode || "" };
      toast("Đã lưu vào mục ⭐ Câu đã lưu");
    }
    saveLS(LS_STARRED, state.starred);
    renderSidebar();
  }

  function recordMistake(q, subjectCode) {
    state.mistakes[q.id] = { ...q, subjectCode: subjectCode || q.subjectCode || "" };
    saveLS(LS_MISTAKES, state.mistakes);
  }

  function submitExam() {
    if (!state.runner || state.runner.submitted) return;
    clearTimer();
    state.runner.submitted = true;
    const subj = getSubject(state.subjectId);
    const subjCode = subj ? subj.code : "CUSTOM";

    let correct = 0;
    state.runner.questions.forEach((q) => {
      const chosen = state.runner.answers[q.id];
      const ok = chosen && (q.correctOptionIds || []).includes(chosen);
      if (ok) correct++;
      else if (chosen) recordMistake(q, subjCode);
    });

    const total = state.runner.questions.length;
    const pct = total ? Math.round((correct / total) * 100) : 0;
    state.history.unshift({
      date: new Date().toLocaleString("vi-VN"),
      subjectCode: subjCode,
      examTitle: state.exam.title,
      score: correct,
      total,
      pct,
    });
    state.history = state.history.slice(0, 30);
    saveLS(LS_HISTORY, state.history);
    toast(`Đã nộp bài: ${correct}/${total} (${pct}%)`);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---- VIEWS ----
  function renderDashboard(root) {
    const subjects = getAllSubjects();
    const totalExams = subjects.reduce((s, x) => s + x.exams.length, 0);
    const totalQs = subjects.reduce((s, x) => s + (x.uniqueCount || getUniqueSubjectQuestions(x).length), 0);
    const avgScore = state.history.length
      ? Math.round(state.history.reduce((s, h) => s + h.pct, 0) / state.history.length)
      : 0;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Xin chào! Sẵn sàng ôn thi FE chưa?</h1>
          <p class="page-sub">Toàn bộ tiến độ, điểm thi thử và bộ đề tự thêm được lưu an toàn ngay trên trình duyệt của bạn.</p>
        </div>
        <button class="btn btn-primary" id="dashImportBtn">➕ Thêm môn / Import đề</button>
      </div>

      <div class="grid-4">
        <div class="card">
          <div class="stat-label">Tổng số câu hỏi</div>
          <div class="stat-value">${totalQs}</div>
        </div>
        <div class="card">
          <div class="stat-label">Bộ đề hiện có</div>
          <div class="stat-value">${totalExams}</div>
        </div>
        <div class="card">
          <div class="stat-label">Điểm TB (${state.history.length} lượt)</div>
          <div class="stat-value">${avgScore}%</div>
        </div>
        <div class="card">
          <div class="stat-label">Câu cần ôn lại</div>
          <div class="stat-value">${Object.keys(state.mistakes).length}</div>
        </div>
      </div>

      <h2 style="font-size:1.1rem;margin:0 0 14px;">Danh sách môn học</h2>
      <div class="grid-2" id="subjectCards">
        ${subjects.map((s) => {
          const qc = s.uniqueCount || getUniqueSubjectQuestions(s).length;
          return `
            <div class="card subject-card" data-open-subj="${esc(s.id)}">
              <div class="subject-code-row">
                <span class="badge" style="background:${esc(s.color || "#2563eb")}20;color:${esc(s.color || "#2563eb")}">${esc(s.code)}</span>
                <span class="badge badge-muted">${esc(s.semester || "Tự chọn")}</span>
              </div>
              <h3 style="margin:0;font-size:1.12rem;">${esc(s.name)}</h3>
              <p style="margin:0;font-size:0.86rem;color:var(--muted);flex:1;">${esc(s.description || "")}</p>
              <div style="display:flex;justify-content:space-between;align-items:center;padding-top:8px;border-top:1px solid var(--border);font-size:0.84rem;color:var(--muted);">
                <span><strong>${s.exams.length}</strong> bộ đề • <strong>${qc}</strong> câu</span>
                <span style="color:var(--accent);font-weight:600;">Vào học →</span>
              </div>
            </div>`;
        }).join("")}
      </div>

      ${state.history.length ? `
        <h2 style="font-size:1.1rem;margin:28px 0 12px;">Lịch sử thi thử gần đây</h2>
        <div class="card" style="padding:0;overflow:hidden;">
          ${state.history.slice(0, 6).map((h) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--border);font-size:0.88rem;">
              <div>
                <strong>[${esc(h.subjectCode)}]</strong> ${esc(h.examTitle)}
                <div style="font-size:0.78rem;color:var(--muted);">${esc(h.date)}</div>
              </div>
              <span class="badge" style="${h.pct >= 70 ? "background:var(--ok-bg);color:var(--ok-text);" : "background:var(--err-bg);color:var(--err-text);"}">${h.score}/${h.total} (${h.pct}%)</span>
            </div>`).join("")}
        </div>` : ""}
    `;

    document.getElementById("dashImportBtn").onclick = () => navigate("import");
    root.querySelectorAll("[data-open-subj]").forEach((el) => {
      el.onclick = () => openSubject(el.dataset.openSubj);
    });
  }

  function renderSubject(root) {
    const subj = getSubject(state.subjectId);
    if (!subj) return navigate("dashboard");

    const allSubjQs = getUniqueSubjectQuestions(subj);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button class="btn-ghost" id="backDash" style="margin-bottom:8px;">← Tổng quan</button>
          <h1 class="page-title">${esc(subj.code)} — ${esc(subj.name)}</h1>
          <p class="page-sub">${esc(subj.description || "")}</p>
        </div>
        <div class="exam-actions">
          <button class="btn btn-primary" id="btnRandomExam">🎲 Thi thử ngẫu nhiên 60 câu</button>
          <button class="btn" id="btnReviewAll">📖 Xem toàn bộ (${allSubjQs.length} câu)</button>
        </div>
      </div>

      <div id="examList">
        ${subj.exams.map((ex, idx) => `
          <div class="exam-row">
            <div class="exam-info">
              <h3>${esc(ex.title)}</h3>
              <p>${esc(ex.description || `${ex.questions.length} câu hỏi trắc nghiệm`)} • <strong>${ex.questions.length} câu</strong> • ${ex.durationMinutes || 60} phút</p>
            </div>
            <div class="exam-actions">
              <button class="btn" data-rev="${idx}">📖 Ôn đáp án</button>
              <button class="btn btn-primary" data-run="${idx}">⏱️ Thi thử</button>
            </div>
          </div>`).join("")}
      </div>
    `;

    document.getElementById("backDash").onclick = () => navigate("dashboard");
    document.getElementById("btnRandomExam").onclick = () => {
      const pool = [...allSubjQs];
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const picked = pool.slice(0, Math.min(60, pool.length));
      startExam(subj.id, {
        id: "random-" + Date.now(),
        title: `${subj.code} — Đề thi thử ngẫu nhiên (${picked.length} câu)`,
        durationMinutes: 60,
        questions: picked,
      }, false);
    };
    document.getElementById("btnReviewAll").onclick = () => {
      startReview(subj.id, {
        id: "all-" + subj.id,
        title: `${subj.code} — Toàn bộ ngân hàng câu hỏi`,
        questions: allSubjQs,
      });
    };

    root.querySelectorAll("[data-rev]").forEach((b) => {
      b.onclick = () => startReview(subj.id, subj.exams[Number(b.dataset.rev)]);
    });
    root.querySelectorAll("[data-run]").forEach((b) => {
      b.onclick = () => startExam(subj.id, subj.exams[Number(b.dataset.run)], true);
    });
  }

  function renderRunner(root) {
    const r = state.runner;
    const subj = getSubject(state.subjectId);
    const subjCode = subj ? subj.code : "CUSTOM";
    const answeredCount = Object.keys(r.answers).length;
    const total = r.questions.length;

    let scoreBanner = "";
    if (r.submitted) {
      let ok = 0;
      r.questions.forEach((q) => {
        if ((q.correctOptionIds || []).includes(r.answers[q.id])) ok++;
      });
      const pct = total ? Math.round((ok / total) * 100) : 0;
      scoreBanner = `
        <div class="card" style="margin-bottom:18px;border-color:${pct >= 70 ? "var(--ok-border)" : "var(--err-border)"};background:${pct >= 70 ? "var(--ok-bg)" : "var(--err-bg)"};">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
            <div>
              <h2 style="margin:0 0 4px;">Kết quả: ${ok} / ${total} câu đúng (${pct}%)</h2>
              <div style="font-size:0.9rem;">${pct >= 70 ? "🎉 Chúc mừng! Bạn đã đạt ngưỡng qua môn (≥70%)." : "💪 Cố lên! Các câu làm sai đã được tự động lưu vào Sổ tay câu sai để bạn ôn lại."}</div>
            </div>
            <div class="exam-actions">
              <button class="btn" id="btnRetryExam">🔄 Làm lại</button>
              <button class="btn btn-primary" id="btnExitExam">← Quay lại môn</button>
            </div>
          </div>
        </div>`;
    }

    root.innerHTML = `
      <div class="runner-bar">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <button class="btn-ghost" id="btnBackSubj">← Thoát</button>
          <strong>${esc(state.exam.title)}</strong>
          <span class="badge badge-muted">${answeredCount}/${total} câu</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <label style="font-size:0.82rem;display:flex;align-items:center;gap:5px;cursor:pointer;">
            <input type="checkbox" id="chkInstant" ${r.instantCheck ? "checked" : ""} ${r.submitted ? "disabled" : ""} />
            Chấm ngay từng câu
          </label>
          <span class="timer" id="timerDisplay">⏱️ ${fmtTime(r.secondsLeft)}</span>
          ${r.submitted ? "" : `<button class="btn btn-primary" id="btnSubmitExam">Nộp bài</button>`}
        </div>
      </div>

      ${scoreBanner}

      <div class="nav-grid">
        ${r.questions.map((q, idx) => {
          const ans = r.answers[q.id];
          let cls = "q-dot";
          if (r.submitted || (r.instantCheck && ans)) {
            if (ans && (q.correctOptionIds || []).includes(ans)) cls += " ok";
            else if (ans) cls += " err";
          } else if (ans) {
            cls += " done";
          }
          if (r.flagged.has(q.id)) cls += " flagged";
          return `<button class="${cls}" data-jump="rq-${idx}">${idx + 1}</button>`;
        }).join("")}
      </div>

      <div id="runnerQs">
        ${r.questions.map((q, idx) => {
          const chosen = r.answers[q.id];
          const reveal = r.submitted || (r.instantCheck && Boolean(chosen));
          const isStar = Boolean(state.starred[q.id]);
          const isFlag = r.flagged.has(q.id);
          return `
            <article class="q-card" id="rq-${idx}">
              <div class="q-head">
                <span class="q-num">Câu ${idx + 1}</span>
                <div style="margin-left:auto;display:flex;gap:6px;">
                  <button class="btn-ghost" data-flag="${esc(q.id)}" style="${isFlag ? "border-color:#f59e0b;color:#f59e0b;" : ""}">🚩 ${isFlag ? "Đã cắm cờ" : "Cắm cờ"}</button>
                  <button class="btn-ghost" data-star="${idx}" style="${isStar ? "border-color:#f59e0b;color:#f59e0b;" : ""}">${isStar ? "⭐ Đã lưu" : "☆ Lưu"}</button>
                </div>
              </div>
              <div class="q-prompt">${esc(q.prompt)}</div>
              <div class="opt-list">
                ${(q.options || []).map((o) => {
                  const isCorrect = (q.correctOptionIds || []).includes(o.id);
                  let cls = "opt-btn";
                  if (reveal) {
                    if (isCorrect) cls += " correct";
                    else if (chosen === o.id) cls += " wrong";
                  } else if (chosen === o.id) {
                    cls += " selected";
                  }
                  return `<button class="${cls}" data-qid="${esc(q.id)}" data-oid="${esc(o.id)}"><strong>${esc(o.id)}.</strong> ${esc(o.text)}</button>`;
                }).join("")}
              </div>
              ${reveal && q.explanation ? `<div class="exp-box">💡 ${formatExp(q.explanation)}</div>` : ""}
            </article>`;
        }).join("")}
      </div>
    `;

    document.getElementById("btnBackSubj").onclick = () => openSubject(state.subjectId);
    const chk = document.getElementById("chkInstant");
    if (chk) chk.onchange = () => { r.instantCheck = chk.checked; render(); };
    const subBtn = document.getElementById("btnSubmitExam");
    if (subBtn) subBtn.onclick = () => submitExam();
    const retryBtn = document.getElementById("btnRetryExam");
    if (retryBtn) retryBtn.onclick = () => startExam(state.subjectId, state.exam, r.instantCheck);
    const exitBtn = document.getElementById("btnExitExam");
    if (exitBtn) exitBtn.onclick = () => openSubject(state.subjectId);

    root.querySelectorAll("[data-jump]").forEach((b) => {
      b.onclick = () => document.getElementById(b.dataset.jump)?.scrollIntoView({ behavior: "smooth" });
    });
    root.querySelectorAll("[data-flag]").forEach((b) => {
      b.onclick = () => {
        const id = b.dataset.flag;
        if (r.flagged.has(id)) r.flagged.delete(id);
        else r.flagged.add(id);
        render();
      };
    });
    root.querySelectorAll("[data-star]").forEach((b) => {
      b.onclick = () => {
        toggleStar(r.questions[Number(b.dataset.star)], subjCode);
        render();
      };
    });
    root.querySelectorAll(".opt-btn[data-qid]").forEach((b) => {
      b.onclick = () => {
        if (r.submitted) return;
        const qid = b.dataset.qid;
        const oid = b.dataset.oid;
        if (r.instantCheck && r.answers[qid]) return;
        r.answers[qid] = oid;
        if (r.instantCheck) {
          const q = r.questions.find((x) => x.id === qid);
          if (q && !(q.correctOptionIds || []).includes(oid)) {
            recordMistake(q, subjCode);
          }
        }
        render();
      };
    });
  }

  function renderReview(root) {
    const subj = getSubject(state.subjectId);
    const subjCode = subj ? subj.code : "CUSTOM";
    const s = state.searchQuery.trim().toLowerCase();
    const qs = (state.exam.questions || []).filter((q) =>
      !s ||
      q.prompt.toLowerCase().includes(s) ||
      (q.explanation || "").toLowerCase().includes(s) ||
      (q.options || []).some((o) => o.text.toLowerCase().includes(s))
    );

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button class="btn-ghost" id="btnRevBack" style="margin-bottom:8px;">← Quay lại môn</button>
          <h1 class="page-title">${esc(state.exam.title)}</h1>
          <p class="page-sub">Chế độ Ôn tập • Đang hiển thị ${qs.length} / ${state.exam.questions.length} câu</p>
        </div>
        <div class="exam-actions">
          <button class="btn" id="btnToggleAns">${state.reviewHideAns ? "👁️ Hiện đáp án" : "🙈 Ẩn đáp án"}</button>
          <button class="btn" id="btnPrintRev">🖨️ In / PDF</button>
          <button class="btn btn-primary" id="btnGoQuiz">⏱️ Thi thử đề này</button>
        </div>
      </div>

      <div class="toolbar">
        <input class="input" id="revSearch" type="search" placeholder="Tìm kiếm câu hỏi, đáp án hoặc giải thích..." value="${esc(state.searchQuery)}" />
      </div>

      <div id="revList">
        ${qs.map((q, idx) => {
          const isStar = Boolean(state.starred[q.id]);
          return `
            <article class="q-card">
              <div class="q-head">
                <span class="q-num">Câu ${idx + 1}</span>
                <button class="btn-ghost" data-rstar="${esc(q.id)}" style="margin-left:auto;${isStar ? "border-color:#f59e0b;color:#f59e0b;" : ""}">${isStar ? "⭐ Đã lưu" : "☆ Lưu câu khó"}</button>
              </div>
              <div class="q-prompt">${esc(q.prompt)}</div>
              <div class="opt-list">
                ${(q.options || []).map((o) => {
                  const ok = !state.reviewHideAns && (q.correctOptionIds || []).includes(o.id);
                  return `<div class="opt-btn ${ok ? "correct" : ""}" style="cursor:default;"><strong>${esc(o.id)}.</strong> ${esc(o.text)} ${ok ? "✅" : ""}</div>`;
                }).join("")}
              </div>
              ${!state.reviewHideAns && q.explanation ? `<div class="exp-box">💡 ${formatExp(q.explanation)}</div>` : ""}
            </article>`;
        }).join("")}
      </div>
    `;

    document.getElementById("btnRevBack").onclick = () => openSubject(state.subjectId);
    document.getElementById("btnToggleAns").onclick = () => { state.reviewHideAns = !state.reviewHideAns; render(); };
    document.getElementById("btnPrintRev").onclick = () => window.print();
    document.getElementById("btnGoQuiz").onclick = () => startExam(state.subjectId, state.exam, true);

    const inp = document.getElementById("revSearch");
    inp.oninput = () => {
      state.searchQuery = inp.value;
      const pos = inp.selectionStart;
      render();
      const nextInp = document.getElementById("revSearch");
      nextInp.focus();
      nextInp.setSelectionRange(pos, pos);
    };

    root.querySelectorAll("[data-rstar]").forEach((b) => {
      b.onclick = () => {
        const q = state.exam.questions.find((x) => x.id === b.dataset.rstar);
        if (q) toggleStar(q, subjCode);
        render();
      };
    });
  }

  function renderSavedCollection(root, type) {
    const isMistake = type === "mistakes";
    const map = isMistake ? state.mistakes : state.starred;
    const items = Object.values(map);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">${isMistake ? "📕 Sổ tay câu sai" : "⭐ Câu hỏi đã lưu"}</h1>
          <p class="page-sub">${items.length} câu hỏi đang được lưu trên trình duyệt của bạn.</p>
        </div>
        ${items.length ? `
          <div class="exam-actions">
            <button class="btn btn-primary" id="btnPracticeSaved">⏱️ Luyện lại ${items.length} câu này</button>
            <button class="btn btn-danger" id="btnClearSaved">🗑️ Xóa tất cả</button>
          </div>` : ""}
      </div>

      ${!items.length ? `<div class="card">Chưa có câu hỏi nào. Khi bạn làm sai trong phòng thi thử hoặc bấm ⭐ Lưu, câu hỏi sẽ tự động hiện tại đây!</div>` : items.map((q, idx) => `
        <article class="q-card">
          <div class="q-head">
            <span class="q-num">Câu ${idx + 1}</span>
            ${q.subjectCode ? `<span class="badge">${esc(q.subjectCode)}</span>` : ""}
            <button class="btn-ghost" data-del="${esc(q.id)}" style="margin-left:auto;">✓ Đã thuộc / Xóa</button>
          </div>
          <div class="q-prompt">${esc(q.prompt)}</div>
          <div class="opt-list">
            ${(q.options || []).map((o) => {
              const ok = (q.correctOptionIds || []).includes(o.id);
              return `<div class="opt-btn ${ok ? "correct" : ""}" style="cursor:default;"><strong>${esc(o.id)}.</strong> ${esc(o.text)} ${ok ? "✅" : ""}</div>`;
            }).join("")}
          </div>
          ${q.explanation ? `<div class="exp-box">💡 ${formatExp(q.explanation)}</div>` : ""}
        </article>`).join("")}
    `;

    const pBtn = document.getElementById("btnPracticeSaved");
    if (pBtn) {
      pBtn.onclick = () => {
        const firstSubj = getAllSubjects()[0];
        startExam(firstSubj ? firstSubj.id : "swt301", {
          id: type + "-practice",
          title: isMistake ? "Luyện lại Sổ tay câu sai" : "Luyện lại Câu hỏi đã lưu",
          durationMinutes: Math.max(10, items.length),
          questions: items,
        }, true);
      };
    }
    const cBtn = document.getElementById("btnClearSaved");
    if (cBtn) {
      cBtn.onclick = () => {
        if (!confirm("Bạn chắc chắn muốn xóa toàn bộ danh sách này?")) return;
        if (isMistake) { state.mistakes = {}; saveLS(LS_MISTAKES, {}); }
        else { state.starred = {}; saveLS(LS_STARRED, {}); }
        render();
      };
    }
    root.querySelectorAll("[data-del]").forEach((b) => {
      b.onclick = () => {
        delete map[b.dataset.del];
        saveLS(isMistake ? LS_MISTAKES : LS_STARRED, map);
        toast("Đã xóa khỏi danh sách");
        render();
      };
    });
  }

  function renderImport(root) {
    const subjects = getAllSubjects();
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">➕ Thêm môn học & Import bộ đề</h1>
          <p class="page-sub">Tự thêm môn mới (SWR302, FER202, PRJ301...) hoặc nạp đề từ file JSON / văn bản ngay trên trình duyệt.</p>
        </div>
        <div class="exam-actions">
          <button class="btn" id="btnDlSample">⬇️ Tải file mẫu JSON</button>
          <button class="btn" id="btnExportBackup">💾 Sao lưu dữ liệu</button>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <h2 style="margin:0 0 14px;font-size:1.08rem;">1. Tạo môn học mới</h2>
          <div class="form-group">
            <label>Mã môn (VD: SWR302, FER202)</label>
            <input class="input" id="newSubjCode" placeholder="SWR302" />
          </div>
          <div class="form-group">
            <label>Tên môn học</label>
            <input class="input" id="newSubjName" placeholder="Software Requirement" />
          </div>
          <div class="form-group">
            <label>Học kỳ / Ghi chú</label>
            <input class="input" id="newSubjSem" placeholder="Kỳ 5" />
          </div>
          <button class="btn btn-primary full-width" id="btnCreateSubj">Tạo môn học</button>
        </div>

        <div class="card">
          <h2 style="margin:0 0 14px;font-size:1.08rem;">2. Import bộ đề vào môn</h2>
          <div class="form-group">
            <label>Chọn môn học đích</label>
            <select class="select" id="impTargetSubj">
              ${subjects.map((s) => `<option value="${esc(s.id)}">${esc(s.code)} — ${esc(s.name)}</option>`).join("")}
            </select>
          </div>
          <div class="form-group">
            <label>Tên bộ đề</label>
            <input class="input" id="impExamTitle" placeholder="VD: Đề FE FA26 (60 câu)" />
          </div>
          <div class="form-group">
            <label>Chọn file .json hoặc dán nội dung JSON / TXT (Câu hỏi | Đáp án)</label>
            <input type="file" id="impFile" accept=".json,.txt" style="margin-bottom:8px;" />
            <textarea class="textarea" id="impText" placeholder='Dán mảng JSON câu hỏi hoặc mỗi dòng: Câu hỏi | Đáp án'></textarea>
            <div class="helper">Hỗ trợ cả JSON chuẩn A/B/C/D (có giải thích) lẫn định dạng nhanh <code>Câu hỏi | Đáp án</code>.</div>
          </div>
          <button class="btn btn-primary full-width" id="btnDoImport">📥 Import bộ đề ngay</button>
        </div>
      </div>
    `;

    document.getElementById("btnDlSample").onclick = () => {
      const sample = [
        {
          prompt: "Which technique is a black-box test design technique?",
          options: [
            { id: "A", text: "Statement coverage" },
            { id: "B", text: "Equivalence partitioning" },
            { id: "C", text: "Branch coverage" },
            { id: "D", text: "Path testing" },
          ],
          correctOptionIds: ["B"],
          explanation: "Equivalence partitioning (Phân vùng tương đương) là kỹ thuật kiểm thử hộp đen.",
        },
      ];
      const blob = new Blob([JSON.stringify(sample, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "sample_exam_import.json";
      a.click();
    };

    document.getElementById("btnExportBackup").onclick = () => {
      const backup = {
        customSubjects: state.customSubjects,
        mistakes: state.mistakes,
        starred: state.starred,
        history: state.history,
      };
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "fpt_study_hub_backup.json";
      a.click();
      toast("Đã xuất file sao lưu!");
    };

    document.getElementById("btnCreateSubj").onclick = () => {
      const code = document.getElementById("newSubjCode").value.trim().toUpperCase();
      const name = document.getElementById("newSubjName").value.trim();
      const sem = document.getElementById("newSubjSem").value.trim() || "Tự chọn";
      if (!code || !name) return toast("Vui lòng nhập Mã môn và Tên môn!");
      const id = code.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (getSubject(id)) return toast("Môn học này đã tồn tại!");
      const palette = ["#7c3aed", "#059669", "#d97706", "#db2777", "#0891b2"];
      state.customSubjects.push({
        id, code, name, semester: sem,
        description: `Bộ đề tự thêm cho môn ${code} — ${name}.`,
        color: palette[state.customSubjects.length % palette.length],
        exams: [],
      });
      saveLS(LS_CUSTOM_SUBJECTS, state.customSubjects);
      toast(`Đã tạo môn ${code}!`);
      render();
    };

    document.getElementById("impFile").onchange = (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { document.getElementById("impText").value = reader.result; };
      reader.readAsText(file, "utf-8");
    };

    document.getElementById("btnDoImport").onclick = () => {
      const targetId = document.getElementById("impTargetSubj").value;
      const title = document.getElementById("impExamTitle").value.trim() || `Bộ đề Import (${new Date().toLocaleDateString("vi-VN")})`;
      const raw = document.getElementById("impText").value.trim();
      if (!raw) return toast("Vui lòng chọn file hoặc dán nội dung câu hỏi!");

      let questions = [];
      try {
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (parsed.questions || []);
        questions = arr.map((q, i) => ({
          id: q.id || `imp-${Date.now()}-${i}`,
          prompt: q.prompt || q.question || "",
          options: q.options || [],
          correctOptionIds: q.correctOptionIds || (q.answer ? [q.answer] : []),
          explanation: q.explanation || "",
        })).filter((q) => q.prompt && q.options.length);
      } catch {
        // Fallback: parse "Question | Answer" lines and auto-build 4 choices
        const pairs = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.includes("|")).map((l) => {
          const [q, a] = l.split("|", 2);
          return { q: q.trim(), a: a.trim() };
        }).filter((x) => x.q && x.a);

        const allAns = [...new Set(pairs.map((p) => p.a))];
        questions = pairs.map((p, i) => {
          const others = allAns.filter((x) => x !== p.a).sort(() => Math.random() - 0.5).slice(0, 3);
          const optsText = [p.a, ...others].sort(() => Math.random() - 0.5);
          const letters = ["A", "B", "C", "D"];
          const options = optsText.map((t, idx) => ({ id: letters[idx], text: t }));
          const correctId = options.find((o) => o.text === p.a).id;
          return {
            id: `txt-${Date.now()}-${i}`,
            prompt: p.q,
            options,
            correctOptionIds: [correctId],
            explanation: `Đáp án đúng: ${correctId}. ${p.a}`,
          };
        });
      }

      if (!questions.length) return toast("Không đọc được câu hỏi hợp lệ. Hãy kiểm tra lại định dạng!");

      let targetCustom = state.customSubjects.find((s) => s.id === targetId);
      if (!targetCustom) {
        const base = getSubject(targetId);
        targetCustom = { ...base, exams: [] };
        state.customSubjects.push(targetCustom);
      }
      targetCustom.exams.unshift({
        id: `exam-imp-${Date.now()}`,
        title,
        description: `Bộ đề tự import (${questions.length} câu).`,
        durationMinutes: 60,
        questions,
      });
      saveLS(LS_CUSTOM_SUBJECTS, state.customSubjects);
      toast(`Đã import thành công ${questions.length} câu hỏi!`);
      openSubject(targetId);
    };
  }

  function render() {
    renderSidebar();
    const root = document.getElementById("mainView");
    if (state.view === "dashboard") renderDashboard(root);
    else if (state.view === "subject") renderSubject(root);
    else if (state.view === "runner") renderRunner(root);
    else if (state.view === "review") renderReview(root);
    else if (state.view === "mistakes") renderSavedCollection(root, "mistakes");
    else if (state.view === "starred") renderSavedCollection(root, "starred");
    else if (state.view === "import") renderImport(root);
  }

  // Init listeners
  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.onclick = () => navigate(btn.dataset.view);
  });
  document.getElementById("menuBtn").onclick = () => {
    document.getElementById("sidebar").classList.toggle("open");
  };
  const toggleTheme = () => applyTheme(!document.body.classList.contains("dark"));
  document.getElementById("themeToggle").onclick = toggleTheme;
  document.getElementById("themeToggleMobile").onclick = toggleTheme;

  applyTheme(loadLS(LS_THEME, "light") === "dark");
  render();
})();
