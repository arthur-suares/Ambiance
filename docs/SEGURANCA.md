# Verificação automática de segurança

A cada `push` e a cada pull request, o GitHub Actions roda três ferramentas. A configuração fica em
[.github/workflows/seguranca.yml](../.github/workflows/seguranca.yml). Nenhuma delas entra no app que o
usuário abre: só leem o código e a lista de bibliotecas.

| Ferramenta | O que olha | Onde entra | Quando reprova |
|---|---|---|---|
| Bandit | Código Python | `backend/src`, `backend/eval`, `backend/scripts` | Alerta de gravidade alta |
| ESLint + eslint-plugin-security | Código JavaScript e TypeScript | `frontend/` (regras em `frontend/eslint.config.js`) | Erro, como uso de `eval` |
| npm audit | Bibliotecas instaladas no front | `frontend/package-lock.json` | Falha conhecida alta ou crítica |

## Bandit

Lê o Python sem executar e procura padrões arriscados: senha escrita no código, consulta SQL montada
juntando texto, algoritmo de criptografia fraco, abertura de endereço sem conferir o tipo.

**Por que compensa:** o backend recebe texto do usuário e conversa com o banco. É onde um erro custa mais.

## ESLint com eslint-plugin-security

Faz o mesmo no front. Reprova execução de texto como código (`eval`, `new Function`) e avisa sobre
expressões regulares que podem travar a página.

**Por que compensa:** o chat mostra respostas geradas por IA e texto digitado na tela.

A regra `detect-object-injection` está desligada. Ela marcava quase todo `objeto[chave]`, 267 avisos, e
escondia os alertas úteis.

## npm audit

Compara as bibliotecas instaladas com a lista pública de falhas conhecidas.

**Por que compensa:** a maior parte do código que roda no front é de terceiros. Uma versão segura hoje
pode ter uma falha publicada amanhã.

Ele cobre só o front. As bibliotecas Python não são verificadas por nenhuma das três.

## Como rodar no computador

```powershell
cd backend
pip install bandit==1.9.4
bandit -r src eval scripts
```

```powershell
cd frontend
npm ci
npm run lint:security
npm audit
```

## Primeira rodada

| Ferramenta | Resultado |
|---|---|
| npm audit | Nenhuma falha conhecida |
| ESLint | Nenhum erro, 6 avisos |
| Bandit | 1 alerta alto (corrigido), 73 médios, 12 baixos |

- **Alto, corrigido:** `ask_replay.py` usa SHA1 só para dar nome a um arquivo, não para proteger dados.
  Declaramos isso com `usedforsecurity=False`; os nomes gerados continuam iguais.
- **Médios, 64 de SQL montado em texto:** nos trechos conferidos por amostragem, o que é juntado ao texto
  vem de listas fixas do código e os valores vão como parâmetro. **Nem todos foram revisados.**
- **Médios, 9 de abertura de endereço (`urlopen`):** não revisados.
- **Avisos do ESLint:** três de tempo de comparação (falso positivo) e três de expressão regular.

## Senha do admin

O Bandit apontou uma senha padrão escrita no código. Ela foi removida: agora a senha existe só no `.env`
de cada máquina, que não vai para o GitHub, e nele fica apenas o hash (a senha embaralhada).

Para definir ou trocar a senha, rode dentro de `backend/` e reinicie o servidor:

```powershell
python scripts/definir_senha_admin.py
```

Sem isso, o `/admin` abre a tela de login, mas não deixa entrar. A senha antiga continua no histórico do
Git, então **não a reutilize**.

## O que isso não garante

Essas ferramentas só encontram problemas conhecidos. Elas não testam o app funcionando nem substituem os
testes e a revisão de código.
