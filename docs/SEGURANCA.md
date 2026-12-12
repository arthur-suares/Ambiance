# Verificação automática de segurança

A cada `push` e a cada pull request, o GitHub Actions roda quatro ferramentas. A configuração fica em
[.github/workflows/seguranca.yml](../.github/workflows/seguranca.yml). Nenhuma delas entra no app que o
usuário abre: só leem o código e a lista de bibliotecas.

| Ferramenta | O que olha | Onde entra | Quando reprova |
|---|---|---|---|
| Bandit | Código Python | `backend/src`, `backend/eval`, `backend/scripts` | Alerta de gravidade alta |
| ESLint + eslint-plugin-security | Código JavaScript e TypeScript | `frontend/` (regras em `frontend/eslint.config.js`) | Erro, como uso de `eval` |
| Safety | Bibliotecas Python | `backend/requirements.txt` | Qualquer falha conhecida |
| npm audit | Bibliotecas instaladas no front | `frontend/package-lock.json` | Falha conhecida alta ou crítica |

## Bandit

Lê o Python sem executar e procura padrões arriscados: senha escrita no código, consulta SQL montada
juntando texto, algoritmo de criptografia fraco, abertura de endereço sem conferir o tipo.

**Por que compensa:** o backend recebe texto do usuário e conversa com o banco. É onde um erro custa mais.

## Safety

Compara as bibliotecas Python instaladas, incluindo as que vêm junto com as do `requirements.txt`, com
uma lista de falhas conhecidas.

**Por que compensa:** faz pelo backend o que o `npm audit` faz pelo front.

Usamos o comando `safety check`, que funciona sem conta. A empresa o marca como descontinuado e
recomenda o `safety scan`, que exige cadastro; por isso a versão está fixada. A lista gratuita é para
uso não comercial e é atualizada com menos frequência que a paga.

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

Ele cobre só o front. As bibliotecas Python ficam com o Safety.

## Como rodar no computador

```powershell
cd backend
pip install bandit==1.9.4
bandit -r src eval scripts
```

```powershell
cd backend
pip install safety==3.8.1
safety check
```

Sem arquivo indicado, o `safety check` confere o que está instalado no ambiente Python ativo.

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
| Safety | Nenhuma falha em 102 bibliotecas instaladas num PC de desenvolvimento |
| ESLint | Nenhum erro, 6 avisos |
| Bandit | 1 alerta alto (corrigido), 73 médios, 12 baixos |

- **Alto, corrigido:** `ask_replay.py` usa SHA1 só para dar nome a um arquivo, não para proteger dados.
  Declaramos isso com `usedforsecurity=False`; os nomes gerados continuam iguais.
- **Médios, 73, todos revisados no código:** nenhum permite que o texto do usuário altere uma consulta
  ou escolha um endereço.
  - 64 são SQL montado em texto. O que é juntado vem de listas fixas ou é conferido contra uma lista, e
    os valores do usuário vão como parâmetro. Um dos casos monta HTML, não SQL.
  - Duas dessas 64 executam de propósito o SQL escrito pela IA. Elas passam pela checagem de
    `sql_guard.py`, em transação somente leitura e com tempo limite. Mantenha `PG_READONLY_PASSWORD` no
    `.env` e rode `python -m src.cli create-readonly-user`: sem isso, a conexão usa o administrador do
    banco.
  - 9 são abertura de endereço (`urlopen`). Os endereços são fixos no código ou vêm da configuração do
    servidor.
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
