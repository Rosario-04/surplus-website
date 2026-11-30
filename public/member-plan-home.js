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
    const view = window.SurplusPlanView;
    if (!root || !view) return;
    root.innerHTML = view.homeHtml(payload, { done: readDone(), checkins: payload && payload.checkins });
  }

  async function load() {
    const root = document.getElementById(rootId);
    const view = window.SurplusPlanView;
    if (!root || !view) return;
    root.innerHTML = `<p class="snapshot-note">Loading your plan…</p>`;
    try {
      const response = await fetch("/api/member/snapshot", { headers: { Accept: "application/json" } });
      const payload = await response.json().catch(() => ({}));
      if (response.status === 401) {
        root.innerHTML = `<p class="snapshot-note">Sign in to see your plan.</p>`;
        return;
      }
      if (!response.ok) throw new Error(payload.error || "Your plan could not be loaded.");
      const banner = document.getElementById("snapshotBanner");
      if (banner && payload.snapshot) banner.hidden = true;
      render(payload);
    } catch (error) {
      root.innerHTML = `<p class="snapshot-error">${String(error.message || "Your plan could not be loaded.").replace(/[&<>]/g, "")}</p>`;
    }
  }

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
