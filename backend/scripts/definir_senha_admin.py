"""Define a senha do /admin: grava no .env o hash (nunca a senha) e o segredo das sessões.

Uso, dentro de backend/: python scripts/definir_senha_admin.py
"""

from __future__ import annotations

import getpass
import secrets
from pathlib import Path

import bcrypt

ENV_PATH = Path(__file__).resolve().parents[2] / ".env"


def gravar(env_path: Path, senha: str) -> None:
    raw = env_path.read_bytes().decode("utf-8") if env_path.exists() else ""
    fim = "\r\n" if "\r\n" in raw else "\n"
    linhas = raw.splitlines()
    atuais = dict(l.split("=", 1) for l in linhas if "=" in l)
    digest = bcrypt.hashpw(senha.encode("utf-8"), bcrypt.gensalt()).decode("ascii")
    novos = {
        "ADMIN_PASSWORD_HASH": f"'{digest}'",  # aspas: o hash tem "$"
        "ADMIN_SECRET": atuais.get("ADMIN_SECRET", "").strip() or secrets.token_hex(32),
    }
    linhas = [l for l in linhas if l.split("=", 1)[0] not in novos]
    linhas += [f"{chave}={valor}" for chave, valor in novos.items()]
    env_path.write_bytes((fim.join(linhas) + fim).encode("utf-8"))


def main() -> None:
    senha = getpass.getpass("Nova senha do admin (não aparece na tela): ")
    if not 8 <= len(senha.encode("utf-8")) <= 72:
        raise SystemExit("Use de 8 a 72 caracteres. Nada foi alterado.")
    if getpass.getpass("Repita a senha: ") != senha:
        raise SystemExit("As senhas não são iguais. Nada foi alterado.")
    gravar(ENV_PATH, senha)
    print(f"Senha gravada em {ENV_PATH}. Reinicie o servidor.")


if __name__ == "__main__":
    main()
