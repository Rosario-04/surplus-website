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

  function render(payload) {
    const root = document.getElementById(rootId);
    const progress = document.getElementById("progressTracker");
    const view = window.SurplusPlanView;
    if (!view) return;
    const options = { done: readDone(), checkins: payload && payload.checkins, now: new Date() };
    if (root) root.innerHTML = view.homeHtml(payload, options);
    if (progress) progress.innerHTML = view.progressHtml(payload, options);
  }

  async function load() {
    const root = document.getElementById(rootId);
    const view = window.SurplusPlanView;
    if (!root || !view) return;
    root.innerHTML = `<p class="snapshot-note">Loading your plan…</p>`;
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
        if (error) {
          error.hidden = false;
          error.textContent = parsed.error;
        }
        return;
      }
      amounts.push(parsed.value);
    }
    if (amounts.every(value => value == null)) {
      if (error) {
        error.hidden = false;
        error.textContent = "Enter at least one amount for this month.";
      }
      return;
    }
    const button = form.querySelector("[type=submit]");
    if (button) button.disabled = true;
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
    if (event.target.closest("[data-retry-checkins]")) load();
    if (event.target.closest("[data-open-progress]") && typeof window.navigateTo === "function") {
      window.navigateTo("progress");
    }
  });

  document.addEventListener("click", event => {
    const button = event.target.closest("[data-mark-move]");
    if (!button || !document.getElementById(rootId)?.contains(button)) return;
    const done = readDone();
    const id = button.dataset.markMove;
    done[id] = !done[id];
    writeDone(done);
    const card = button.closest(".snapshot-move");
    if (card) card.classList.toggle("done", Boolean(done[id]));
    button.textContent = done[id] ? "Done this week" : "Mark done";
  });

  window.addEventListener("surplus-snapshot-saved", load);
  window.SurplusPlanHome = { reload: load };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", load);
  else load();
})();
