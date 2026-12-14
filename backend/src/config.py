from pathlib import Path
import os
from dotenv import load_dotenv

# Raiz do repositório: data/, outputs/, docs/ e o .env ficam aqui.
PROJECT_ROOT = Path(__file__).resolve().parents[2]
# Pasta backend/: código e arquivos do servidor (src/, sql/, eval/, admin/).
BACKEND_ROOT = Path(__file__).resolve().parents[1]
# Arquivos geográficos pequenos lidos pelo backend (UFs, demo do mapa de fluxos).
GEO_DATA_DIR = PROJECT_ROOT / "data" / "geo"
load_dotenv(PROJECT_ROOT / ".env")


def resolve_project_path(value: str) -> Path:
    path = Path(value).expanduser()
    if not path.is_absolute():
        path = PROJECT_ROOT / path
    return path.resolve()


def get_output_dir() -> Path:
    """Diretório base de saídas (`AMBIANCE_OUTPUT_DIR` ou `outputs/`)."""
    raw = os.getenv("AMBIANCE_OUTPUT_DIR", "").strip()
    if raw:
        return resolve_project_path(raw)
    return PROJECT_ROOT / "outputs"


OUTPUTS_DIR = get_output_dir()


# --- Camada tabular do Trase (schema `trase` no PostgreSQL) ---
# Os fluxos da cadeia são views sobre agro.fato_trase_fluxos; indicadores territoriais, instalações e o
# índice de nomes são tabelas carregadas dos CSVs do Trase (python -m src.cli build-db). Ver sql/trase_schema.sql.
TRASE_SCHEMA = os.getenv("TRASE_SCHEMA", "trase")
# Pasta com os CSVs do Trase (spatial-metrics-brazil-*, mapas de instalações).
TRASE_DATA_ROOT = resolve_project_path(os.getenv("TRASE_DATA_ROOT", "data"))
# Limites do SQL gerado pelo LLM.
SQL_TIMEOUT_SECONDS = float(os.getenv("SQL_TIMEOUT_SECONDS", "20"))
SQL_MAX_ROWS = int(os.getenv("SQL_MAX_ROWS", "200"))

# --- PostgreSQL (leis/pgvector, ecossistema agro e schema trase) ---
PG_HOST = os.getenv("PG_HOST", "localhost")
PG_PORT = int(os.getenv("PG_PORT", "5433"))
PG_USER = os.getenv("PG_USER", "rag")
PG_PASSWORD = os.getenv("PG_PASSWORD", "")
PG_DATABASE = os.getenv("PG_DATABASE", "trase_rag")
PG_CONNECT_TIMEOUT = int(os.getenv("PG_CONNECT_TIMEOUT", "5"))
# Usuário de login sem privilégios próprios (membro de agro_ro) que executa o SQL gerado pelo LLM.
# Criado por `python -m src.cli create-readonly-user`, que também grava a senha no .env.
PG_READONLY_USER = os.getenv("PG_READONLY_USER", "agro_reader")
PG_READONLY_PASSWORD = os.getenv("PG_READONLY_PASSWORD", "")

EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "BAAI/bge-m3")
EMBEDDING_DIM = int(os.getenv("EMBEDDING_DIM", "1024"))
FTS_CONFIG = os.getenv("FTS_CONFIG", "portuguese")

if not FTS_CONFIG.isalpha():
    raise ValueError("FTS_CONFIG deve ser o nome de uma configuração de texto do Postgres (ex.: english, portuguese).")

# --- LLM (geração) via OpenRouter, endpoint compatível com a API da Anthropic ---
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY", "")
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://openrouter.ai/api")
LLM_MODEL = os.getenv("LLM_MODEL", "anthropic/claude-haiku-5.5")
# LLM_THINKING=disabled manda thinking={"type": "disabled"} em todas as chamadas (ex.: modelos que raciocinam
# por padrão, como o DeepSeek, e gastariam o max_tokens só pensando). Vazio = padrão do modelo.
LLM_THINKING = os.getenv("LLM_THINKING", "").strip().lower()
LLM_EXTRA_PARAMS: dict = {"thinking": {"type": "disabled"}} if LLM_THINKING == "disabled" else {}
# Limite de tokens de saída de cada chamada do agente. Com thinking ligado o raciocínio sai desse mesmo
# limite, então ele precisa ser maior (senão a resposta volta cortada, stop_reason = max_tokens).
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "8000"))

# --- LLM-as-a-judge (eval/judge.py) ---
# JUDGE_MODEL vazio = mesmo modelo do agente (e o mesmo LLM_THINKING). Com outro modelo, o thinking do juiz
# vem só de JUDGE_THINKING, para a configuração do agente (ex.: DeepSeek sem thinking) não vazar para o juiz.
JUDGE_MODEL = os.getenv("JUDGE_MODEL", "").strip() or LLM_MODEL
JUDGE_THINKING = os.getenv("JUDGE_THINKING", LLM_THINKING if JUDGE_MODEL == LLM_MODEL else "").strip().lower()
JUDGE_EXTRA_PARAMS: dict = {"thinking": {"type": "disabled"}} if JUDGE_THINKING == "disabled" else {}

# --- Dashboards gerados dinamicamente ---
# As chamadas do agente de dashboard (plano, consultas, montagem do JSON e revisão) são tarefas de formatação:
# o "thinking" do modelo quase triplica o tempo (ex.: revisor 32 s → poucos segundos) sem ganho visível.
# Padrão: desligado. DASHBOARD_THINKING=default devolve o comportamento do modelo.
DASHBOARD_THINKING = os.getenv("DASHBOARD_THINKING", "disabled").strip().lower()
DASHBOARD_EXTRA_PARAMS: dict = {"thinking": {"type": "disabled"}} if DASHBOARD_THINKING == "disabled" else {}
# Exceção: a extração de fatos das LEIS (src/dashboard/law_agent.py) precisa copiar frases literais da norma,
# conferidas em código palavra por palavra; sem "thinking" o modelo copia com menos cuidado e mais fatos caem
# na conferência. Padrão: comportamento do modelo (thinking ligado). LAW_AGENT_THINKING=disabled desliga.
LAW_AGENT_THINKING = os.getenv("LAW_AGENT_THINKING", "default").strip().lower()
LAW_AGENT_EXTRA_PARAMS: dict = {"thinking": {"type": "disabled"}} if LAW_AGENT_THINKING == "disabled" else {}
_DEFAULT_DASHBOARD_OUTPUT_DIR = resolve_project_path(
    os.getenv("DASHBOARD_OUTPUT_DIR", str(OUTPUTS_DIR / "dashboards"))
)
DASHBOARD_OUTPUT_DIR = _DEFAULT_DASHBOARD_OUTPUT_DIR


def get_dashboard_output_dir() -> Path:
    """Diretório de saída dos dashboards (respeita `DASHBOARD_OUTPUT_DIR`, `AMBIANCE_OUTPUT_DIR` e monkeypatches)."""
    if Path(DASHBOARD_OUTPUT_DIR) != _DEFAULT_DASHBOARD_OUTPUT_DIR:
        return Path(DASHBOARD_OUTPUT_DIR)
    raw = os.getenv("DASHBOARD_OUTPUT_DIR", "").strip()
    if raw:
        return resolve_project_path(raw)
    if os.getenv("AMBIANCE_OUTPUT_DIR", "").strip():
        return get_output_dir() / "dashboards"
    return Path(DASHBOARD_OUTPUT_DIR)
# Validade do cache persistente de painéis (outputs/dashboards/cache.json), em dias. 0 desliga o cache.
DASHBOARD_CACHE_DAYS = float(os.getenv("DASHBOARD_CACHE_DAYS", "7"))

# --- Entrada e saída por voz (multimodal via Gemini) ---
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
VOICE_PROVIDER = os.getenv("VOICE_PROVIDER", "gemini").strip().lower() or "gemini"
VOICE_MODEL = os.getenv("VOICE_MODEL", "gemini-3.5-flash-lite").strip() or "gemini-3.5-flash-lite"
VOICE_TTS_MODEL = os.getenv("VOICE_TTS_MODEL", "gemini-2.5-flash-preview-tts").strip() or "gemini-2.5-flash-preview-tts"
VOICE_TTS_VOICE = os.getenv("VOICE_TTS_VOICE", "Kore").strip() or "Kore"
VOICE_TTS_MAX_CHARS = int(os.getenv("VOICE_TTS_MAX_CHARS", "4000"))
VOICE_MAX_SECONDS = int(os.getenv("VOICE_MAX_SECONDS", "60"))
# Tempo máximo (s) de espera pelo provedor principal antes de considerar falha e acionar o fallback.
VOICE_PRIMARY_TIMEOUT = float(os.getenv("VOICE_PRIMARY_TIMEOUT", "20"))
# Fallback da entrada por voz (vazio = desligado). Usa a OPENROUTER_API_KEY já configurada.
VOICE_FALLBACK_PROVIDER = os.getenv("VOICE_FALLBACK_PROVIDER", "").strip().lower()
VOICE_FALLBACK_MODEL = os.getenv("VOICE_FALLBACK_MODEL", "openai/gpt-audio-mini").strip() or "openai/gpt-audio-mini"
VOICE_FALLBACK_TIMEOUT = float(os.getenv("VOICE_FALLBACK_TIMEOUT", "30"))
# Leitura da resposta em voz (TTS): tempo máximo do Gemini e fallback via OpenRouter (vazio = desligado).
# O Gemini TTS entrega o áudio inteiro só no final (sem streaming), então o limite cresce com o tamanho do texto:
# VOICE_TTS_TIMEOUT de base + VOICE_TTS_TIMEOUT_PER_1000_CHARS a cada 1.000 caracteres (4.000 caracteres -> 135 s).
VOICE_TTS_TIMEOUT = float(os.getenv("VOICE_TTS_TIMEOUT", "15"))
VOICE_TTS_TIMEOUT_PER_1000_CHARS = float(os.getenv("VOICE_TTS_TIMEOUT_PER_1000_CHARS", "30"))
VOICE_TTS_FALLBACK_PROVIDER = os.getenv("VOICE_TTS_FALLBACK_PROVIDER", "edge").strip().lower()
# Provedor principal da leitura em voz: gemini (padrão), openrouter ou edge. O Gemini TTS (preview) chegou a levar
# 40 s por áudio; com openrouter/edge como principal a resposta começa a tocar em poucos segundos.
VOICE_TTS_PRIMARY = os.getenv("VOICE_TTS_PRIMARY", "gemini").strip().lower() or "gemini"
VOICE_TTS_FALLBACK_MODEL = os.getenv("VOICE_TTS_FALLBACK_MODEL", "hexgrad/kokoro-82m").strip() or "hexgrad/kokoro-82m"
VOICE_TTS_FALLBACK_VOICE = os.getenv("VOICE_TTS_FALLBACK_VOICE", "pf_dora").strip() or "pf_dora"
VOICE_TTS_FALLBACK_TIMEOUT = float(os.getenv("VOICE_TTS_FALLBACK_TIMEOUT", "30"))
VOICE_TTS_EDGE_VOICE = os.getenv("VOICE_TTS_EDGE_VOICE", "pt-BR-AntonioNeural").strip() or "pt-BR-AntonioNeural"
VOICE_TTS_EDGE_RATE = os.getenv("VOICE_TTS_EDGE_RATE", "+4%").strip() or "+4%"
OPENROUTER_SPEECH_URL = (
    os.getenv("OPENROUTER_SPEECH_URL", "https://openrouter.ai/api/v1/audio/speech").strip()
    or "https://openrouter.ai/api/v1/audio/speech"
)
OPENROUTER_CHAT_URL = (
    os.getenv("OPENROUTER_CHAT_URL", "https://openrouter.ai/api/v1/chat/completions").strip()
    or "https://openrouter.ai/api/v1/chat/completions"
)
_VOICE_RECORD_DIR_RAW = os.getenv("VOICE_RECORD_DIR", "").strip()
VOICE_RECORD_DIR: Path | None = (
    resolve_project_path(_VOICE_RECORD_DIR_RAW) if _VOICE_RECORD_DIR_RAW else None
)

# --- Painel administrativo (/admin) ---
ADMIN_PASSWORD_HASH = os.getenv("ADMIN_PASSWORD_HASH", "").strip()
ADMIN_SECRET = os.getenv("ADMIN_SECRET", "").strip()
