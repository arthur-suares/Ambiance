// Atalho discreto: Ctrl + Alt + Shift + A abre a área de administração (nunca atrapalha o jogo ou digitação).
(function () {
  document.addEventListener("keydown", function (e) {
    if (!e.ctrlKey || !e.altKey || !e.shiftKey || e.metaKey || e.repeat) return;
    if (e.code !== "KeyA") return;
    if (document.querySelector(".maquete-card.is-game-open")) return;
    var el = e.target;
    var tag = el && el.tagName ? el.tagName.toLowerCase() : "";
    if (tag === "input" || tag === "textarea" || tag === "select" || (el && el.isContentEditable)) return;
    e.preventDefault();
    window.location.assign(window.location.origin + "/admin");
  });
})();
