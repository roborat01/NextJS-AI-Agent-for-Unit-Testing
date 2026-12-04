(() => {
  const root = document.documentElement;
  const storageKey = "next-test-theme";
  try {
    if (localStorage.getItem(storageKey) === "dark") root.dataset.theme = "dark";
  } catch {
    // The toggle still works when browser storage is unavailable.
  }

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.querySelector(".theme-toggle");

    function applyTheme(theme) {
      const dark = theme === "dark";
      root.dataset.theme = theme;
      toggle.setAttribute("aria-pressed", String(dark));
      toggle.title = dark ? "Switch to light mode" : "Switch to dark mode";
    }

    applyTheme(root.dataset.theme ?? "light");
    toggle.hidden = false;
    toggle.addEventListener("click", () => {
      const theme = root.dataset.theme === "dark" ? "light" : "dark";
      applyTheme(theme);
      try {
        localStorage.setItem(storageKey, theme);
      } catch {
        // Keep the theme applied to the current page.
      }
    });
    window.addEventListener("storage", (event) => {
      if (event.key === storageKey || event.key === null) {
        applyTheme(event.newValue === "dark" ? "dark" : "light");
      }
    });
  });
})();
