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
    const numberSelector = ".ios-big,.v31-overview-metrics dd,.v31-money-metrics strong";
    const priorNumbers = new Map([root,progress,document.getElementById("moneyPlan"),document.getElementById("debtPlan")].filter(Boolean).map(area => [area, [...area.querySelectorAll(numberSelector)].map(node => node.dataset.motionValue || node.textContent)]));
    const celebrate = celebrateMonth;
    celebrateMonth = "";
    const options = { done: readDone(), checkins: payload && payload.checkins, now: new Date(), celebrate };
    if (root) root.innerHTML = view.homeHtml(payload, options);
    const money = document.getElementById("moneyPlan");
    const debt = document.getElementById("debtPlan");
    if (money && view.moneyHtml) money.innerHTML = view.moneyHtml(payload);
    const forecastPeriod = document.getElementById("v31ForecastPeriod");
    if (forecastPeriod && payload?.snapshot?.createdAt) forecastPeriod.textContent = "Snapshot · "+view.snapshotPoint(payload.snapshot).at.slice(0,10);
    if (debt && view.debtHtml) debt.innerHTML = view.debtHtml(payload, options);
    if (progress) progress.innerHTML = view.progressHtml(payload, options);
    for (const area of [root,money,debt,progress]) {
      enhance(area);
      area?.querySelectorAll(numberSelector).forEach((node,index) => {
        const value = node.textContent;
        if (/^-?\$[\d,.]+$/.test(value)) window.SurplusMotion?.number(node,value,priorNumbers.get(area)?.[index]);
      });
    }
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
      const readout = host.querySelector(".inspect-readout");
      const rule = host.querySelector(".inspect-rule");
      let tip = plot && plot.querySelector(".inspect-tip");

      function visiblePoints() {
        return view.filterHistory(model.points || [], state.range);
      }

      function metric() {
        return (view.historyMetrics(model.points || []).find(item => item.id === state.metric)) || view.defaultHistoryMetric(model.points || []);
      }

      function updateAxes() {
        const axes = plot?.querySelector(".inspect-axes");
        if (axes) axes.innerHTML = view.historyAxes(visiblePoints(), metric(), plot.clientWidth || Math.max(180, Math.min(640, innerWidth - 92)));
      }
      host.addEventListener("surplus-chart-resize", updateAxes);

      function knownPoints() {
        const current = metric();
        return visiblePoints().map((point, index) => ({ point, index, value: view.metricValue(point, current) })).filter(item => item.value != null);
      }

      let selectedKey = "";
      function paint(selectedIndex) {
        const current = metric();
        const rows = visiblePoints();
        if (!current || !plot) return;
        host.style.setProperty("--history-color",({debt:"var(--c-debt)",savings:"var(--c-set)",net:"var(--c-net)",surplus:"var(--c-left)",income:"var(--gold-ink)",expenses:"var(--c-bills)",side:"var(--c-side)"})[current.id] || "var(--gold-ink)");
        const svg = plot.querySelector("svg");
        const next = view.historySvg(rows, current, selectedIndex);
        if (window.SurplusMotion) window.SurplusMotion.replacePlot(plot, next);
        else if (svg) svg.outerHTML = next;
        else plot.insertAdjacentHTML("afterbegin", next);
        let axes = plot.querySelector(".inspect-axes");
        if (!axes) {
          axes = document.createElement("div");
          axes.className = "inspect-axes";
          axes.setAttribute("aria-hidden", "true");
          plot.appendChild(axes);
        }
        updateAxes();
        if (!tip) {
          tip = document.createElement("div");
          tip.className = "inspect-tip";
          plot.appendChild(tip);
        }
        plot.setAttribute("aria-label", current.label + " by recorded month. Use left and right arrows to inspect.");
        host.querySelectorAll("[data-inspect-metric]").forEach(button => {
          button.setAttribute("aria-pressed", String(button.dataset.inspectMetric === current.id));
        });
        selectedKey = "";
        hideScrubber();
        window.SurplusMotion?.charts(host);
        slideNav();
      }

      function hideScrubber() {
        if (rule) rule.hidden = true;
        if (tip) tip.hidden = true;
        selectedKey = "";
        plot.querySelectorAll("svg:not(.chart-outgoing) [data-history-index]").forEach(dot => {
          dot.setAttribute("r", "3.2");
          dot.setAttribute("fill", "var(--history-color,var(--gold-ink))");
          dot.setAttribute("stroke", "none");
        });
      }

      function selectRecord(index) {
        const rows = visiblePoints(), current = metric(), known = knownPoints();
        const chosen = index == null ? known[known.length - 1]?.index : index;
        const point = rows[chosen];
        if (!point || !current) {
          if (readout) readout.textContent = "No recorded values in this period.";
          rule.hidden = true; tip.hidden = true;
          return;
        }
        if (selectedKey === state.metric + ":" + state.range + ":" + chosen && !rule.hidden) return;
        selectedKey = state.metric + ":" + state.range + ":" + chosen;
        const value = view.metricValue(point, current);
        const selected = { point, index: chosen, value };
        const prior = known.filter(item => item.index < chosen).pop();
        const previous = prior && view.monthDistance(prior.point.sort, point.sort) === 1 ? prior : null;
        const before = readout?.querySelector(".inspect-value")?.dataset.motionValue || readout?.querySelector(".inspect-value")?.textContent;
        if (readout) {
          readout.innerHTML = value == null
            ? '<div class="inspect-head"><div><p class="inspect-when">' + escapeText(point.label) + '</p><p class="inspect-value">No check‑in</p></div></div>'
            : view.historyHead(selected, previous, current);
          if (value != null) window.SurplusMotion?.number(readout.querySelector(".inspect-value"), view.formatMoney(value), before);
        }
        plot.querySelectorAll("svg:not(.chart-outgoing) [data-history-index]").forEach(dot => {
          const active = Number(dot.dataset.historyIndex) === chosen && value != null;
          dot.setAttribute("r", active ? "5" : "3.2");
          dot.setAttribute("fill", active ? "var(--ios-text)" : "var(--history-color,var(--gold-ink))");
          dot.setAttribute("stroke", active ? "var(--ios-surface)" : "none");
          dot.setAttribute("stroke-width", "2");
        });
        const forecast = current.id === "surplus" || current.id === "expenses";
        const plain = plot.querySelector(".inspect-plain");
        if (forecast && known.length < 2) {
          if (plain) {
            plain.hidden = false;
            plain.textContent = "This button is a snapshot forecast, not a record of past months. Debt and Savings show the amounts you checked in.";
          }
          plot.querySelector("svg")?.setAttribute("hidden", "");
          rule.hidden = true;
          tip.hidden = true;
        } else {
          if (plain) plain.hidden = true;
          plot.querySelector("svg")?.removeAttribute("hidden");
          if (known.length < 2) { rule.hidden = true; tip.hidden = true; }
          else placeMarker(rows.length, chosen, point.label, value == null ? "No check‑in" : view.formatMoney(value), value != null && previous ? view.historyChange(value, previous.value, current) : null);
        }
      }

      function placeMarker(count, index, month, value, change) {
        const left = view.historyXFraction(index, count, visiblePoints()) * 100;
        rule.hidden = false;
        rule.style.left = `${left}%`;
        tip.hidden = false;
        tip.innerHTML = `<strong>${escapeText(month)}</strong><span>${escapeText(value)}</span><em class="${change ? change.tone : "flat"}">${escapeText(change ? change.pill || change.text : value === "No check‑in" ? "Not recorded" : "No prior calendar month")}</em>`;
        const point = plot.querySelector("svg circle[r='5']") || plot.querySelector("svg circle");
        const plotBox = plot.getBoundingClientRect();
        const pointBox = point ? point.getBoundingClientRect() : null;
        const pointY = pointBox ? pointBox.top - plotBox.top : plotBox.height / 2;
        const pointX = pointBox ? pointBox.left - plotBox.left : plotBox.width * left / 100;
        const margin = 8;
        const tipWidth = Math.min(148, Math.max(96, plotBox.width - margin * 2));
        const tipHeight = 78;
        let topPx = pointY - tipHeight - 12;
        let leftPx = pointX + 16;
        if (leftPx + tipWidth > plotBox.width - margin) leftPx = pointX - tipWidth - 12;
        leftPx = Math.max(margin, Math.min(leftPx, plotBox.width - tipWidth - margin));
        if (topPx < margin) topPx = pointY + 16;
        topPx = Math.max(margin, Math.min(topPx, Math.max(margin, plotBox.height - tipHeight - margin)));
        tip.style.top = `${Math.round(topPx)}px`;
        tip.style.bottom = "auto";
        tip.style.left = `${Math.round(leftPx)}px`;
        tip.style.right = "auto";
        tip.style.width = `${Math.round(tipWidth)}px`;
        tip.style.maxWidth = `calc(100% - ${margin * 2}px)`;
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
          const distance = Math.abs(view.historyXFraction(pointIndex, rows.length, rows) - fraction);
          if (distance < best) {
            best = distance;
            index = pointIndex;
          }
        });
        selectRecord(index);
      }

      host.addEventListener("click", event => {
        const metricButton = event.target.closest("[data-inspect-metric]");
        const rangeButton = event.target.closest("[data-inspect-range]");
        if (metricButton) {
          if (state.metric === metricButton.dataset.inspectMetric) return;
          state.metric = metricButton.dataset.inspectMetric;
          host.querySelectorAll("[data-inspect-metric]").forEach(button => button.setAttribute("aria-pressed", button === metricButton ? "true" : "false"));
          paint();
        }
        if (rangeButton) {
          if (state.range === rangeButton.dataset.inspectRange) return;
          state.range = rangeButton.dataset.inspectRange;
          host.querySelectorAll("[data-inspect-range]").forEach(button => button.setAttribute("aria-pressed", button === rangeButton ? "true" : "false"));
          paint();
        }
      });

      let drag = null;
      plot.addEventListener("pointerdown", event => {
        if (event.target.closest("button") || (event.pointerType === "mouse" && event.button !== 0)) return;
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, horizontal: event.pointerType === "mouse" };
        selectAt(event.clientX);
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
        if (event.pointerType !== "mouse") hideScrubber();
      }
      plot.addEventListener("pointerup", endDrag);
      plot.addEventListener("pointercancel", event => {
        endDrag(event);
        hideScrubber();
      });
      plot.addEventListener("pointerleave", hideScrubber);
      plot.addEventListener("keydown", event => {
        if (event.key === "Escape") { rule.hidden = true; tip.hidden = true; return; }
        const known = knownPoints();
        if (!known.length) return;
        const currentLeft = parseFloat(rule && rule.style.left || "100");
        const rows = visiblePoints();
        const currentIndex = rows.reduce((best,p,i)=>Math.abs(view.historyXFraction(i,rows.length,rows)-currentLeft/100)<Math.abs(view.historyXFraction(best,rows.length,rows)-currentLeft/100)?i:best,0);
        const place = known.findIndex(item => item.index >= currentIndex);
        if (["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
          event.preventDefault();
          const step = event.key === "ArrowRight" ? 1 : -1;
          const next = event.key === "Home" ? known[0] : event.key === "End" ? known[known.length - 1] : known[Math.max(0, Math.min(known.length - 1, (place < 0 ? known.length - 1 : place) + step))];
          if (next) {
            selectRecord(next.index);
            let status = host.querySelector(".inspect-status");
            if (!status) { status = document.createElement("span"); status.className = "motion-sr inspect-status"; status.setAttribute("role", "status"); host.append(status); }
            status.textContent = next.point.label + ", " + metric().label + ": " + view.formatMoney(next.value);
          }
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
    // Values stay exact; coordinated page entrances supply motion without counting from zero.
    bindInspect(root);
    bindDonut(root);
    bindMiniCharts(root);
    window.SurplusMotion?.charts(root);
    // Page entrances are coordinated by the navigation lifecycle.
    slideNav();
    const form = root.querySelector("#checkinForm");
    if (form) prepareCheckin(form);
    syncCheckinSheet();
  }

  function bindMiniCharts(root) {
    root.querySelectorAll("[data-mini-records]").forEach(svg => {
      if (svg.dataset.miniReady) return;
      svg.dataset.miniReady = "true";
      const records = JSON.parse(svg.dataset.miniRecords);
      const box = svg.parentElement;
      box.classList.add("mini-chart-host");
      const tip = document.createElement("div");
      tip.className = "mini-chart-tip";
      tip.hidden = true;
      box.append(tip);
      let selected = records.length - 1, drag = null;
      function select(index, keyboard = false) {
        selected = Math.max(0, Math.min(records.length - 1, index));
        const row = records[selected];
        tip.hidden = false;
        tip.textContent = row.label + " · " + window.SurplusPlanView.formatMoney(row.value);
        if (keyboard) tip.setAttribute("role", "status");
        svg.querySelectorAll("[data-mini-index]").forEach(node => {
          node.classList.toggle("is-inspected", Number(node.dataset.miniIndex) === selected);
        });
      }
      function at(x, y) {
        if (svg.classList.contains("snapshot-person-svg")) {
          const nearest = [...svg.querySelectorAll("[data-mini-index]")].map(node => {
            const rect = node.getBoundingClientRect();
            return { index: Number(node.dataset.miniIndex), distance: Math.abs(y - rect.y - rect.height / 2) };
          }).sort((a,b) => a.distance - b.distance)[0];
          if (nearest) select(nearest.index);
          return;
        }
        const bounds = svg.getBoundingClientRect();
        const fraction = Math.max(0, Math.min(1, (x - bounds.left) / bounds.width));
        select(svg.classList.contains("ios-bars") ? Math.min(records.length - 1, Math.floor(fraction * records.length)) : Math.round(fraction * (records.length - 1)));
      }
      svg.addEventListener("pointerdown", event => { if (event.button > 0) return; drag = { x: event.clientX, y: event.clientY, id: event.pointerId }; });
      svg.addEventListener("pointermove", event => {
        if (event.pointerType === "mouse") { at(event.clientX, event.clientY); return; }
        if (!drag || drag.id !== event.pointerId) return;
        const dx = Math.abs(event.clientX - drag.x), dy = Math.abs(event.clientY - drag.y);
        if (dy > dx && dy > 10) { drag = null; return; }
        if (dx > 10) { if (event.cancelable) event.preventDefault(); at(event.clientX, event.clientY); }
      }, { passive: false });
      svg.addEventListener("pointerup", event => { if (drag && Math.abs(event.clientY - drag.y) < 10) at(event.clientX, event.clientY); drag = null; });
      svg.addEventListener("pointercancel", () => { drag = null; });
      svg.addEventListener("pointerleave", () => { tip.hidden = true; });
      svg.addEventListener("keydown", event => {
        if (event.key === "Escape") { tip.hidden = true; return; }
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        select(event.key === "Home" ? 0 : event.key === "End" ? records.length - 1 : selected + (event.key === "ArrowRight" ? 1 : -1), true);
      });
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
    const mobile = document.querySelector(".mobile-nav");
    if (mobile?.getClientRects().length) placePill(mobile, mobile.querySelector(".mobile-nav-item.active"), "mobile-slide");
    document.querySelectorAll(".inspect-switch, .inspect-ranges").forEach(bar => {
      placePill(bar, bar.querySelector("[aria-pressed='true']"), "tab-slide");
    });
  }

  let sheetFocus;
  function openSheet(title, body) {
    sheetFocus = document.activeElement;
    let sheet = document.getElementById("planSheet");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "planSheet";
      sheet.className = "plan-sheet";
      sheet.innerHTML = `<div class="plan-sheet-backdrop" data-sheet-close></div><aside class="plan-sheet-panel" role="dialog" aria-modal="true"><button class="plan-sheet-close" type="button" data-sheet-close>Close</button><h2></h2><p></p></aside>`;
      document.body.appendChild(sheet);
      sheet.addEventListener("keydown", event => {
        if (event.key === "Escape") { event.preventDefault(); closeSheet(); }
        if (event.key === "Tab") { event.preventDefault(); sheet.querySelector("button").focus(); }
      });
    }
    sheet.querySelector("h2").textContent = title;
    sheet.querySelector("p").textContent = body;
    sheet.hidden = false;
    sheet.querySelector("button").focus({ preventScroll: true });
  }

  function closeSheet() {
    const sheet = document.getElementById("planSheet");
    if (sheet) sheet.hidden = true;
    if (sheetFocus?.isConnected) sheetFocus.focus({ preventScroll: true });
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
    const email = typeof CURRENT_MEMBER !== "undefined" ? CURRENT_MEMBER?.email : null;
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
    try { sessionStorage.setItem(key, JSON.stringify(draft)); } catch { return; }
    const note = document.getElementById("checkinAutosave");
    if (note) {
      note.textContent = "Draft saved in this tab";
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
    const fresh = steps[next].querySelector("input.snapshot-input");
    if (fresh) fresh.dataset.keypadFresh = "1";
    if (focusField) {
      const field = steps[next].querySelector("input, textarea");
      if (field) field.focus();
    }
    syncCheckinSheet();
  }

  function keypadDigits(value) {
    return String(value || "").replace(/[^0-9.]/g, "");
  }

  function applyKeypadKey(input, digit) {
    const fresh = input.dataset.keypadFresh === "1";
    if (digit === "back") {
      const current = fresh ? keypadDigits(input.value) : input.value;
      input.value = current.slice(0, -1);
      delete input.dataset.keypadFresh;
      return;
    }
    if (fresh) {
      input.value = digit === "." ? "0." : digit;
      delete input.dataset.keypadFresh;
      return;
    }
    if (!(digit === "." && input.value.includes("."))) input.value = `${input.value}${digit}`;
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
        error.scrollIntoView({ block: "nearest" });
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
    const panel = form?.closest(".plan-checkin");
    // V3's check‑in is inline. Only an actual fixed sheet may lock page scrolling.
    const open = progressOpen && form && !form.hidden && panel && getComputedStyle(panel).position === "fixed" && window.matchMedia("(max-width: 720px)").matches;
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
    if (!root.querySelector(".ios-summary")) root.innerHTML = skeleton("Loading your plan…");
    if (progress && !progress.querySelector(".plan-progress")) progress.innerHTML = skeleton("Loading your check‑ins…");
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
      window.__surplusSnapshot = snapshot.snapshot || null;
      if (typeof window.renderMoneyPlanner === "function") window.renderMoneyPlanner();
      if (typeof window.renderPracticalTools === "function") window.renderPracticalTools();
      if (typeof window.renderHomeNextAction === "function") window.renderHomeNextAction();
      if (!checkinResponse.ok || !Array.isArray(checkin.checkins)) {
        render({
          ...snapshot,
          checkins: null,
          checkinsError: checkin.error || "Your check‑ins could not be loaded. Nothing was changed."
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
    if (form.dataset.saving) return;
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
    form.dataset.saving = "true";
    const button = form.querySelector("[type=submit]");
    if (button) {
      button.disabled = true;
      button.textContent = "Saving…";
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
      delete form.dataset.saving;
      if (button) {button.disabled = false;button.textContent = "Save this month";}
      if (error) {
        error.hidden = false;
        error.textContent = saveError.message || "This month could not be saved.";
      }
    }
  });

  document.addEventListener("click", event => {
    const destination = event.target.closest("[data-go]");
    if (destination) window.openMemberTool(destination.dataset.go);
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
        applyKeypadKey(input, key.dataset.key);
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
        open.textContent = document.querySelector(".checkin-complete") ? "Update this month" : "Continue check‑in";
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
    if (readout) {
      const text = [...readout.querySelectorAll(".inspect-when,.inspect-value,.inspect-prior,.inspect-pill")].map(node => node.dataset.motionValue || node.textContent).join("\n");
      openSheet(readout.querySelector(".inspect-when")?.textContent || "This month", text);
    }
  });

  window.addEventListener("surplus-snapshot-saved", load);
  window.addEventListener("resize", () => {
    syncCheckinSheet(); slideNav();
    document.querySelectorAll("[data-inspect]").forEach(host => host.dispatchEvent(new Event("surplus-chart-resize")));
  });
  function fillCheckin(values) {
    const form = document.getElementById("checkinForm");
    const view = window.SurplusPlanView;
    if (!form || !view || !values) return false;
    const opener = document.querySelector("[data-checkin-open]");
    form.hidden = false;
    if (opener) opener.hidden = true;
    const setMoney = name => {
      const input = form.elements[name];
      if (!input || values[name] == null) return;
      input.value = view.formatMoney(values[name]);
      input.dataset.keypadFresh = "1";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    ["debtTotal", "savingsTotal", "sideIncome", "takeHome"].forEach(setMoney);
    if (values.win != null && form.elements.win) {
      form.elements.win.value = String(values.win).slice(0, 280);
      form.elements.win.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (typeof values.shareWin === "boolean" && form.elements.shareWin) {
      form.elements.shareWin.checked = values.shareWin;
      form.elements.shareWin.dispatchEvent(new Event("change", { bubbles: true }));
    }
    showCheckinStep(form, 0, false);
    return true;
  }

  window.SurplusPlanHome = { reload: load, syncCheckin: syncCheckinSheet, clearDrafts, slideNav, fillCheckin };
  // Authenticated member initialization performs the first load.
})();
