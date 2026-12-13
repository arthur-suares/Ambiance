# Avaliação do RAG (2026-12-13)

20 perguntas · agente: `deepseek/deepseek-v4.1-flash` · juiz: `anthropic/claude-haiku-5.5` · temperatura: padrão da API (o código não envia temperatura) · embeddings: `BAAI/bge-m3`

Todas as médias são simples (média das perguntas). O BLEU de corpus é a exceção: soma as contagens de todas as respostas do grupo antes de aplicar a fórmula. `n` = número de perguntas em que a métrica se aplica.

## Painel

### Recuperação: o sistema buscou o que precisava?

| Métrica | Valor | n | O que mede |
|---|---|---|---|
| Hit@5 | 1,00 | 16 | o artigo essencial está entre os 5 primeiros da busca direta? |
| MRR | 0,94 | 16 | 1/posição do primeiro artigo essencial (busca direta) |
| Recall@5 | 0,91 | 16 | fração dos artigos do gabarito (essenciais + complementares) no top-5 |
| Context Recall | 0,96 | 20 | fração das afirmações da referência presentes no contexto do agente (juiz) |
| Context Precision | 0,83 | 20 | itens úteis do contexto e se vieram primeiro (juiz) |
| Valor recuperado | 0,98 | 18 | fração dos números do gabarito presentes no contexto, no lugar certo (cadeia, escopo, métrica, entidade e ano) |
| Valor recuperado (critério solto) | 0,98 | 18 | número próximo em qualquer lugar do contexto (critério das rodadas anteriores) |

### Geração: a resposta está certa e apoiada no que foi buscado?

| Métrica | Valor | n | O que mede |
|---|---|---|---|
| Faithfulness | 0,97 | 20 | fração das afirmações da resposta sustentadas pelo contexto (juiz) |
| Acerto de valores | 0,98 | 18 | fração dos números do gabarito presentes na resposta, com a unidade |
| Acerto de valores (critério solto) | 0,98 | 18 | número próximo em qualquer lugar da resposta (critério das rodadas anteriores) |
| ROUGE-L F1 (ref. curta) | 0,30 | 20 | sobreposição de palavras em ordem com a referência curta |
| ROUGE-L F1 (ref. longa) | 0,33 | 20 | sobreposição de palavras em ordem com a referência longa |
| BLEU de corpus (ref. curta) | 0,12 | 20 | n-gramas (1 a 4) em comum, somados no grupo |
| BLEU de corpus (ref. longa) | 0,19 | 20 | n-gramas (1 a 4) em comum, somados no grupo |
| Cosseno (ref. curta) | 0,756 | 20 | semelhança de significado (embeddings) com a referência curta |
| Cosseno (ref. longa) | 0,897 | 20 | semelhança de significado (embeddings) com a referência longa |

### Custo: quanto custa responder?

| Métrica | Valor | n | O que mede |
|---|---|---|---|
| Latência média (s) | 4,0 | 20 | tempo do agente da pergunta à resposta final |
| Tokens médios por pergunta | 19.082 | 20 | entrada + saída do agente (soma de todos os turnos) |
| Tokens de entrada (média) | 18.739 | 20 |  |
| Tokens de saída (média) | 343 | 20 |  |
| Tokens de entrada lidos do cache (média) | 15.222 | 20 | parte da entrada servida pelo cache de prompt (já incluída na entrada) |

## Resultados por tipo de pergunta

| Tipo | n | Hit@5 | MRR | Recall@5 | Context Recall | Context Precision | Faithfulness | Acerto de valores | ROUGE-L F1 (longa) | Cosseno (longa) | BLEU corpus (longa) | Latência (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Lei | 5 | 1,00 | 1,00 | 0,80 | 1,00 | 1,00 | 1,00 | 1,00 | 0,36 | 0,91 | 0,16 | 1,6 |
| Carne bovina | 2 | — | — | — | 1,00 | 1,00 | 0,90 | 1,00 | 0,31 | 0,87 | 0,13 | 3,5 |
| Soja | 2 | — | — | — | 1,00 | 1,00 | 1,00 | 1,00 | 0,32 | 0,89 | 0,15 | 4,3 |
| Mista | 11 | 1,00 | 0,91 | 0,95 | 0,93 | 0,69 | 0,96 | 0,97 | 0,32 | 0,90 | 0,19 | 5,2 |
| **Geral** | 20 | 1,00 | 0,94 | 0,91 | 0,96 | 0,83 | 0,97 | 0,98 | 0,33 | 0,90 | 0,19 | 4,0 |

## Busca nas leis por k (busca direta com a pergunta original)

| Métrica | Geral (n=16) | Lei (n=5) | Mista (n=11) |
|---|---|---|---|
| Hit@1 | 0,88 | 1,00 | 0,82 |
| Hit@3 | 1,00 | 1,00 | 1,00 |
| Hit@5 | 1,00 | 1,00 | 1,00 |
| Hit@10 | 1,00 | 1,00 | 1,00 |
| Recall@1 | 0,59 | 0,60 | 0,59 |
| Recall@3 | 0,91 | 0,80 | 0,95 |
| Recall@5 | 0,91 | 0,80 | 0,95 |
| Recall@10 | 0,97 | 0,90 | 1,00 |
| MRR | 0,94 | 1,00 | 0,91 |

## ROUGE-L, BLEU e cosseno em detalhe

| Referência | ROUGE-L P | ROUGE-L R | ROUGE-L F1 | BLEU de corpus | BLEU médio por pergunta (suavizado) | Cosseno |
|---|---|---|---|---|---|---|
| curta | 0,20 | 0,65 | 0,30 | 0,12 | 0,13 | 0,756 |
| longa | 0,41 | 0,29 | 0,33 | 0,19 | 0,17 | 0,897 |

**Como ler o cosseno.** O e5-small dá notas altas até para textos sem relação, então o número só diz algo quando comparado com uma linha de base: o cosseno médio de cada resposta com as referências das outras perguntas.

| Referência | Cosseno com a referência da própria pergunta (média) | Cosseno com referências de outras perguntas (média) | Maior cosseno com outra pergunta | Diferença |
|---|---|---|---|---|
| curta | 0,756 | 0,522 | 0,790 | 0,234 |
| longa | 0,897 | 0,569 | 0,865 | 0,328 |

Respostas do agente cortadas no limite de 512 tokens do modelo: 0 de 20; referências longas cortadas: 0 de 20. O que passa do limite não entra no cosseno.

## Resultados por pergunta

Clique no ID para ver a trilha completa (cada etapa da pergunta).

| ID | Tipo | Hit@5 | MRR | Recall@5 | Ctx Recall | Ctx Precision | Faithfulness | Valores | ROUGE-L F1 (longa) | BLEU (longa) | Cosseno (longa) | Tempo (s) | Tokens | Erros |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| [L01](perguntas/L01.md) | lei | 1,00 | 1,00 | 0,50 | 1,00 | 1,00 | 1,00 | 1,00 | 0,35 | 0,18 | 0,91 | 1,9 | 2.801 |  |
| [L02](perguntas/L02.md) | lei | 1,00 | 1,00 | 0,50 | 1,00 | 1,00 | 1,00 | 1,00 | 0,28 | 0,04 | 0,85 | 1,3 | 2.542 |  |
| [L04](perguntas/L04.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 0,42 | 0,15 | 0,94 | 1,2 | 2.385 |  |
| [L06](perguntas/L06.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | — | 0,31 | 0,15 | 0,90 | 2,3 | 1.914 |  |
| [L07](perguntas/L07.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | — | 0,45 | 0,32 | 0,94 | 1,2 | 2.126 |  |
| [S01](perguntas/S01.md) | soja | — | — | — | 1,00 | 1,00 | 1,00 | 1,00 | 0,23 | 0,12 | 0,84 | 5,3 | 20.357 |  |
| [S05](perguntas/S05.md) | soja | — | — | — | 1,00 | 1,00 | 1,00 | 1,00 | 0,41 | 0,20 | 0,94 | 3,3 | 20.011 |  |
| [C01](perguntas/C01.md) | carne | — | — | — | 1,00 | 1,00 | 0,91 | 1,00 | 0,26 | 0,06 | 0,86 | 4,1 | 20.413 |  |
| [C04](perguntas/C04.md) | carne | — | — | — | 1,00 | 1,00 | 0,90 | 1,00 | 0,37 | 0,19 | 0,88 | 2,9 | 20.434 |  |
| [M01](perguntas/M01.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,55 | 1,00 | 1,00 | 0,31 | 0,12 | 0,87 | 4,1 | 24.632 |  |
| [M02](perguntas/M02.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 0,92 | 1,00 | 0,25 | 0,14 | 0,87 | 4,2 | 22.679 |  |
| [M03](perguntas/M03.md) | mista | 1,00 | 1,00 | 1,00 | 0,83 | 0,64 | 0,90 | 1,00 | 0,28 | 0,19 | 0,89 | 6,0 | 24.158 |  |
| [M04](perguntas/M04.md) | mista | 1,00 | 1,00 | 0,50 | 1,00 | 0,64 | 1,00 | 1,00 | 0,34 | 0,18 | 0,93 | 7,0 | 24.407 |  |
| [M05](perguntas/M05.md) | mista | 1,00 | 0,50 | 1,00 | 0,80 | 0,50 | 1,00 | 0,67 | 0,43 | 0,27 | 0,89 | 5,8 | 24.266 |  |
| [M06](perguntas/M06.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,59 | 1,00 | 1,00 | 0,37 | 0,27 | 0,88 | 3,3 | 24.588 |  |
| [M07](perguntas/M07.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,94 | 0,93 | 1,00 | 0,39 | 0,26 | 0,95 | 3,7 | 23.825 |  |
| [M08](perguntas/M08.md) | mista | 1,00 | 1,00 | 1,00 | 0,80 | 0,64 | 0,86 | 1,00 | 0,25 | 0,09 | 0,86 | 6,0 | 22.908 |  |
| [M09](perguntas/M09.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,55 | 1,00 | 1,00 | 0,35 | 0,21 | 0,93 | 4,8 | 36.709 |  |
| [M10](perguntas/M10.md) | mista | 1,00 | 1,00 | 1,00 | 0,83 | 0,64 | 1,00 | 1,00 | 0,31 | 0,21 | 0,90 | 8,5 | 36.017 |  |
| [M11](perguntas/M11.md) | mista | 1,00 | 0,50 | 1,00 | 1,00 | 0,83 | 0,95 | 1,00 | 0,29 | 0,14 | 0,92 | 3,7 | 24.463 |  |

## Piores casos

- **Artigo essencial fora do top-10 da busca direta:** nenhum
- **Menor Faithfulness:** [M08](perguntas/M08.md) (0,86), [C04](perguntas/C04.md) (0,90), [M03](perguntas/M03.md) (0,90), [C01](perguntas/C01.md) (0,91), [M02](perguntas/M02.md) (0,92)
- **Menor Context Recall:** [M05](perguntas/M05.md) (0,80), [M08](perguntas/M08.md) (0,80), [M03](perguntas/M03.md) (0,83), [M10](perguntas/M10.md) (0,83), [C01](perguntas/C01.md) (1,00)
- **Menor acerto de valores:** [M05](perguntas/M05.md) (0,67), [C01](perguntas/C01.md) (1,00), [C04](perguntas/C04.md) (1,00), [L01](perguntas/L01.md) (1,00), [L02](perguntas/L02.md) (1,00)
- **Menor ROUGE-L F1 (ref. longa):** [S01](perguntas/S01.md) (0,23), [M08](perguntas/M08.md) (0,25), [M02](perguntas/M02.md) (0,25), [C01](perguntas/C01.md) (0,26), [M03](perguntas/M03.md) (0,28)
- **Menor cosseno (ref. longa):** [S01](perguntas/S01.md) (0,84), [L02](perguntas/L02.md) (0,85), [C01](perguntas/C01.md) (0,86), [M08](perguntas/M08.md) (0,86), [M02](perguntas/M02.md) (0,87)

## Limitações

- **Uma rodada só e sem controle de temperatura:** temperatura padrão da API (o código não envia temperatura), então o agente e o juiz podem dar respostas e notas um pouco diferentes se a avaliação for repetida. A busca direta (Hit/Recall/MRR) não usa LLM e é reprodutível.
- **Juiz diferente do agente:** juiz `anthropic/claude-haiku-5.5`, agente `deepseek/deepseek-v4.1-flash`. Isso reduz o viés de autoavaliação, mas as notas de rodadas com juízes diferentes não são diretamente comparáveis.
- **Poucas perguntas por tipo:** carne bovina e soja têm 2 perguntas cada; as médias desses tipos são instáveis.
- **Relevância anotada à mão:** os artigos essenciais/complementares do gabarito definem Hit, Recall e MRR.
- **Busca direta ≠ busca do agente:** Hit/Recall/MRR usam a pergunta original; o agente escreve o próprio texto de busca e escolhe o k (ver seção 3 de cada trilha).
- **ROUGE-L e BLEU medem palavras, não significado:** uma resposta correta com outra redação recebe nota baixa; por isso são complemento do juiz, não substituto.
- **Cosseno do e5-small tem faixa estreita e limite de 512 tokens:** textos sem relação também recebem notas altas (ver a linha de base) e respostas mais longas que o limite são cortadas. Serve para comparar perguntas e rodadas, não como nota absoluta. Números errados mudam pouco o cosseno: quem confere os valores é o acerto de valores.
- **Custo do juiz nesta rodada:** 194449 tokens de entrada e 70938 de saída (fora do bloco Custo, que mede só o sistema).
