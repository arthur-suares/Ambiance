// Seção "Saúde do sistema" do admin: alertas de uso e drift de qualidade.
(function () {
  var alertsBox = document.getElementById("health-alerts");
  var qualityBox = document.getElementById("health-quality");
  if (!alertsBox || !qualityBox) return;

  var STATUS = { ok: "Normal", alert: "Atenção", no_data: "Sem dados" };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function row(status, title, detail) {
    var item = el("div", "health-row health-" + status);
    var text = el("div");
    text.appendChild(el("strong", "", title));
    text.appendChild(el("span", "", detail));
    item.appendChild(text);
    item.appendChild(el("em", "", STATUS[status]));
    return item;
  }

  function pct(value) {
    return Math.round(value * 100) + "%";
  }

  function day(iso) {
    return iso.slice(0, 10).split("-").reverse().join("/");
  }

  function render(data) {
    alertsBox.textContent = "";
    data.alerts.forEach(function (a) {
      alertsBox.appendChild(row(a.status, a.label + ": " + a.value, "Limite: " + a.limit));
    });

    var q = data.quality;
    qualityBox.textContent = "";
    if (q.status === "no_data") {
      qualityBox.appendChild(el("p", "", "Ainda não há duas avaliações comparáveis."));
      return;
    }
    q.metrics.forEach(function (m) {
      qualityBox.appendChild(row(
        m.dropped ? "alert" : "ok",
        m.label + ": " + pct(m.latest),
        "Avaliação anterior: " + pct(m.previous)
      ));
    });
    qualityBox.appendChild(el(
      "p", "health-note",
      "Última avaliação em " + day(q.latest.date) + ", com 20 perguntas. " +
      "Alerta se uma nota cair mais de 5 pontos. Para atualizar: python -m eval.run_eval (gasta créditos)."
    ));
  }

  function load() {
    fetch("/api/admin/health", { credentials: "same-origin" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(render)
      .catch(function () {
        alertsBox.textContent = "Não foi possível carregar os alertas.";
        qualityBox.textContent = "Não foi possível carregar as avaliações.";
      });
  }

  load();
  setInterval(load, 60000);
  var refresh = document.getElementById("monitor-refresh");
  if (refresh) refresh.addEventListener("click", load);
})();
