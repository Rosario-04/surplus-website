"use strict";

(function () {
  const rootId = "myPlanHome";

  function weekKey() {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const day = start.getUTCDay() || 7;
    start.setUTCDate(start.getUTCDate() - day + 1);
    return start.toISOString().slice(0, 10);
  }

  function readDone() {
    try {
      const saved = JSON.parse(localStorage.getItem(`surplus-week-moves:${weekKey()}`) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch (error) {
      return {};
    }
  }

  function writeDone(done) {
    localStorage.setItem(`surplus-week-moves:${weekKey()}`, JSON.stringify(done));
  }

  let celebrateMonth = "";
  let tipsReady = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function skeleton(label) {
    return `<div class="plan-skeleton" aria-busy="true"><span class="plan-skeleton-label">${label}</span><div class="sk sk-hero"></div><div class="sk-row"><div class="sk"></div><div class="sk"></div></div><div class="sk sk-chart"></div></div>`;
  }

  function render(payload) {
    const root = document.getElementById(rootId);
    const progress = document.getElementById("progressTracker");
    const view = window.SurplusPlanView;
    if (!view) return;
    const celebrate = celebrateMonth;
    celebrateMonth = "";
    const options = { done: readDone(), checkins: payload && payload.checkins, now: new Date(), celebrate };
    if (root) root.innerHTML = view.homeHtml(payload, options);
    const money = document.getElementById("moneyPlan");
    const debt = document.getElementById("debtPlan");
    if (money && view.moneyHtml) money.innerHTML = view.moneyHtml(payload);
    if (debt && view.debtHtml) debt.innerHTML = view.debtHtml(payload, options);
    if (progress) progress.innerHTML = view.progressHtml(payload, options);
    enhance(root);
    enhance(progress);
  }

  function bindDonut(root) {
    root.querySelectorAll(".snapshot-donut").forEach(donut => {
      if (donut.dataset.ready === "true") return;
      donut.dataset.ready = "true";
      const mark = index => {
        donut.querySelectorAll("[data-slice]").forEach(node => {
          node.classList.toggle("is-on", node.dataset.slice === index);
        });
        donut.classList.toggle("is-hot", index != null);
      };
      donut.addEventListener("pointerover", event => {
        const node = event.target.closest("[data-slice]");
        mark(node ? node.dataset.slice : null);
      });
      donut.addEventListener("pointerout", event => {
        if (!donut.contains(event.relatedTarget)) mark(null);
      });
    });
  }

  function separateMonthLabels(axes) {
    if (!axes) return;
    const labels = [...axes.querySelectorAll(".inspect-xlabel")];
    labels.forEach(label => { label.hidden = false; });
    let guard = 0;
    while (guard < labels.length) {
      guard += 1;
      const shown = labels.filter(label => !label.hidden);
      let dropped = false;
      for (let index = 1; index < shown.length; index += 1) {
        const previous = shown[index - 1].getBoundingClientRect();
        const current = shown[index].getBoundingClientRect();
        if (previous.width < 1 || current.width < 1) return;
        if (previous.right + 8 > current.left) {
          const drop = index === shown.length - 1 ? shown[index - 1] : shown[index];
          drop.hidden = true;
          dropped = true;
          break;
        }
      }
      if (!dropped) break;
    }
  }

  function bindInspect(root) {
    const view = window.SurplusPlanView;
    if (!view) return;
    root.querySelectorAll("[data-inspect]").forEach(setupInspect);

    function setupInspect(host) {
      const dataNode = host.querySelector(".inspect-json");
      if (!dataNode || host.dataset.ready === "true") return;
      host.dataset.ready = "true";
      let model;
      try {
        model = JSON.parse(dataNode.textContent || "{}");
      } catch (error) {
        return;
      }
      const state = { metric: model.metric || "savings", range: "all" };
      const plot = host.querySelector(".inspect-plot");
      if (plot && typeof ResizeObserver === "function") {
        const observer = new ResizeObserver(() => separateMonthLabels(plot.querySelector(".inspect-axes")));
        observer.observe(plot);
      }
      const readout = host.querySelector(".inspect-readout");
      const rule = host.querySelector(".inspect-rule");
      let tip = plot && plot.querySelector(".inspect-tip");

      function visiblePoints() {
        return view.filterHistory(model.points || [], state.range);
      }

      function metric() {
        return (view.historyMetrics(model.points || []).find(item => item.id === state.metric)) || view.defaultHistoryMetric(model.points || []);
      }

      function knownPoints() {
        const current = metric();
        return visiblePoints().map((point, index) => ({ point, index, value: view.metricValue(point, current) })).filter(item => item.value != null);
      }

      function paint(selectedIndex) {
        const current = metric();
        const rows = visiblePoints();
        if (!current || !plot) return;
        const svg = plot.querySelector("svg");
        const next = view.historySvg(rows, current, selectedIndex);
        if (svg) svg.outerHTML = next;
        else plot.insertAdjacentHTML("afterbegin", next);
        let axes = plot.querySelector(".inspect-axes");
        if (!axes) {
          axes = document.createElement("div");
          axes.className = "inspect-axes";
          axes.setAttribute("aria-hidden", "true");
          plot.appendChild(axes);
        }
        axes.innerHTML = view.historyAxes(rows, current);
        separateMonthLabels(axes);
        const known = knownPoints();
        const selected = known.find(item => item.index === selectedIndex) || known[known.length - 1];
        const previous = selected ? known.filter(item => item.index < selected.index).pop() || null : null;
        if (readout && selected) readout.innerHTML = view.historyHead(selected, previous, current);
        if (!tip && plot) {
          tip = document.createElement("div");
          tip.className = "inspect-tip";
          plot.appendChild(tip);
        }
        if (rule && selected && rows.length > 1) placeMarker(rows.length, selected.index, selected.point.label, view.formatMoney(selected.value), previous ? view.historyChange(selected.value, previous.value, current) : null);
        else if (rule) {
          rule.hidden = rows.length < 2;
          tip.hidden = true;
        }
        host.querySelectorAll("[data-inspect-metric]").forEach(button => {
          button.setAttribute("aria-pressed", button.dataset.inspectMetric === current.id ? "true" : "false");
        });
        slideNav();
      }

      function placeMarker(count, index, month, value, change) {
        const left = view.historyXFraction(index, count) * 100;
        rule.hidden = false;
        rule.style.left = `${left}%`;
        tip.hidden = false;
        tip.innerHTML = `<strong>${escapeText(month)}</strong><span>${escapeText(value)}</span><em class="${change ? change.tone : "flat"}">${escapeText(change ? change.pill : "No check-in")}</em>`;
        const point = plot.querySelector("svg circle.chart-scrub") || plot.querySelector("svg circle.chart-dot");
        const plotBox = plot.getBoundingClientRect();
        const pointBox = point ? point.getBoundingClientRect() : null;
        const pointY = pointBox ? pointBox.top - plotBox.top : plotBox.height / 2;
        const pointX = pointBox ? pointBox.left - plotBox.left : plotBox.width * left / 100;
        const tipWidth = 148;
        const tipHeight = 78;
        const highRight = pointY < plotBox.height * 0.38 && pointX > plotBox.width * 0.55;
        let topPx = pointY - tipHeight - 18;
        let leftPx = pointX - tipWidth - 12;
        if (highRight) {
          topPx = 8;
          leftPx = 12;
        } else {
          if (topPx < 4) topPx = Math.min(plotBox.height - tipHeight - 8, pointY + 22);
          if (leftPx < 8) leftPx = pointX + 20;
          if (leftPx + tipWidth > plotBox.width - 8) leftPx = Math.max(8, pointX - tipWidth - 12);
        }
        tip.style.top = `${Math.round(topPx)}px`;
        tip.style.bottom = "auto";
        tip.style.left = `${Math.round(leftPx)}px`;
        tip.style.right = "auto";
        tip.style.width = `${tipWidth}px`;
        tip.style.transform = "none";
      }

      function selectAt(clientX) {
        const rows = visiblePoints();
        if (!plot || !rows.length) return;
        const box = plot.getBoundingClientRect();
        const fraction = (clientX - box.left) / Math.max(1, box.width);
        let index = 0;
        let best = Infinity;
        rows.forEach((point, pointIndex) => {
          const distance = Math.abs(view.historyXFraction(pointIndex, rows.length) - fraction);
          if (distance < best) {
            best = distance;
            index = pointIndex;
          }
        });
        const current = metric();
        if (view.metricValue(rows[index], current) == null) {
          paint(-1);
          if (readout) readout.innerHTML = `<div class="inspect-head"><div><p class="inspect-when">${escapeText(rows[index].label)}</p><p class="inspect-value">No check-in</p></div></div>`;
          placeMarker(rows.length, index, rows[index].label, "No check-in", null);
          return;
        }
        paint(index);
      }

      host.addEventListener("click", event => {
        const metricButton = event.target.closest("[data-inspect-metric]");
        const rangeButton = event.target.closest("[data-inspect-range]");
        if (metricButton) {
          state.metric = metricButton.dataset.inspectMetric;
          host.querySelectorAll("[data-inspect-metric]").forEach(button => button.setAttribute("aria-pressed", button === metricButton ? "true" : "false"));
          paint();
        }
        if (rangeButton) {
          state.range = rangeButton.dataset.inspectRange;
          host.querySelectorAll("[data-inspect-range]").forEach(button => button.setAttribute("aria-pressed", button === rangeButton ? "true" : "false"));
          paint();
        }
      });

      let drag = null;
      plot.addEventListener("pointerdown", event => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: event.pointerType === "mouse" };
        if (event.pointerType === "mouse") selectAt(event.clientX);
      });
      plot.addEventListener("pointermove", event => {
        if (event.pointerType === "mouse" && !drag) {
          selectAt(event.clientX);
          return;
        }
        if (!drag || event.pointerId !== drag.id) return;
        const dx = Math.abs(event.clientX - drag.x);
        const dy = Math.abs(event.clientY - drag.y);
        if (!drag.horizontal) {
          if (dx < 10 && dy < 10) return;
          if (dy > dx) {
            drag = null;
            return;
          }
          drag.horizontal = true;
        }
        if (event.cancelable) event.preventDefault();
        selectAt(event.clientX);
      }, { passive: false });
      function endDrag(event) {
        if (drag && event.pointerId === drag.id) drag = null;
      }
      plot.addEventListener("pointerup", endDrag);
      plot.addEventListener("pointercancel", endDrag);
      plot.addEventListener("keydown", event => {
        const known = knownPoints();
        if (!known.length) return;
        const currentLeft = parseFloat(rule && rule.style.left || "100");
        const rows = visiblePoints();
        const currentIndex = rows.length <= 1 ? 0 : Math.round((currentLeft / 100) * (rows.length - 1));
        const place = known.findIndex(item => item.index >= currentIndex);
        if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
          event.preventDefault();
          const step = event.key === "ArrowRight" ? 1 : -1;
          const next = known[Math.max(0, Math.min(known.length - 1, (place < 0 ? known.length - 1 : place) + step))];
          if (next) paint(next.index);
        }
      });
      paint();
    }
  }

  function escapeText(value) {
    return String(value == null ? "" : value).replace(/[&<>]/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[character]));
  }

  function enhance(root) {
    if (!root) return;
    reveal(root);
    countUp(root);
    bindInspect(root);
    bindDonut(root);
    stageEntrance(root);
    slideNav();
    const form = root.querySelector("#checkinForm");
    if (form) prepareCheckin(form);
    syncCheckinSheet();
  }

  function reveal(root) {
    const nodes = root.querySelectorAll(".plan-reveal");
    if (!nodes.length || reducedMotion || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-in");
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.01 });
    nodes.forEach(node => {
      node.classList.add("is-armed");
      observer.observe(node);
    });
  }

  function figureKey(node) {
    const label = node.parentElement && node.parentElement.querySelector("span");
    return `surplus-figure:${memberKey()}:${label ? label.textContent : "value"}`;
  }

  function countUp(root) {
    root.querySelectorAll("[data-count]").forEach(node => {
      const target = Number(node.dataset.count);
      const view = window.SurplusPlanView;
      if (!view || !Number.isFinite(target)) return;
      const key = figureKey(node);
      const previous = Number(sessionStorage.getItem(key));
      const from = Number.isFinite(previous) ? previous : 0;
      sessionStorage.setItem(key, String(target));
      if (reducedMotion || from === target) {
        node.textContent = view.formatMoney(target);
        return;
      }
      const started = performance.now();
      function frame(now) {
        const progress = Math.min(1, (now - started) / 450);
        const eased = 1 - Math.pow(1 - progress, 3);
        node.textContent = view.formatMoney(from + (target - from) * eased);
        if (progress < 1) requestAnimationFrame(frame);
        else node.textContent = view.formatMoney(target);
      }
      requestAnimationFrame(frame);
    });
  }

  function stageEntrance(root) {
    if (reducedMotion) return;
    const nav = document.querySelector(".sidebar");
    if (nav && !nav.dataset.risen) {
      nav.dataset.risen = "1";
      nav.classList.add("rise-in");
    }
    root.querySelectorAll(".my-plan-block, .plan-next").forEach((node, index) => {
      node.style.animationDelay = `${80 + index * 55}ms`;
      node.classList.add("rise-in");
    });
  }

  function placePill(container, active, className) {
    if (!container || !active) return;
    let pill = container.querySelector(`:scope > .${className}`);
    if (!pill) {
      pill = document.createElement("span");
      pill.className = className;
      pill.setAttribute("aria-hidden", "true");
      container.appendChild(pill);
    }
    const box = container.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    pill.style.width = `${item.width}px`;
    pill.style.height = `${item.height}px`;
    pill.style.transform = `translate(${item.left - box.left}px, ${item.top - box.top}px)`;
  }

  function slideNav() {
    const sidebar = document.querySelector(".sidebar");
    placePill(sidebar, sidebar && sidebar.querySelector(".nav-item.active"), "nav-slide");
    document.querySelectorAll(".inspect-switch, .inspect-ranges").forEach(bar => {
      placePill(bar, bar.querySelector("[aria-pressed='true']"), "tab-slide");
    });
  }

  function openSheet(title, body) {
    let sheet = document.getElementById("planSheet");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "planSheet";
      sheet.className = "plan-sheet";
      sheet.innerHTML = `<div class="plan-sheet-backdrop" data-sheet-close></div><aside class="plan-sheet-panel" role="dialog" aria-modal="true"><button class="plan-sheet-close" type="button" data-sheet-close>Close</button><h2></h2><p></p></aside>`;
      document.body.appendChild(sheet);
    }
    sheet.querySelector("h2").textContent = title;
    sheet.querySelector("p").textContent = body;
    sheet.hidden = false;
  }

  function closeSheet() {
    const sheet = document.getElementById("planSheet");
    if (sheet) sheet.hidden = true;
  }

  function morphButton(button, saving, done) {
    if (!button) return;
    let label = button.querySelector(".morph-label");
    if (!label) {
      label = document.createElement("span");
      label.className = "morph-label";
      label.textContent = button.textContent.trim();
      button.textContent = "";
      const fill = document.createElement("span");
      fill.className = "morph-fill";
      button.append(fill, label);
    }
    if (!button.dataset.lockedWidth) {
      const original = label.textContent;
      let widest = 0;
      [original, saving, done].forEach(text => {
        label.textContent = text;
        widest = Math.max(widest, button.getBoundingClientRect().width);
      });
      label.textContent = original;
      const width = Math.ceil(widest);
      button.dataset.lockedWidth = "1";
      button.style.flex = "0 0 auto";
      button.style.width = `${width}px`;
      button.style.minWidth = `${width}px`;
    }
    button.classList.add("is-saving");
    label.textContent = saving;
    window.setTimeout(() => {
      button.classList.remove("is-saving");
      label.textContent = done;
    }, reducedMotion ? 0 : 460);
  }

  function memberKey() {
    const email = window.CURRENT_MEMBER && window.CURRENT_MEMBER.email;
    const text = String(email || "").trim().toLowerCase();
    return text ? encodeURIComponent(text) : "";
  }

  function draftKey(form) {
    const who = memberKey();
    const month = form && form.elements.month && form.elements.month.value;
    if (!who || !month) return "";
    return `surplus-checkin-draft:${who}:${month}`;
  }

  function clearDrafts() {
    const keys = [];
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index);
      if (key && key.startsWith("surplus-checkin-draft:")) keys.push(key);
    }
    keys.forEach(key => sessionStorage.removeItem(key));
  }

  function readDraft(form) {
    const key = draftKey(form);
    if (!key) return null;
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      return saved && typeof saved === "object" ? saved : null;
    } catch (error) {
      return null;
    }
  }

  function writeDraft(form) {
    const key = draftKey(form);
    if (!key) return;
    const draft = {
      debtTotal: form.elements.debtTotal.value,
      savingsTotal: form.elements.savingsTotal.value,
      sideIncome: form.elements.sideIncome.value,
      takeHome: form.elements.takeHome.value,
      win: form.elements.win.value,
      shareWin: form.elements.shareWin.checked
    };
    sessionStorage.setItem(key, JSON.stringify(draft));
    const note = document.getElementById("checkinAutosave");
    if (note) {
      note.textContent = "Saved on this phone";
      note.classList.add("is-saved");
    }
  }

  function applyDraft(form) {
    const draft = readDraft(form);
    if (!draft) return;
    ["debtTotal", "savingsTotal", "sideIncome", "takeHome", "win"].forEach(name => {
      if (draft[name] != null && form.elements[name]) form.elements[name].value = draft[name];
    });
    if (form.elements.shareWin && draft.shareWin != null) form.elements.shareWin.checked = Boolean(draft.shareWin);
  }

  function checkinSteps(form) {
    return [...form.querySelectorAll(".checkin-step")];
  }

  function fillReview(form) {
    const box = form.querySelector("[data-checkin-review]");
    const view = window.SurplusPlanView;
    if (!box || !view) return;
    const rows = [
      ["Debt still owed", "debtTotal"],
      ["Cash savings", "savingsTotal"],
      ["Side income this month", "sideIncome"],
      ["Take-home this month, if you want", "takeHome"]
    ].map(([label, name]) => {
      const parsed = view.readMonthlyAmount(form.elements[name].value);
      const shown = !parsed.ok ? form.elements[name].value : parsed.value == null ? "—" : view.formatMoney(parsed.value);
      return `<div><dt>${label}</dt><dd>${String(shown).replace(/[&<>]/g, "")}</dd></div>`;
    });
    const win = String(form.elements.win.value || "").trim();
    rows.push(`<div><dt>One win, if you want</dt><dd>${(win || "—").replace(/[&<>]/g, "")}</dd></div>`);
    box.innerHTML = rows.join("");
  }

  function showCheckinStep(form, index, focusField) {
    const steps = checkinSteps(form);
    const next = Math.max(0, Math.min(steps.length - 1, index));
    form.classList.add("is-stepped");
    form.dataset.step = String(next);
    steps.forEach((step, stepIndex) => step.classList.toggle("is-current", stepIndex === next));
    const last = next === steps.length - 1;
    const back = form.querySelector("[data-checkin-back]");
    const forward = form.querySelector("[data-checkin-next]");
    const save = form.querySelector("[type=submit]");
    if (back) back.hidden = next === 0;
    if (forward) forward.hidden = last;
    if (save) save.hidden = !last;
    form.querySelectorAll("[data-checkin-dot]").forEach((dot, stepIndex) => {
      dot.classList.toggle("is-current", stepIndex === next);
      dot.classList.toggle("is-done", stepIndex < next);
      dot.setAttribute("aria-current", stepIndex === next ? "step" : "false");
    });
    if (last) fillReview(form);
    if (focusField) {
      const field = steps[next].querySelector("input, textarea");
      if (field) field.focus();
    }
    syncCheckinSheet();
  }

  function validateCheckinStep(form) {
    const step = form.querySelector(".checkin-step.is-current");
    const field = step && step.querySelector("input[name], textarea[name]");
    const error = document.getElementById("checkinError");
    const view = window.SurplusPlanView;
    if (!field || !view || !["debtTotal", "savingsTotal", "sideIncome", "takeHome"].includes(field.name)) {
      if (error) error.hidden = true;
      return true;
    }
    const parsed = view.readMonthlyAmount(field.value);
    if (!parsed.ok) {
      field.setAttribute("aria-invalid", "true");
      if (error) {
        error.hidden = false;
        error.textContent = parsed.error;
      }
      field.focus();
      return false;
    }
    field.removeAttribute("aria-invalid");
    if (error) error.hidden = true;
    return true;
  }

  function prepareCheckin(form) {
    applyDraft(form);
    if (!form.hidden) showCheckinStep(form, Number(form.dataset.step || 0), false);
  }

  function syncCheckinSheet() {
    const form = document.getElementById("checkinForm");
    const progress = document.getElementById("section-progress");
    const progressOpen = Boolean(progress && progress.classList.contains("active"));
    const open = progressOpen && form && !form.hidden && window.matchMedia("(max-width: 720px)").matches;
    document.body.classList.toggle("checkin-open", Boolean(open));
  }

  function ensureTips() {
    if (tipsReady) return;
    tipsReady = true;
    const tip = document.createElement("div");
    tip.className = "chart-tip";
    tip.hidden = true;
    document.body.appendChild(tip);
    function show(node, x, y) {
      tip.textContent = node.dataset.tip || "";
      tip.hidden = !tip.textContent;
      tip.style.left = `${x}px`;
      tip.style.top = `${y}px`;
    }
    document.addEventListener("pointerover", event => {
      const node = event.target.closest && event.target.closest("[data-tip]");
      if (!node) return;
      show(node, event.clientX, event.clientY);
    });
    document.addEventListener("pointermove", event => {
      if (tip.hidden) return;
      const node = event.target.closest && event.target.closest("[data-tip]");
      if (!node) {
        tip.hidden = true;
        return;
      }
      show(node, event.clientX, event.clientY);
    });
    document.addEventListener("pointerout", event => {
      const node = event.target.closest && event.target.closest("[data-tip]");
      if (node) tip.hidden = true;
    });
    document.addEventListener("focusin", event => {
      const node = event.target.closest && event.target.closest("[data-tip]");
      if (!node) return;
      const box = node.getBoundingClientRect();
      show(node, box.left + box.width / 2, box.top);
    });
    document.addEventListener("focusout", event => {
      if (event.target.closest && event.target.closest("[data-tip]")) tip.hidden = true;
    });
  }

  async function load() {
    const root = document.getElementById(rootId);
    const progress = document.getElementById("progressTracker");
    const view = window.SurplusPlanView;
    if (!root || !view) return;
    ensureTips();
    root.innerHTML = skeleton("Loading your plan…");
    if (progress) progress.innerHTML = skeleton("Loading your check-ins…");
    try {
      const [snapshotResponse, checkinResponse] = await Promise.all([
        fetch("/api/member/snapshot", { headers: { Accept: "application/json" } }),
        fetch("/api/member/checkins", { headers: { Accept: "application/json" } })
      ]);
      const snapshot = await snapshotResponse.json().catch(() => ({}));
      const checkin = await checkinResponse.json().catch(() => ({}));
      if (snapshotResponse.status === 401) {
        root.innerHTML = `<p class="snapshot-note">Sign in to see your plan.</p>`;
        return;
      }
      if (!snapshotResponse.ok) throw new Error(snapshot.error || "Your plan could not be loaded.");
      const banner = document.getElementById("snapshotBanner");
      if (banner && snapshot.snapshot) banner.hidden = true;
      window.__surplusHasSnapshot = Boolean(snapshot.snapshot && snapshot.snapshot.plan && snapshot.snapshot.plan.household);
      if (typeof window.renderHomeNextAction === "function") window.renderHomeNextAction();
      if (!checkinResponse.ok || !Array.isArray(checkin.checkins)) {
        render({
          ...snapshot,
          checkins: null,
          checkinsError: checkin.error || "Your check-ins could not be loaded. Nothing was changed."
        });
        return;
      }
      render({ ...snapshot, checkins: checkin.checkins });
    } catch (error) {
      root.innerHTML = `<p class="snapshot-error">${String(error.message || "Your plan could not be loaded.").replace(/[&<>]/g, "")}</p>`;
    }
  }

  document.addEventListener("submit", async event => {
    const form = event.target;
    if (!form || form.id !== "checkinForm") return;
    event.preventDefault();
    const error = document.getElementById("checkinError");
    const view = window.SurplusPlanView;
    const amounts = [];
    for (const name of ["debtTotal", "savingsTotal", "sideIncome", "takeHome"]) {
      const parsed = view.readMonthlyAmount(form.elements[name].value);
      if (!parsed.ok) {
        const field = form.elements[name];
        const step = field && field.closest(".checkin-step");
        if (step) showCheckinStep(form, Number(step.dataset.step), true);
        if (field) field.setAttribute("aria-invalid", "true");
        if (error) {
          error.hidden = false;
          error.textContent = parsed.error;
        }
        return;
      }
      amounts.push(parsed.value);
    }
    if (amounts.every(value => value == null)) {
      showCheckinStep(form, 0, true);
      if (error) {
        error.hidden = false;
        error.textContent = "Enter at least one amount for this month.";
      }
      return;
    }
    const button = form.querySelector("[type=submit]");
    if (button) {
      button.disabled = true;
      morphButton(button, "Saving...", "Saved");
    }
    try {
      const response = await fetch("/api/member/checkins", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          month: form.elements.month.value,
          debtTotal: amounts[0],
          savingsTotal: amounts[1],
          sideIncome: amounts[2],
          takeHome: amounts[3],
          win: form.elements.win.value,
          shareWin: form.elements.shareWin.checked
        })
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "This month could not be saved.");
      const key = draftKey(form);
      if (key) sessionStorage.removeItem(key);
      celebrateMonth = form.elements.month.value;
      document.body.classList.remove("checkin-open");
      await load();
    } catch (saveError) {
      if (button) button.disabled = false;
      if (error) {
        error.hidden = false;
        error.textContent = saveError.message || "This month could not be saved.";
      }
    }
  });

  document.addEventListener("click", event => {
    const form = document.getElementById("checkinForm");
    if (event.target.closest("[data-retry-checkins]")) load();
    if (event.target.closest("[data-open-progress]") && typeof window.navigateTo === "function") {
      window.navigateTo("progress");
    }
    if (event.target.closest("[data-checkin-next]") && form) {
      const index = Number(form.dataset.step || 0);
      if (validateCheckinStep(form)) showCheckinStep(form, index + 1, true);
    }
    if (event.target.closest("[data-checkin-back]") && form) {
      showCheckinStep(form, Number(form.dataset.step || 0) - 1, true);
    }
    const dot = event.target.closest("[data-checkin-dot]");
    if (dot && form) {
      const index = Number(dot.dataset.checkinDot);
      const current = Number(form.dataset.step || 0);
      if (index <= current || validateCheckinStep(form)) showCheckinStep(form, index, true);
    }
    const key = event.target.closest("[data-key]");
    if (key && form && !form.hidden) {
      const input = form.querySelector(".checkin-step.is-current input");
      if (input && !input.readOnly) {
        const digit = key.dataset.key;
        if (digit === "back") input.value = input.value.slice(0, -1);
        else if (!(digit === "." && input.value.includes("."))) input.value = `${input.value}${digit}`;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    const opener = event.target.closest("[data-checkin-open]");
    if (opener && form) {
      form.hidden = false;
      opener.hidden = true;
      showCheckinStep(form, Number(form.dataset.step || 0), true);
    }
    if (event.target.closest("[data-checkin-close]") && form) {
      form.hidden = true;
      const open = document.querySelector("[data-checkin-open]");
      if (open) {
        open.hidden = false;
        open.textContent = document.querySelector(".checkin-complete") ? "Update this month" : "Continue check-in";
      }
      syncCheckinSheet();
    }
  });

  document.addEventListener("input", event => {
    const form = event.target.closest && event.target.closest("#checkinForm");
    if (!form) return;
    event.target.removeAttribute("aria-invalid");
    writeDraft(form);
  });

  document.addEventListener("change", event => {
    const form = event.target.closest && event.target.closest("#checkinForm");
    if (!form || event.target.name !== "shareWin") return;
    writeDraft(form);
  });

  document.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.target.tagName === "TEXTAREA") return;
    const form = event.target.closest && event.target.closest("#checkinForm");
    if (!form) return;
    const last = Number(form.dataset.step || 0) >= checkinSteps(form).length - 1;
    if (last) return;
    event.preventDefault();
    if (validateCheckinStep(form)) showCheckinStep(form, Number(form.dataset.step || 0) + 1, true);
  });

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-mark-move]");
    if (!button || !document.getElementById(rootId)?.contains(button)) return;
    const done = readDone();
    const id = button.dataset.markMove;
    done[id] = !done[id];
    writeDone(done);
    if (button.classList.contains("ios-check")) {
      button.classList.toggle("on", Boolean(done[id]));
      button.setAttribute("aria-pressed", done[id] ? "true" : "false");
      const head = button.closest(".ios-summary") && button.closest(".ios-summary").querySelector(".ios-head span");
      if (head) {
        const total = button.closest(".ios-list").querySelectorAll(".ios-check").length;
        const count = button.closest(".ios-list").querySelectorAll(".ios-check.on").length;
        head.textContent = `${count} of ${total}`;
      }
      return;
    }
    const card = button.closest(".snapshot-move");
    if (card) card.classList.toggle("done", Boolean(done[id]));
    morphButton(button, "Saving...", done[id] ? "Done this week" : "Mark done");
  });

  document.addEventListener("click", event => {
    if (event.target.closest("[data-sheet-close]")) closeSheet();
    const move = event.target.closest(".snapshot-move");
    if (move && !event.target.closest("button") && document.getElementById(rootId)?.contains(move)) {
      openSheet(move.querySelector("strong")?.textContent || "This week", move.querySelector("p")?.textContent || "");
    }
    const readout = event.target.closest(".inspect-readout");
    if (readout) openSheet(readout.querySelector(".inspect-when")?.textContent || "This month", readout.innerText);
  });

  window.addEventListener("surplus-snapshot-saved", load);
  window.addEventListener("resize", syncCheckinSheet);
  window.SurplusPlanHome = { reload: load, syncCheckin: syncCheckinSheet, clearDrafts, slideNav };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
  else load();
})();
