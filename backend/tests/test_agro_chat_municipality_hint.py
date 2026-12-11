from src import agro_chat

ROWS = [
    {"codigo_municipio_ibge": "5208004", "municipio": "Formosa", "uf": "GO"},
    {"codigo_municipio_ibge": "2911105", "municipio": "Formosa do Rio Preto", "uf": "BA"},
    {"codigo_municipio_ibge": "5107925", "municipio": "Sorriso", "uf": "MT"},
    {"codigo_municipio_ibge": "5208905", "municipio": "Goiás", "uf": "GO"},
    {"codigo_municipio_ibge": "2201903", "municipio": "Bom Jesus", "uf": "PI"},
    {"codigo_municipio_ibge": "4302352", "municipio": "Bom Jesus", "uf": "RS"},
]


def _hint(monkeypatch, question):
    monkeypatch.setattr(agro_chat, "_MUNICIPALITIES", None)
    monkeypatch.setattr(agro_chat, "run_readonly_sql", lambda *_a, **_k: (["x"], ROWS))
    return agro_chat._municipality_hint(question)


def test_names_the_cited_municipality_with_its_code(monkeypatch):
    hint = _hint(monkeypatch, "Quanto a soja avançou em Formosa desde 2000?")
    assert "Formosa/GO (IBGE 5208004)" in hint and "Rio Preto" not in hint


def test_longest_name_wins(monkeypatch):
    hint = _hint(monkeypatch, "Soja em Formosa do Rio Preto desde 2000")
    assert "Formosa do Rio Preto/BA (IBGE 2911105)" in hint and "5208004" not in hint


def test_state_names_are_not_taken_as_municipalities(monkeypatch):
    assert _hint(monkeypatch, "Como evoluiu a soja em Goiás?") == ""


def test_same_name_in_two_states_uses_the_state_in_the_question(monkeypatch):
    assert "Bom Jesus/PI (IBGE 2201903)" in _hint(monkeypatch, "Desmatamento em Bom Jesus, PI")
    both = _hint(monkeypatch, "Desmatamento em Bom Jesus")
    assert "mais de um município" in both and "2201903" in both and "4302352" in both


def test_no_hint_without_a_municipality(monkeypatch):
    assert _hint(monkeypatch, "Qual o maior município produtor de soja em 2022?") == ""
