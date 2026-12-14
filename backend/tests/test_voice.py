"""Testes offline do módulo de entrada multimodal por voz (src/voice.py, src/web.py e eval/voice_compare.py)."""

from __future__ import annotations

import io
import json
from types import SimpleNamespace

import pytest

from eval.voice_compare import entity_hit_rate, field_matches, word_error_rate
import src.config as config_mod
import src.voice as voice_mod
from src.voice import (
    ResultadoVoz,
    VoiceBadRequestError,
    VoiceProviderError,
    falar_resposta,
    limpar_texto_para_fala,
    max_audio_bytes,
    ouvir_pergunta,
    pcm_to_wav,
    seletores_para_resultado,
    validar_payload_voz,
)
import src.web as web_mod


class _FakeSocket:
    def __init__(self, raw_request: bytes):
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args, **kwargs):
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes):
        self._wfile.write(data)


def _http_call(
    method: str,
    path: str,
    body: bytes = b"",
    *,
    content_type: str | None = None,
    content_length_override: int | None = None,
) -> tuple[int, dict[str, str], bytes]:
    from fastapi.testclient import TestClient

    headers: dict[str, str] = {"Host": "127.0.0.1"}
    if content_type is not None:
        headers["Content-Type"] = content_type
    if content_length_override is not None:
        headers["Content-Length"] = str(content_length_override)
    client = TestClient(web_mod.app, raise_server_exceptions=False)
    resp = client.request(method, path, content=body, headers=headers)
    return resp.status_code, {k.lower(): v for k, v in resp.headers.items()}, resp.content


class _FakeProvider:
    def __init__(self, response):
        self.response = response
        self.calls: list[tuple[int, str, str]] = []

    def transcribe_and_extract(self, audio: bytes, mime: str, model: str):
        self.calls.append((len(audio), mime, model))
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def _fake_wav(size: int = 128) -> bytes:
    return b"RIFF" + b"\x00" * max(0, size - 4)


def test_ouvir_pergunta_valid_audio_extracts_fields(monkeypatch):
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "fake-key")
    fake = _FakeProvider(
        json.dumps({
            "transcricao": "quanto Sorriso exportou de soja em 2020?",
            "local": "Sorriso (MT)",
            "commodity": "soja",
            "ano": 2020,
            "tipo": "dados",
        })
    )
    res = ouvir_pergunta(_fake_wav(), "audio/wav", provider=fake)
    assert res.transcricao == "quanto Sorriso exportou de soja em 2020?"
    assert res.local == "Sorriso (MT)"
    assert res.commodity == "soja"
    assert res.ano == 2020
    assert res.tipo == "dados"
    assert len(fake.calls) == 1


def test_validar_payload_voz_sanitizes_out_of_schema_and_rejects_invalid_json():
    res = validar_payload_voz({
        "transcricao": "  Qual a   produção de café?  ",
        "local": "não identificado",
        "commodity": "cafe",       # fora do esquema -> None
        "ano": "ano-passado",      # fora do esquema -> None
        "tipo": "desconhecido",    # fora do esquema -> None
    })
    assert res.transcricao == "Qual a produção de café?"
    assert res.local is None
    assert res.commodity is None
    assert res.ano is None
    assert res.tipo is None

    with pytest.raises(VoiceProviderError):
        validar_payload_voz("{json quebrado")

    with pytest.raises(VoiceProviderError):
        validar_payload_voz({"transcricao": "   ", "tipo": "leis"})


@pytest.mark.parametrize(
    "tipo,commodity,expected_mode,expected_domain",
    [
        ("leis", None, "laws", "law"),
        ("leis", "soja", "laws", "law"),
        ("dados", "soja", "agent", "soy"),
        ("dados", "carne", "agent", "beef"),
        ("misto", "soja", "agent", "mixed"),
        ("dados", "ambas", "agent", "mixed"),
        ("fora_escopo", None, None, "auto"),
        (None, None, None, "auto"),
    ],
)
def test_seletores_mapping_table(tipo, commodity, expected_mode, expected_domain):
    res = ResultadoVoz(transcricao="teste", tipo=tipo, commodity=commodity)
    assert seletores_para_resultado(res) == {"mode": expected_mode, "domain": expected_domain}


def test_api_voice_http_errors_and_health_without_key(monkeypatch):
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "")
    monkeypatch.setattr(config_mod, "VOICE_PROVIDER", "gemini")
    monkeypatch.setattr(config_mod, "VOICE_FALLBACK_PROVIDER", "")
    monkeypatch.setattr(config_mod, "VOICE_RECORD_DIR", None)

    st, _, body = _http_call("GET", "/api/health")
    assert st == 200
    health = json.loads(body)
    assert health["voice_available"] is False
    assert health["voice_record_mode"] is False

    # Sem chave -> 503
    st503, _, _ = _http_call("POST", "/api/voice", _fake_wav(), content_type="audio/wav")
    assert st503 == 503

    # Com chave, testa 400 (vazio), 415 (formato errado) e 413 (acima do limite sem precisar enviar corpo inteiro)
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "fake-key")

    st400, _, _ = _http_call("POST", "/api/voice", b"", content_type="audio/wav")
    assert st400 == 400

    st415, _, _ = _http_call("POST", "/api/voice", _fake_wav(), content_type="audio/webm")
    assert st415 == 415

    st413, _, _ = _http_call(
        "POST", "/api/voice", b"", content_type="audio/wav",
        content_length_override=max_audio_bytes() + 100,
    )
    assert st413 == 413


def test_api_voice_success_and_provider_error_502(monkeypatch):
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "fake-key")
    monkeypatch.setattr(config_mod, "VOICE_PROVIDER", "gemini")

    fake_ok = ResultadoVoz(
        transcricao="Qual o percentual de reserva legal na Amazônia Legal?",
        local="Amazônia Legal",
        commodity=None,
        ano=None,
        tipo="leis",
        modelo="gemini-3.5-flash-lite",
        segundos=0.42,
    )
    monkeypatch.setattr(web_mod, "ouvir_pergunta", lambda audio, ct: fake_ok)
    st, _, body = _http_call("POST", "/api/voice", _fake_wav(), content_type="audio/wav")
    assert st == 200
    payload = json.loads(body)
    assert payload["transcricao"] == fake_ok.transcricao
    assert payload["seletores"] == {"mode": "laws", "domain": "law"}

    def _boom(audio, ct):
        raise VoiceProviderError("JSON inválido vindo do Gemini")

    monkeypatch.setattr(web_mod, "ouvir_pergunta", _boom)
    st502, _, _ = _http_call("POST", "/api/voice", _fake_wav(), content_type="audio/wav")
    assert st502 == 502


def test_voice_record_mode_validates_question_ids_only(monkeypatch, tmp_path):
    rec_dir = tmp_path / "audios"
    monkeypatch.setattr(config_mod, "VOICE_RECORD_DIR", rec_dir)

    st_q, _, body_q = _http_call("GET", "/api/voice/record/questions")
    assert st_q == 200
    questions = json.loads(body_q)["questions"]
    assert any(q["id"] == "L01" for q in questions)

    # Recusa IDs inexistentes ou path traversal
    for bad_id in ("../.env", "NAO_EXISTE", "L01.wav", "a/b", ""):
        st_bad, _, _ = _http_call("POST", f"/api/voice/record?id={bad_id}", _fake_wav(), content_type="audio/wav")
        assert st_bad == 400

    # Aceita ID real de eval/perguntas.jsonl
    st_ok, _, body_ok = _http_call("POST", "/api/voice/record?id=L01", _fake_wav(256), content_type="audio/wav")
    assert st_ok == 200
    assert json.loads(body_ok)["id"] == "L01"
    assert (rec_dir / "L01.wav").is_file()
    assert (rec_dir / "L01.wav").stat().st_size == 256


def test_voice_compare_metrics():
    assert word_error_rate("Quanto Sorriso exportou de soja em 2020?", "quanto sorriso exportou de soja em 2020") == 0.0
    assert word_error_rate("a b c d", "a x c d") == pytest.approx(0.25)
    assert entity_hit_rate(["JBS"], "A JBS cometeu crime ambiental em 2023?", "a jbs cometeu crime ambiental em 2023") == 1.0
    assert entity_hit_rate(["JBS"], "A JBS cometeu crime ambiental em 2023?", "a gbs cometeu crime ambiental em 2023") == 0.0
    assert field_matches(
        {"local": "Sorriso (MT)", "commodity": "soja", "ano": 2020, "tipo": "dados"},
        {"local": "Sorriso", "commodity": "soja", "ano": 2020, "tipo": "dados"},
    ) == {"local": True, "commodity": True, "ano": True, "tipo": True}


def test_pcm_to_wav_and_text_cleaning_for_tts():
    wav = pcm_to_wav(b"\x00\x01" * 160, sample_rate=24000)
    assert wav.startswith(b"RIFF")
    assert b"WAVE" in wav[:16]

    md = (
        "## Resposta curta\n"
        "Em 2023 a **JBS** liderou com 277,6 mil ha [D1] e a multa está no art. 51 [L1, Decreto 6.514/2008].\n"
        "| Col1 | Col2 |\n|---|---|\n| A | B |\n"
    )
    cleaned = limpar_texto_para_fala(md)
    assert "JBS" in cleaned and "277,6 mil ha" in cleaned
    assert "[D1]" not in cleaned and "[L1" not in cleaned and "Col1" not in cleaned and "**" not in cleaned


def test_falar_resposta_and_api_voice_speak_endpoint(monkeypatch):
    class _FakeTtsProvider:
        def __init__(self):
            self.calls = []

        def synthesize_speech(self, text: str, model: str, voice_name: str) -> bytes:
            self.calls.append((text, model, voice_name))
            return pcm_to_wav(b"\x00\x00" * 100)

    prov = _FakeTtsProvider()
    wav = falar_resposta("Resposta com **negrito** [D1].", provider=prov)
    assert wav.startswith(b"RIFF")
    assert len(prov.calls) == 1
    assert "[D1]" not in prov.calls[0][0]

    # Sem chave e sem fallback -> 503
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "")
    monkeypatch.setattr(config_mod, "VOICE_TTS_FALLBACK_PROVIDER", "")
    st503, _, _ = _http_call(
        "POST", "/api/voice/speak",
        json.dumps({"text": "Olá"}).encode("utf-8"),
        content_type="application/json",
    )
    assert st503 == 503

    # Com chave -> 400 vazio, 200 WAV, 502 erro do provedor
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "fake-key")
    st400, _, _ = _http_call(
        "POST", "/api/voice/speak",
        json.dumps({"text": "   "}).encode("utf-8"),
        content_type="application/json",
    )
    assert st400 == 400

    monkeypatch.setattr(
        web_mod, "sintetizar_fala",
        lambda text: voice_mod.FalaGerada(audio=pcm_to_wav(b"\x00\x00" * 64), mime="audio/wav", provedor="gemini"),
    )
    st200, headers200, body200 = _http_call(
        "POST", "/api/voice/speak",
        json.dumps({"text": "A multa é de R$ 5.000 por hectare."}).encode("utf-8"),
        content_type="application/json",
    )
    assert st200 == 200
    assert headers200.get("content-type") == "audio/wav"
    assert body200.startswith(b"RIFF")

    def _boom(text):
        raise VoiceProviderError("Cota atingida")

    monkeypatch.setattr(web_mod, "sintetizar_fala", _boom)
    st502, _, _ = _http_call(
        "POST", "/api/voice/speak",
        json.dumps({"text": "Teste erro"}).encode("utf-8"),
        content_type="application/json",
    )
    assert st502 == 502



# --- Fallback da entrada por voz (Gemini -> OpenRouter) ---

_OK_JSON = json.dumps({
    "transcricao": "Qual município teve a maior exposição ao desmatamento ligada à soja em 2022?",
    "local": None,
    "commodity": "soja",
    "ano": 2022,
    "tipo": "dados",
})


def test_fallback_acionado_quando_principal_falha():
    primary = _FakeProvider(VoiceProviderError("503 UNAVAILABLE"))
    fallback = _FakeProvider(_OK_JSON)
    res = ouvir_pergunta(_fake_wav(), provider=primary, fallback_provider=fallback, fallback_model="openai/gpt-audio-mini")
    assert res.commodity == "soja" and res.ano == 2022
    assert res.modelo == "openai/gpt-audio-mini"
    assert "503" in (res.fallback_motivo or "")
    assert len(primary.calls) == 1 and len(fallback.calls) == 1


def test_fallback_acionado_quando_principal_devolve_json_invalido():
    primary = _FakeProvider("isto não é json")
    fallback = _FakeProvider(_OK_JSON)
    res = ouvir_pergunta(_fake_wav(), provider=primary, fallback_provider=fallback)
    assert res.tipo == "dados"
    assert res.fallback_motivo


def test_fallback_nao_chamado_quando_principal_funciona():
    primary = _FakeProvider(_OK_JSON)
    fallback = _FakeProvider(_OK_JSON)
    res = ouvir_pergunta(_fake_wav(), provider=primary, fallback_provider=fallback)
    assert res.fallback_motivo is None
    assert len(fallback.calls) == 0


def test_fallback_nao_chamado_para_erro_do_proprio_audio():
    primary = _FakeProvider(_OK_JSON)
    fallback = _FakeProvider(_OK_JSON)
    with pytest.raises(VoiceBadRequestError):
        ouvir_pergunta(b"", provider=primary, fallback_provider=fallback)
    assert len(primary.calls) == 0 and len(fallback.calls) == 0


def test_principal_e_fallback_falham_mostra_os_dois_motivos():
    primary = _FakeProvider(VoiceProviderError("503 UNAVAILABLE"))
    fallback = _FakeProvider(VoiceProviderError("HTTP 402 sem créditos"))
    with pytest.raises(VoiceProviderError) as exc:
        ouvir_pergunta(_fake_wav(), provider=primary, fallback_provider=fallback)
    assert "503" in str(exc.value) and "402" in str(exc.value)


def test_sem_fallback_configurado_erro_do_principal_propaga():
    primary = _FakeProvider(VoiceProviderError("503 UNAVAILABLE"))
    with pytest.raises(VoiceProviderError):
        ouvir_pergunta(_fake_wav(), provider=primary)


def test_fallback_pelo_env_quando_gemini_sem_chave(monkeypatch):
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "")
    monkeypatch.setattr(config_mod, "OPENROUTER_API_KEY", "fake-or-key")
    monkeypatch.setattr(config_mod, "VOICE_PROVIDER", "gemini")
    monkeypatch.setattr(config_mod, "VOICE_FALLBACK_PROVIDER", "openrouter")
    assert voice_mod.voice_available() is True

    fake = _FakeProvider(_OK_JSON)
    monkeypatch.setattr(voice_mod, "OpenRouterVoiceProvider", lambda: fake)
    res = ouvir_pergunta(_fake_wav())
    assert res.commodity == "soja"
    assert "indisponível" in (res.fallback_motivo or "")


def test_openrouter_provider_monta_requisicao_e_trata_erro_http(monkeypatch):
    captured = {}

    def _fake_post(url, body, *, headers, timeout):
        captured.update(url=url, body=body, headers=headers, timeout=timeout)
        content = "```json\n" + _OK_JSON + "\n```"
        return 200, json.dumps({"choices": [{"message": {"content": content}}]}).encode("utf-8")

    monkeypatch.setattr(voice_mod, "_http_post_json", _fake_post)
    prov = voice_mod.OpenRouterVoiceProvider(api_key="k", timeout=5, url="https://exemplo/chat")
    res = ouvir_pergunta(_fake_wav(), provider=prov, model="openai/gpt-audio-mini")
    assert res.ano == 2022 and res.provedor == "openrouter"
    parts = captured["body"]["messages"][0]["content"]
    assert parts[1]["type"] == "input_audio" and parts[1]["input_audio"]["format"] == "wav"
    assert "response_format" not in captured["body"]
    assert captured["headers"]["Authorization"] == "Bearer k"
    assert captured["timeout"] == 5

    monkeypatch.setattr(voice_mod, "_http_post_json", lambda *a, **k: (400, json.dumps({"error": {"message": "bad"}}).encode("utf-8")))
    with pytest.raises(VoiceProviderError, match="HTTP 400"):
        prov.transcribe_and_extract(_fake_wav(), "audio/wav", "openai/gpt-audio-mini")


# --- Fallback da leitura em voz (Gemini TTS -> OpenRouter/Kokoro) ---

class _FakeTts:
    def __init__(self, response, name=""):
        self.response = response
        self.name = name
        self.calls: list[tuple[str, str, str]] = []

    def synthesize_speech(self, text: str, model: str, voice_name: str) -> bytes:
        self.calls.append((text, model, voice_name))
        if isinstance(self.response, Exception):
            raise self.response
        return self.response


def test_tts_fallback_acionado_quando_gemini_falha(monkeypatch):
    monkeypatch.setattr(config_mod, "VOICE_TTS_FALLBACK_MODEL", "hexgrad/kokoro-82m")
    monkeypatch.setattr(config_mod, "VOICE_TTS_FALLBACK_VOICE", "pf_dora")
    gemini = _FakeTts(VoiceProviderError("timeout"), name="gemini")
    kokoro = _FakeTts(b"ID3fake-mp3", name="openrouter")
    fala = voice_mod.sintetizar_fala("Resposta curta.", provider=gemini, fallback_provider=kokoro)
    assert fala.mime == "audio/mpeg" and fala.provedor == "openrouter"
    assert "timeout" in (fala.fallback_motivo or "")
    assert kokoro.calls[0][1:] == ("hexgrad/kokoro-82m", "pf_dora")


def test_tts_fallback_nao_chamado_quando_gemini_funciona():
    gemini = _FakeTts(pcm_to_wav(b"\x00\x00" * 10), name="gemini")
    kokoro = _FakeTts(b"ID3", name="openrouter")
    fala = voice_mod.sintetizar_fala("Olá.", provider=gemini, fallback_provider=kokoro)
    assert fala.mime == "audio/wav" and fala.fallback_motivo is None
    assert kokoro.calls == []


def test_tts_os_dois_falham_erro_com_os_dois_motivos():
    gemini = _FakeTts(VoiceProviderError("cota"), name="gemini")
    kokoro = _FakeTts(VoiceProviderError("HTTP 402"), name="openrouter")
    with pytest.raises(VoiceProviderError) as exc:
        voice_mod.sintetizar_fala("Olá.", provider=gemini, fallback_provider=kokoro)
    assert "cota" in str(exc.value) and "402" in str(exc.value)


def test_tts_fallback_pelo_env_sem_chave_gemini(monkeypatch):
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "")
    monkeypatch.setattr(config_mod, "OPENROUTER_API_KEY", "k")
    monkeypatch.setattr(config_mod, "VOICE_TTS_FALLBACK_PROVIDER", "openrouter")
    assert voice_mod.tts_available() is True
    captured = {}

    def _fake_post(url, body, *, headers, timeout):
        captured.update(url=url, body=body)
        return 200, b"ID3fake-mp3"

    monkeypatch.setattr(voice_mod, "_http_post_json", _fake_post)
    fala = voice_mod.sintetizar_fala("A multa é de R$ 5.000 por hectare [L1].")
    assert fala.audio == b"ID3fake-mp3" and fala.mime == "audio/mpeg"
    assert captured["url"] == config_mod.OPENROUTER_SPEECH_URL
    assert captured["body"]["voice"] == config_mod.VOICE_TTS_FALLBACK_VOICE
    assert "[L1]" not in captured["body"]["input"]


def test_tts_primario_openrouter_nao_espera_gemini(monkeypatch):
    """Com VOICE_TTS_PRIMARY=openrouter o Gemini nem é chamado (ele chegou a levar 40 s por áudio)."""
    monkeypatch.setattr(config_mod, "VOICE_TTS_PRIMARY", "openrouter")
    monkeypatch.setattr(config_mod, "OPENROUTER_API_KEY", "k")
    monkeypatch.setattr(config_mod, "GEMINI_API_KEY", "g")
    monkeypatch.setattr(config_mod, "VOICE_TTS_FALLBACK_PROVIDER", "edge")
    kokoro = _FakeTts(b"ID3kokoro", name="openrouter")
    edge = _FakeTts(b"ID3edge", name="edge")
    chamados = []

    def _fake_get(name=None):
        chamados.append(name)
        return {"openrouter": kokoro, "edge": edge}[name]

    monkeypatch.setattr(voice_mod, "get_voice_provider", _fake_get)
    monkeypatch.setattr(voice_mod, "provider_has_credentials", lambda name: name in {"openrouter", "edge", "gemini"})
    fala = voice_mod.sintetizar_fala("Olá.")
    assert fala.audio == b"ID3kokoro" and fala.fallback_motivo is None
    assert "gemini" not in chamados and edge.calls == []
    assert kokoro.calls[0][1:] == (config_mod.VOICE_TTS_FALLBACK_MODEL, config_mod.VOICE_TTS_FALLBACK_VOICE)

    kokoro.response = VoiceProviderError("HTTP 500")
    fala = voice_mod.sintetizar_fala("Olá.")
    assert fala.audio == b"ID3edge" and "HTTP 500" in (fala.fallback_motivo or "")


def test_limpeza_nao_deixa_pontuacao_duplicada():
    md = "Título\nCerca de 12,4 mil hectares [D1].\nManter 80% de Reserva Legal [L1, art. 12].\nO CAR é obrigatório"
    assert voice_mod.limpar_texto_para_fala(md) == (
        "Título. Cerca de 12,4 mil hectares. Manter 80% de Reserva Legal. O CAR é obrigatório."
    )


def test_tts_timeout_cresce_com_tamanho_do_texto(monkeypatch):
    monkeypatch.setattr(config_mod, "VOICE_TTS_TIMEOUT", 15.0)
    monkeypatch.setattr(config_mod, "VOICE_TTS_TIMEOUT_PER_1000_CHARS", 30.0)
    assert voice_mod.tts_timeout_for_text("") == 15.0
    assert voice_mod.tts_timeout_for_text("a" * 500) == pytest.approx(30.0)
    # Resposta real M01 (3.192 caracteres) levou 84,7 s no Gemini TTS: precisa caber no limite.
    assert voice_mod.tts_timeout_for_text("a" * 3192) > 84.7
    assert voice_mod.tts_timeout_for_text("a" * 4000) == pytest.approx(135.0)


def test_limpeza_e_normalizacao_ptbr_evita_asteriscos_e_soletracao_de_anos():
    md = (
        "> Destaque *importante* com **2023** e asterisco * solto.\n"
        "---\n"
        "Veja o _resumo_ ~~antigo~~ em [relatório](https://exemplo.com/dados) (2000-2024).\n"
        "A Lei 12.651/2012 e dados de 1998 somaram 277,6 mil ha e 12 tCO2e, com índice 2023,5."
    )
    cleaned = voice_mod.limpar_texto_para_fala(md)
    for ch in ("*", "_", "~", ">", "https://"):
        assert ch not in cleaned
    assert "relatório" in cleaned

    spoken = voice_mod._normalizar_pronuncia_ptbr(cleaned)
    assert "*" not in spoken and "_" not in spoken and "(" not in spoken and ")" not in spoken
    assert "dois mil e vinte e três" in spoken
    assert "dois mil a dois mil e vinte e quatro" in spoken
    assert "12.651 de dois mil e doze" in spoken
    assert "mil novecentos e noventa e oito" in spoken
    assert "277,6 mil hectares" in spoken
    assert "toneladas de CO2 equivalente" in spoken
    assert "2023,5" in spoken
    assert voice_mod.tts_timeout_for_text("a" * 4000, base=0) == 0.0
