// Seção "Saúde do sistema" do admin: alertas de uso e drift de qualidade.
(function () {
  var alertsBox = document.getElementById("health-alerts");
  var qualityBox = document.getElementById("health-quality");
  var evalBox = document.getElementById("health-eval");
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

  function fmt(key, value) {
    if (value === null || value === undefined) return "–";
    if (key === "tokens") return Math.round(value).toLocaleString("pt-BR");
    if (key === "latency") return value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s";
    return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function renderEval(ev) {
    if (!evalBox) return;
    evalBox.textContent = "";
    if (!ev || ev.status !== "ok") {
      evalBox.appendChild(el("p", "", "Ainda não há rodadas de avaliação no servidor."));
      return;
    }
    evalBox.appendChild(el("p", "health-note",
      ev.rounds + " rodadas com as mesmas 20 perguntas e o gabarito escrito antes. " +
      "Primeira: " + day(ev.first.date) + " (" + ev.first.agent + "). " +
      "Última: " + day(ev.last.date) + " (" + ev.last.agent + "). Juiz nas duas: " + ev.last.judge + "."));
    var table = el("table", "eval-table");
    var head = el("tr");
    ["Métrica", "Primeira", "Última", ""].forEach(function (t) { head.appendChild(el("th", "", t)); });
    table.appendChild(head);
    ev.metrics.forEach(function (m) {
      var tr = el("tr");
      var name = el("td");
      name.appendChild(el("strong", "", m.name.replace(" (ref. longa)", "").replace(" médios por pergunta", " por pergunta").replace(" média (s)", "")));
      name.appendChild(el("span", "", m.what));
      tr.appendChild(name);
      tr.appendChild(el("td", "num", fmt(m.key, m.first)));
      tr.appendChild(el("td", "num", fmt(m.key, m.last)));
      var trend = "";
      var cls = "";
      if (m.first !== null && m.last !== null && m.first !== m.last) {
        var better = m.higher_is_better ? m.last > m.first : m.last < m.first;
        trend = better ? "melhorou" : "piorou";
        cls = better ? "eval-up" : "eval-down";
      } else if (m.first !== null) {
        trend = "igual";
      }
      tr.appendChild(el("td", cls, trend));
      table.appendChild(tr);
    });
    evalBox.appendChild(table);
    var why = el("ul", "eval-why");
    [
      "Busca (Hit, MRR, Recall): só nas leis, onde a busca devolve uma lista em ordem.",
      "Juiz (Faithfulness, Context Recall e Precision): padrão RAGAS, nas 20 perguntas; outra IA marca sim/não em cada afirmação.",
      "Acerto de valores: criado pela equipe, porque errar número é o pior erro num sistema de dados.",
      "20 perguntas: dá para conferir cada nota à mão e rodar a cada mudança. 11 são mistas (dados + lei), as mais difíceis.",
      "Top 5: a IA lê cerca de 6 trechos de lei para responder; o artigo certo precisa estar entre eles.",
      "Alerta de drift em 5 pontos: com 20 perguntas, cada uma vale 0,05; cair mais que isso é mais de uma pergunta piorando.",
      "Tokens subiram porque a IA recebe mais contexto, mas o modelo novo é bem mais barato por token."
    ].forEach(function (t) { why.appendChild(el("li", "", t)); });
    evalBox.appendChild(why);
  }

  function render(data) {
    renderEval(data.evaluation);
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
        if (evalBox) evalBox.textContent = "Não foi possível carregar as avaliações.";
      });
  }

  load();
  setInterval(load, 60000);
  var refresh = document.getElementById("monitor-refresh");
  if (refresh) refresh.addEventListener("click", load);
})();
