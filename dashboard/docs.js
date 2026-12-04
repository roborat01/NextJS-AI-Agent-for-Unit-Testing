const manager = document.getElementById("docs-manager");
const variants = [...document.querySelectorAll("code[data-npm]")].map((code) => ({
  code,
  npm: code.dataset.npm,
  pnpm: code.textContent,
}));
const copyStatus = document.getElementById("copy-status");

function showCommands() {
  for (const { code, npm, pnpm } of variants) {
    code.textContent = manager.value === "npm" ? npm : pnpm;
  }
}

manager.addEventListener("change", showCommands);
showCommands();

for (const button of document.querySelectorAll(".copy-command")) {
  const command = button.closest(".command").querySelector("pre code");
  let resetLabel;
  button.hidden = false;
  button.addEventListener("click", async () => {
    copyStatus.textContent = "";
    try {
      await navigator.clipboard.writeText(command.textContent);
      button.textContent = "Copied";
      copyStatus.textContent = "Command copied to clipboard.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(command);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.textContent = "Press Ctrl+C";
      copyStatus.textContent = "Command selected. Press Ctrl+C to copy it.";
    }
    clearTimeout(resetLabel);
    resetLabel = setTimeout(() => { button.textContent = "Copy"; }, 2500);
  });
}
