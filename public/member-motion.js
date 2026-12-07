"use strict";

(() => {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const easing = "cubic-bezier(.22,1,.36,1)";
  const animations = new Set();
  const seen = new WeakSet();
  const waiting = new Set();
  const numbers = new WeakMap();

  function animate(node, frames, options = {}) {
    if (preference.matches || !node.isConnected || !node.getClientRects().length || !node.animate) return null;
    const animation = node.animate(frames, { duration: 320, easing, ...options });
    animations.add(animation);
    const release = () => animations.delete(animation);
    animation.finished.then(release, release);
    return animation;
  }

  // The real formatted value is available immediately; only decorative glyphs roll.
  function number(node, formatted, previous, options = {}) {
    if (!node) return;
    const value = String(formatted);
    const replay = Boolean(options && options.replay);
    const state = numbers.get(node);
    const before = replay ? "$0" : (state?.value ?? previous ?? node.textContent);
    if (!replay && state?.value === value) return;
    state?.animations.forEach(item => item.cancel());
    const active = [];
    node.replaceChildren();
    node.classList.add("motion-number");
    const accessible = document.createElement("span");
    accessible.className = "motion-sr";
    accessible.textContent = value;
    const visual = document.createElement("span");
    visual.className = "motion-number-visual";
    visual.setAttribute("aria-hidden", "true");
    node.append(accessible, visual);
    const old = Array.from(String(before)).reverse();
    Array.from(value).forEach((character, index) => {
      const prior = old[value.length - index - 1];
      const cell = document.createElement("span");
      cell.className = /\d/.test(character) ? "motion-digit" : "motion-punctuation";
      const current = document.createElement("span");
      current.textContent = character;
      cell.append(current);
      visual.append(cell);
      if (/\d/.test(character) && /\d/.test(prior || "") && character !== prior && !preference.matches) {
        const outgoing = document.createElement("span");
        outgoing.className = "motion-digit-old";
        outgoing.textContent = prior;
        cell.append(outgoing);
        const incomingAnimation = animate(current, [{ transform: "translateY(90%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 280 });
        const outgoingAnimation = animate(outgoing, [{ transform: "none", opacity: 1 }, { transform: "translateY(-90%)", opacity: 0 }], { duration: 220 });
        if (incomingAnimation) active.push(incomingAnimation);
        if (outgoingAnimation) active.push(outgoingAnimation);
        if (outgoingAnimation) outgoingAnimation.finished.then(() => outgoing.remove(), () => outgoing.remove());
        else outgoing.remove();
      }
    });
    numbers.set(node, { value, animations: active });
    node.dataset.motionValue = value;
  }

  function reveal(svg) {
    if (seen.has(svg)) return;
    seen.add(svg);
    if (preference.matches) return;
    if (svg.matches(".milestone.good")) {
      const mark = svg.querySelector(".milestone-mark");
      if (mark) animate(mark, [{ transform: "scale(.75)", opacity: .5 }, { transform: "none", opacity: 1 }], { duration: 420 });
      return;
    }
    svg.querySelectorAll(".chart-line-solid,.ios-spark path[stroke],.chart-line").forEach(path => {
      if (svg.classList.contains("is-projection")) {
        animate(path, [{ clipPath: "inset(0 100% 0 0)" }, { clipPath: "inset(0)" }], { duration: 520 });
        return;
      }
      const length = path.getAttribute("pathLength") || path.getTotalLength();
      animate(path, [{ strokeDasharray: `${length} ${length}`, strokeDashoffset: length }, { strokeDasharray: `${length} ${length}`, strokeDashoffset: 0 }], { duration: 520 });
    });
    svg.querySelectorAll(".history-area,.ios-spark path:not([stroke])").forEach(path => {
      animate(path, [{ opacity: 0, clipPath: "inset(0 100% 0 0)" }, { opacity: getComputedStyle(path).opacity, clipPath: "inset(0)" }], { duration: 560 });
    });
    svg.querySelectorAll("rect.chart-bar-h,rect[data-mini-index],rect.chart-bar").forEach((bar, index) => {
      bar.style.transformBox = "fill-box";
      bar.style.transformOrigin = bar.classList.contains("chart-bar-h") ? "left center" : "center bottom";
      animate(bar, [{ transform: bar.classList.contains("chart-bar-h") ? "scaleX(0)" : "scaleY(0)" }, { transform: "none" }], { duration: 480, delay: Math.min(index * 30, 120) });
    });
    svg.querySelectorAll("circle[stroke-dasharray]").forEach((part, index) => {
      const circumference = part.hasAttribute("pathLength") ? 100 : 2 * Math.PI * Number(part.getAttribute("r"));
      animate(part, [{ strokeDasharray: `0 ${circumference}` }, { strokeDasharray: part.getAttribute("stroke-dasharray") }], { duration: 520, delay: index * 30 });
    });
    svg.querySelectorAll("[data-history-index]").forEach(dot => animate(dot, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 120 }));
  }

  function replay(root) {
    root?.querySelectorAll(".inspect-plot > svg,.v3-donut,.ios-ring,.ios-spark,.ios-bars,.snapshot-chart svg,.milestone.good").forEach(svg => {
      seen.delete(svg);
      waiting.delete(svg);
      observer?.unobserve(svg);
    });
    charts(root);
  }

  const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      waiting.delete(entry.target);
      reveal(entry.target);
    });
  }, { threshold: .15 }) : null;

  function charts(root) {
    waiting.forEach(node => { if (!node.isConnected) { observer?.unobserve(node); waiting.delete(node); } });
    root?.querySelectorAll(".inspect-plot > svg:not(.chart-outgoing),.v3-donut,.ios-ring,.ios-spark,.ios-bars,.snapshot-chart svg,.milestone.good").forEach(svg => {
      if (seen.has(svg)) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight) {
        observer?.unobserve(svg);
        waiting.delete(svg);
        reveal(svg);
        return;
      }
      if (waiting.has(svg)) return;
      if (observer) { waiting.add(svg); observer.observe(svg); }
      else reveal(svg);
    });
  }

  let frameId = 0;
  function replacePlot(plot, html) {
    plot.querySelectorAll(".chart-outgoing").forEach(node => node.remove());
    const svg = plot.querySelector("svg");
    const outgoing = svg && !preference.matches && svg.getClientRects().length ? svg.cloneNode(true) : null;
    if (outgoing) {
      outgoing.style.setProperty("--history-color", getComputedStyle(svg.querySelector("path[stroke]") || svg).stroke);
      outgoing.classList.add("chart-outgoing");
      outgoing.setAttribute("aria-hidden", "true");
      // A fading frame owns its gradients so rapid range changes cannot reuse IDs.
      outgoing.querySelectorAll("[id]").forEach(node => {
        const old = node.id, next = old + "-out-" + (++frameId);
        node.id = next;
        outgoing.querySelectorAll("[fill]").forEach(path => { if (path.getAttribute("fill") === "url(#" + old + ")") path.setAttribute("fill", "url(#" + next + ")"); });
      });
    }
    if (svg) svg.outerHTML = html;
    else plot.insertAdjacentHTML("afterbegin", html);
    if (outgoing) {
      plot.append(outgoing);
      const fade = animate(outgoing, [{ opacity: .65 }, { opacity: 0 }], { duration: 200 });
      if (fade) fade.finished.then(() => outgoing.remove(), () => outgoing.remove());
      else outgoing.remove();
    }
  }

  preference.addEventListener("change", () => {
    if (preference.matches) animations.forEach(animation => animation.cancel());
  });
  window.SurplusMotion = { animate, number, charts, replacePlot, replay, get reduced() { return preference.matches; } };
})();
