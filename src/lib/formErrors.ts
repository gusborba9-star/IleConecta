/** Leva a pessoa até o primeiro erro do formulário (no celular ele pode estar fora da tela, e o botão pareceria não fazer nada) e põe o foco no campo. */
export function showFirstError() {
  window.setTimeout(() => {
    const e = document.querySelector<HTMLElement>("[data-form-error]");
    if (!e) return;
    e.scrollIntoView({ block: "center" });
    e.closest("fieldset, div")?.querySelector<HTMLElement>("input, textarea, select")?.focus({ preventScroll: true });
  }, 0);
}
