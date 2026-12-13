"""Geração de embeddings com sentence-transformers.

O modelo padrão (BAAI/bge-m3, 1024 dimensões) não usa prefixos em consultas ou
trechos. Modelos da família E5 ("e5" no nome) usam:
- "passage: " para os textos indexados;
- "query: "   para as perguntas.
Usar o prefixo errado piora a recuperação de forma silenciosa.
"""

from functools import lru_cache
import os

import numpy as np

from src.config import EMBEDDING_DIM, EMBEDDING_MODEL

_E5 = "e5" in EMBEDDING_MODEL.lower()


def _is_e5() -> bool:
    return "e5" in EMBEDDING_MODEL.lower()


@lru_cache(maxsize=1)
def get_model():
    from sentence_transformers import SentenceTransformer

    # Usa a cópia já baixada sem consultar o Hugging Face; só baixa se ainda não houver cópia local.
    # Os pesos do bge-m3 vêm em .bin, e sem esta variável o transformers abre uma thread que procura
    # no site uma versão convertida para .safetensors, mesmo com local_files_only.
    os.environ.setdefault("DISABLE_SAFETENSORS_CONVERSION", "1")
    try:
        model = SentenceTransformer(EMBEDDING_MODEL, local_files_only=True)
    except OSError:
        model = SentenceTransformer(EMBEDDING_MODEL)
    get_dim = getattr(model, "get_embedding_dimension", None) or model.get_sentence_embedding_dimension
    dim = get_dim()
    if dim != EMBEDDING_DIM:
        raise ValueError(f"{EMBEDDING_MODEL} gera vetores de {dim} dimensões, mas EMBEDDING_DIM={EMBEDDING_DIM}.")
    return model


def max_model_tokens() -> int:
    """Limite de entrada do modelo, lido do próprio modelo (512 no e5-small).

    Textos maiores são truncados sem aviso, por isso o chunking usa este valor
    para garantir que nenhum chunk passe dele. Ler do modelo evita que o limite
    fique errado ao trocar EMBEDDING_MODEL.
    """
    limit = get_model().max_seq_length
    if not limit:
        raise ValueError(f"{EMBEDDING_MODEL} não informa max_seq_length; defina o limite manualmente.")
    return limit


def count_tokens(text: str) -> int:
    """Tokens que o modelo vai enxergar (inclui o prefixo 'passage: ' em modelos E5)."""
    prefix = "passage: " if _is_e5() else ""
    return len(get_model().tokenizer.encode(prefix + text, add_special_tokens=True))


def count_chunk_tokens(text: str) -> int:
    """Contagem canônica para o chunking (inclui a folga de 2 tokens de 'passage: ').

    Garante que a divisão dos artigos em chunks de até 480 tokens (partes de 256)
    seja idêntica entre modelos XLM-RoBERTa (e5-small, e5-large e bge-m3).
    """
    return len(get_model().tokenizer.encode("passage: " + text, add_special_tokens=True))


def embed_passages(texts: list[str], batch_size: int = 32) -> np.ndarray:
    prefix = "passage: " if _is_e5() else ""
    return get_model().encode(
        [prefix + t for t in texts],
        batch_size=batch_size,
        normalize_embeddings=True,  # vetores unitários: cosseno = produto interno
        show_progress_bar=len(texts) > batch_size,
    )


def embed_query(text: str) -> np.ndarray:
    prefix = "query: " if _is_e5() else ""
    return get_model().encode(prefix + text, normalize_embeddings=True)


def embed_queries(texts: list[str], batch_size: int = 32) -> np.ndarray:
    """Gera embeddings para várias consultas (sub-perguntas) numa única chamada ao modelo."""
    if not texts:
        return np.empty((0, EMBEDDING_DIM), dtype=np.float32)
    prefix = "query: " if _is_e5() else ""
    return get_model().encode(
        [prefix + t for t in texts],
        batch_size=batch_size,
        normalize_embeddings=True,
        show_progress_bar=False,
    )
