// Lazy-loaded Help & About modal module
let helpModalPromise = null;

async function ensureHelpModalLoaded() {
  if (document.getElementById("help-modal")) return document.getElementById("help-modal");
  if (!helpModalPromise) {
    helpModalPromise = fetch("./partials/help-modal.html")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .then((html) => {
        const host = document.getElementById("help-modal-host") || document.body;
        host.insertAdjacentHTML("beforeend", html);
        return document.getElementById("help-modal");
      })
      .catch((err) => {
        helpModalPromise = null;
        console.error("Failed to load help modal:", err);
        if (typeof toast !== "undefined") {
          toast.error("加载帮助弹窗失败");
        }
        return null;
      });
  }
  return helpModalPromise;
}

export const helpModalUi = {
  preloadHelpModal: function () {
    return ensureHelpModalLoaded();
  },

  openHelpModal: async function (tabName = "help") {
    const modal = await ensureHelpModalLoaded();
    if (!modal) return;
    modal.classList.remove("hidden");
    this.switchHelpTab(tabName);
    this._syncAboutVersion();
  },

  _syncAboutVersion: function () {
    const el = document.getElementById("about-version-text");
    if (!el || !window.HostBridge || !window.HostBridge.app || typeof window.HostBridge.app.getInfo !== "function") return;
    window.HostBridge.app
      .getInfo()
      .then((info) => {
        const ver = info && info.version ? String(info.version).trim() : "";
        if (!ver) return;
        const normalized = ver.replace(/^v/i, "").replace(/^(\d+\.\d+\.\d+)\.0$/, "$1");
        el.textContent = `当前版本: v${normalized}`;
      })
      .catch(() => {});
  },

  closeHelpModal: function () {
    const modal = document.getElementById("help-modal");
    if (modal) modal.classList.add("hidden");
  },

  switchHelpTab: function (tabName) {
    const isHelp = tabName === "help";
    const helpPanel = document.getElementById("help-content-panel");
    const aboutPanel = document.getElementById("about-content-panel");
    const helpBtn = document.getElementById("tab-btn-help");
    const aboutBtn = document.getElementById("tab-btn-about");
    if (!helpPanel || !aboutPanel || !helpBtn || !aboutBtn) return;

    helpPanel.classList.toggle("hidden", !isHelp);
    helpPanel.classList.toggle("block", isHelp);

    aboutPanel.classList.toggle("hidden", isHelp);
    aboutPanel.classList.toggle("flex", !isHelp);

    const activeStyles = ["border-blue-500", "text-blue-600"];
    const inactiveStyles = ["border-transparent", "text-slate-500", "hover:text-slate-800"];

    const updateBtn = (btn, isActive) => {
      btn.classList.add(...(isActive ? activeStyles : inactiveStyles));
      btn.classList.remove(...(isActive ? inactiveStyles : activeStyles));
    };

    updateBtn(helpBtn, isHelp);
    updateBtn(aboutBtn, !isHelp);
  },
};
