"use strict";

(() => {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  let running = [], pending = 0;
  const easing = "cubic-bezier(.22,1,.36,1)";
  function stop() { running.forEach(animation => animation.cancel()); running = []; }
  function enter(section) {
    stop();
    if (!section) return;
    if (!preference.matches) {
      running.push(section.animate([{opacity:.86,transform:"translateY(8px)"},{opacity:1,transform:"none"}],{duration:420,easing}));
      section.querySelectorAll(".ios-tile,.v3-tool,.ios-continue,.discord-hero,.v31-account,.calm-hero").forEach((node,index) => {
        if (index > 7) return;
        running.push(node.animate([{opacity:.55,transform:"translateY(10px)"},{opacity:1,transform:"none"}],{duration:420,delay:index*40,easing,fill:"backwards"}));
      });
      section.querySelectorAll(".ios-track b").forEach(node => {
        delete node.dataset.motionReady;
        window.SurplusMotion?.animate(node,[{transform:"scaleX(0)"},{transform:"none"}],{duration:520});
      });
    }
    window.SurplusMotion?.replay(section);
    section.querySelectorAll(".ios-big,.inspect-value,.v31-overview-metrics dd,.v31-money-metrics strong").forEach(node => {
      const value = (node.dataset.motionValue || node.querySelector?.(".motion-sr")?.textContent || node.textContent || "").trim();
      if (/^-?\$[\d,.]+$/.test(value)) window.SurplusMotion?.number(node, value, "$0", { replay: true });
    });
  }
  function personalize() {
    if (typeof CURRENT_MEMBER === "undefined" || !CURRENT_MEMBER) return;
    const name = String(CURRENT_MEMBER.name || "").trim().split(/\s+/)[0] || "builder";
    const h = new Date().getHours(), greeting = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
    const heading = document.querySelector("#section-home .greet");
    if (heading) heading.textContent = greeting + ", " + name + ".";
  }
  const context = document.querySelector(".v3-context");
  if (context) {
    context.replaceChildren();
    const month = document.createElement("span");
    month.textContent = new Date().toLocaleDateString("en-US",{month:"long",year:"numeric"});
    const source = document.createElement("small");
    source.id = "v31ForecastPeriod";
    source.textContent = "Your monthly overview";
    context.append(month,source);
  }
  const debt = document.querySelector('.sidebar [data-section="debt"]');
  const progress = document.querySelector('.sidebar [data-section="progress"]');
  if (debt && progress) debt.after(progress);
  document.addEventListener("surplus-section-changed",event => {
    // Keep the existing navigation title node for its lifecycle update, but do not duplicate the page title.
    personalize();
    document.querySelectorAll("#section-"+event.detail.id+" [data-inspect]").forEach(host=>host.dispatchEvent(new Event("surplus-chart-resize")));
    enter(document.getElementById("section-"+event.detail.id));
  });
  preference.addEventListener("change",stop);
  const observer = new MutationObserver(() => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {personalize();enter(document.querySelector(".section.active"))});
  });
  for (const id of ["myPlanHome","moneyPlan","debtPlan","progressTracker"]) {
    const node = document.getElementById(id);
    if (node) observer.observe(node,{childList:true});
  }
  function selectCategory(node) {
    const box=node.closest("[data-allocation]");
    if (!box || box.dataset.selected===node.dataset.category) return;
    box.dataset.selected=node.dataset.category;
    box.querySelectorAll("[data-category]").forEach(button=>button.setAttribute("aria-pressed",String(button.dataset.category===node.dataset.category)));
    box.querySelector("[data-allocation-label]").textContent=node.dataset.label;
    box.querySelectorAll("[data-part]").forEach(part=>{
      const active=part.dataset.part===node.dataset.category;
      part.style.opacity=active?"1":".22";
      part.classList.toggle("is-selected",active);
    });
    const name=box.querySelector("[data-allocation-name]"), amount=box.querySelector("[data-allocation-amount]");
    if(name)name.textContent=node.dataset.name;
    if(amount){amount.textContent=node.dataset.amount;window.SurplusMotion?.animate(amount,[{opacity:.4,transform:"translateY(3px)"},{opacity:1,transform:"none"}],{duration:220})}
  }
  document.addEventListener("keydown",event=>{
    const node=event.target.closest("circle[data-category]");
    if(node && (event.key==="Enter" || event.key===" ")){event.preventDefault();selectCategory(node)}
    const category=event.target.closest("[data-category]");
    if(category && ["ArrowLeft","ArrowRight","Home","End"].includes(event.key)){
      event.preventDefault();
      const group=[...category.closest("[data-allocation]").querySelectorAll(category.tagName.toLowerCase()+"[data-category]")];
      const at=group.indexOf(category), next=event.key==="Home"?0:event.key==="End"?group.length-1:(at+(event.key==="ArrowRight"?1:-1)+group.length)%group.length;
      group[next]?.focus();selectCategory(group[next]);
    }
  });
  document.addEventListener("click",event=>{
    const node=event.target.closest("[data-section-go]");
    if(node) window.navigateTo(node.dataset.sectionGo);
  });
  for (const name of ["pointerover","click","focusin"]) document.addEventListener(name,event=>{
    const node=event.target.closest("[data-category]");
    if(node)selectCategory(node);
  });
  const paths = {
    "money-planner":'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18m-5 5h2"/>',
    "debt-payoff":'<path d="M3 6h18M3 12h12M3 18h6m8-5 4 4-4 4m4-4h-8"/>',
    "sinking-funds":'<path d="M5 9h14v11H5zM3 9l9-6 9 6M8 13v3m4-3v3m4-3v3"/>',
    "offer-tracker":'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
    "service-operations":'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 3h6v4H9zm-1 9 2 2 4-4m-6 8h8"/>',
    "ai-workbench":'<rect x="3" y="4" width="18" height="15" rx="2"/><path d="m6 9 3 3-3 3m6 0h5M8 22h8"/>',
    "job-price":'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M9 6h6M9 11h1m4 0h1m-6 4h1m4 0h1m-6 4h1m4 0h1"/>',
    "foundation-plan":'<path d="M4 3h16v18H4zm4 5h8m-8 4h6m-6 4 2 2 4-4"/>',
    "property-readiness":'<path d="m3 10 9-7 9 7M5 9v12h14V9m-10 12v-8h6v8"/>'
  };
  const tools = document.getElementById("sheetsGrid");
  document.addEventListener("DOMContentLoaded",()=>{
    if (!document.body.classList.contains("preview-mode")) return;
    for (const id of ["myPlanHome","progressTracker"]) {
      const box=document.getElementById(id);
      if (box) box.textContent="Sign in with an active membership to see your private financial plan.";
    }
  });
  function decorateTools() {
    tools?.querySelectorAll(".v3-tool").forEach(button=>{
      const key = button.getAttribute("onclick")?.match(/'([^']+)'/)?.[1], symbol=button.querySelector(".v3-tool-symbol");
      if (symbol && paths[key]) symbol.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'+paths[key]+'</svg>';
    });
  }
  if (tools) {new MutationObserver(decorateTools).observe(tools,{childList:true});decorateTools()}
  const lesson=document.getElementById("lessonContent");
  let lessonAnimation;
  if(lesson)new MutationObserver(()=>{
    lessonAnimation?.cancel();
    lessonAnimation=window.SurplusMotion?.animate(lesson,[{opacity:.7,transform:"translateY(6px)"},{opacity:1,transform:"none"}],{duration:250});
  }).observe(lesson,{childList:true});

  const pressable = "button, .btn, .nav-item, .mobile-nav-item, .ios-row, .v3-category, .inspect-switch button, .inspect-ranges button, summary";
  function pressTarget(event) { return event.target.closest?.(pressable); }
  document.addEventListener("pointerdown", event => { const node = pressTarget(event); if (node) node.classList.add("is-pressed"); });
  function releasePress() { document.querySelectorAll(".is-pressed").forEach(node => node.classList.remove("is-pressed")); }
  document.addEventListener("pointerup", releasePress);
  document.addEventListener("pointercancel", releasePress);

  const haptic = createHaptics();
  document.addEventListener("surplus-section-changed", () => haptic());
  document.addEventListener("click", event => {
    const node = event.target.closest?.("[data-key], [data-checkin-next], [data-checkin-open], [data-open-progress], [data-inspect-metric], [data-inspect-range], .ios-check, [data-mark-move], input[name='shareWin']");
    const complete = event.target.closest?.("#lessonControls button");
    if (node || (complete && /complete/i.test(complete.textContent || ""))) haptic();
  });

  function createHaptics() {
    let checkbox = null;
    let label = null;
    function switchReady() {
      return Boolean(Object.getOwnPropertyDescriptor(window.HTMLInputElement?.prototype || {}, "switch"));
    }
    const touch = navigator.maxTouchPoints > 0;
    const canVibrate = typeof navigator.vibrate === "function";
    const canSwitch = !canVibrate && touch && switchReady();
    return function tick() {
      try {
        if (canVibrate) { navigator.vibrate(10); return; }
        if (!canSwitch) return;
        if (!checkbox) {
          checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.switch = true;
          checkbox.setAttribute("switch", "");
          checkbox.tabIndex = -1;
          checkbox.setAttribute("aria-hidden", "true");
          label = document.createElement("label");
          label.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none";
          label.append(checkbox);
          document.body.append(label);
        }
        checkbox.checked = !checkbox.checked;
        label.click();
      } catch (error) { /* haptics are optional */ }
    };
  }

  const scroller = document.querySelector(".main");
  const topbar = document.querySelector(".topbar");
  const tabbar = document.querySelector(".mobile-nav");
  function measureShell() {
    const root = document.documentElement;
    if (topbar && topbar.offsetHeight) {
      const style = getComputedStyle(topbar);
      const margin = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
      root.style.setProperty("--topbar-h", `${Math.round(topbar.offsetHeight + margin + 8)}px`);
    }
    if (tabbar && tabbar.offsetHeight) {
      const style = getComputedStyle(tabbar);
      const margin = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
      const floatGap = 10;
      root.style.setProperty("--tabbar-h", `${Math.round(tabbar.offsetHeight + margin + floatGap)}px`);
    }
    root.dataset.barsMeasured = "1";
  }
  if (topbar || tabbar) {
    measureShell();
    if (typeof ResizeObserver === "function") {
      const observer = new ResizeObserver(measureShell);
      if (topbar) observer.observe(topbar);
      if (tabbar) observer.observe(tabbar);
    }
  }
  if (scroller) {
    const markScroll = () => document.documentElement.classList.toggle("is-scrolled", scroller.scrollTop > 0);
    scroller.addEventListener("scroll", markScroll, { passive: true });
    document.documentElement.dataset.scrollBound = "1";
    markScroll();
  }
})();
