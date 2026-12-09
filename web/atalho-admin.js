// Atalho escondido: Shift + A abre a área de administração (pede senha).
// Usa o endereço atual do site, então funciona em qualquer máquina e porta.
(function () {
  document.addEventListener("keydown", function (e) {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    if (e.code !== "KeyA") return;
    var el = e.target;
    var tag = el && el.tagName ? el.tagName.toLowerCase() : "";
    // Não atrapalha quem está digitando (A maiúsculo em campos de texto).
    if (tag === "input" || tag === "textarea" || tag === "select" || (el && el.isContentEditable)) return;
    e.preventDefault();
    window.location.assign(window.location.origin + "/admin");
  });
})();
