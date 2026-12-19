(() => {
  const MODES = {
    redpacket: {
      eyebrow: "红包结算版 · 12 月至今 · 不足 10 分钟流局",
      connection: "红包数据已加载",
      scripts: [
        "core.js",
        "data/lcu-data.js",
        "data/hexdata-hero-rankings.js",
        "data/augment-data.js",
        "app.js",
      ],
    },
    history: {
      eyebrow: "历史纯实力版 · 2026-10-01 至 2026-12-19 · 个人战红包",
      connection: "历史数据已加载",
      scripts: [
        "core.js",
        "data/history-data.js",
        "data/hexdata-hero-rankings.js",
        "data/augment-data.js",
        "history-app.js",
      ],
    },
  };

  const gate = document.getElementById("mode-gate");
  const eyebrow = document.getElementById("mode-eyebrow");
  const connectionLabel = document.querySelector(".connection-card strong");
  const switchButton = document.getElementById("mode-switch-button");
  let entering = false;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error(`无法加载 ${src}`));
      document.body.appendChild(script);
    });
  }

  function applyModeChrome(modeName) {
    const mode = MODES[modeName];
    document.body.dataset.mode = modeName;
    if (eyebrow) eyebrow.textContent = mode.eyebrow;
    if (connectionLabel) connectionLabel.textContent = mode.connection;

    if (modeName === "history") {
      document
        .querySelectorAll("#add-match-button")
        .forEach((element) => {
          element.hidden = true;
        });
    }
  }

  async function enterMode(modeName) {
    if (entering || !MODES[modeName]) return;
    entering = true;
    gate.classList.add("is-leaving");
    applyModeChrome(modeName);
    const startedAt = performance.now();

    try {
      for (const src of MODES[modeName].scripts) {
        await loadScript(src);
      }
      const remaining = Math.max(0, 650 - (performance.now() - startedAt));
      if (remaining) await new Promise((resolve) => setTimeout(resolve, remaining));
      gate.classList.add("is-hidden");
      gate.setAttribute("aria-hidden", "true");
      document.dispatchEvent(
        new CustomEvent("hexaram:mode-ready", { detail: { mode: modeName } })
      );
    } catch (error) {
      entering = false;
      gate.classList.remove("is-leaving");
      let message = gate.querySelector(".mode-gate-error");
      if (!message) {
        message = document.createElement("div");
        message.className = "mode-gate-error";
        gate.querySelector(".mode-gate-inner").appendChild(message);
      }
      message.textContent = error.message;
    }
  }

  gate.querySelectorAll("[data-mode-choice]").forEach((button) => {
    button.addEventListener("click", () => enterMode(button.dataset.modeChoice));
  });

  switchButton?.addEventListener("click", () => {
    window.location.href = window.location.pathname;
  });

  const requestedMode = new URLSearchParams(window.location.search).get("mode");
  if (requestedMode && MODES[requestedMode]) {
    window.setTimeout(() => enterMode(requestedMode), 520);
  }
})();
