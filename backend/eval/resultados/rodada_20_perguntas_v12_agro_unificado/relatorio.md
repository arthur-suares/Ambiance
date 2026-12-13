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
| Context Recall | 0,98 | 20 | fração das afirmações da referência presentes no contexto do agente (juiz) |
| Context Precision | 0,78 | 20 | itens úteis do contexto e se vieram primeiro (juiz) |
| Valor recuperado | 1,00 | 18 | fração dos números do gabarito presentes no contexto, no lugar certo (cadeia, escopo, métrica, entidade e ano) |
| Valor recuperado (critério solto) | 1,00 | 18 | número próximo em qualquer lugar do contexto (critério das rodadas anteriores) |

### Geração: a resposta está certa e apoiada no que foi buscado?

| Métrica | Valor | n | O que mede |
|---|---|---|---|
| Faithfulness | 0,91 | 20 | fração das afirmações da resposta sustentadas pelo contexto (juiz) |
| Acerto de valores | 0,94 | 18 | fração dos números do gabarito presentes na resposta, com a unidade |
| Acerto de valores (critério solto) | 0,94 | 18 | número próximo em qualquer lugar da resposta (critério das rodadas anteriores) |
| ROUGE-L F1 (ref. curta) | 0,32 | 20 | sobreposição de palavras em ordem com a referência curta |
| ROUGE-L F1 (ref. longa) | 0,34 | 20 | sobreposição de palavras em ordem com a referência longa |
| BLEU de corpus (ref. curta) | 0,13 | 20 | n-gramas (1 a 4) em comum, somados no grupo |
| BLEU de corpus (ref. longa) | 0,17 | 20 | n-gramas (1 a 4) em comum, somados no grupo |
| Cosseno (ref. curta) | 0,758 | 20 | semelhança de significado (embeddings) com a referência curta |
| Cosseno (ref. longa) | 0,885 | 20 | semelhança de significado (embeddings) com a referência longa |

### Custo: quanto custa responder?

| Métrica | Valor | n | O que mede |
|---|---|---|---|
| Latência média (s) | 4,3 | 20 | tempo do agente da pergunta à resposta final |
| Tokens médios por pergunta | 19.417 | 20 | entrada + saída do agente (soma de todos os turnos) |
| Tokens de entrada (média) | 19.076 | 20 |  |
| Tokens de saída (média) | 341 | 20 |  |
| Tokens de entrada lidos do cache (média) | 10.073 | 20 | parte da entrada servida pelo cache de prompt (já incluída na entrada) |

## Resultados por tipo de pergunta

| Tipo | n | Hit@5 | MRR | Recall@5 | Context Recall | Context Precision | Faithfulness | Acerto de valores | ROUGE-L F1 (longa) | Cosseno (longa) | BLEU corpus (longa) | Latência (s) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Lei | 5 | 1,00 | 1,00 | 0,80 | 1,00 | 1,00 | 1,00 | 1,00 | 0,43 | 0,91 | 0,20 | 1,4 |
| Carne bovina | 2 | — | — | — | 1,00 | 1,00 | 0,70 | 1,00 | 0,33 | 0,85 | 0,13 | 3,9 |
| Soja | 2 | — | — | — | 1,00 | 1,00 | 0,85 | 1,00 | 0,33 | 0,91 | 0,18 | 6,0 |
| Mista | 11 | 1,00 | 0,91 | 0,95 | 0,96 | 0,60 | 0,92 | 0,91 | 0,31 | 0,88 | 0,15 | 5,3 |
| **Geral** | 20 | 1,00 | 0,94 | 0,91 | 0,98 | 0,78 | 0,91 | 0,94 | 0,34 | 0,89 | 0,17 | 4,3 |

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
| curta | 0,22 | 0,69 | 0,32 | 0,13 | 0,13 | 0,758 |
| longa | 0,43 | 0,30 | 0,34 | 0,17 | 0,17 | 0,885 |

**Como ler o cosseno.** O e5-small dá notas altas até para textos sem relação, então o número só diz algo quando comparado com uma linha de base: o cosseno médio de cada resposta com as referências das outras perguntas.

| Referência | Cosseno com a referência da própria pergunta (média) | Cosseno com referências de outras perguntas (média) | Maior cosseno com outra pergunta | Diferença |
|---|---|---|---|---|
| curta | 0,758 | 0,521 | 0,793 | 0,237 |
| longa | 0,885 | 0,569 | 0,814 | 0,317 |

Respostas do agente cortadas no limite de 512 tokens do modelo: 0 de 20; referências longas cortadas: 0 de 20. O que passa do limite não entra no cosseno.

## Resultados por pergunta

Clique no ID para ver a trilha completa (cada etapa da pergunta).

| ID | Tipo | Hit@5 | MRR | Recall@5 | Ctx Recall | Ctx Precision | Faithfulness | Valores | ROUGE-L F1 (longa) | BLEU (longa) | Cosseno (longa) | Tempo (s) | Tokens | Erros |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| [L01](perguntas/L01.md) | lei | 1,00 | 1,00 | 0,50 | 1,00 | 1,00 | 1,00 | 1,00 | 0,32 | 0,10 | 0,90 | 1,1 | 2.785 |  |
| [L02](perguntas/L02.md) | lei | 1,00 | 1,00 | 0,50 | 1,00 | 1,00 | 1,00 | 1,00 | 0,28 | 0,07 | 0,84 | 1,2 | 2.561 |  |
| [L04](perguntas/L04.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 0,51 | 0,33 | 0,96 | 1,8 | 2.430 |  |
| [L06](perguntas/L06.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | — | 0,43 | 0,26 | 0,92 | 1,9 | 1.965 |  |
| [L07](perguntas/L07.md) | lei | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | 1,00 | — | 0,60 | 0,31 | 0,92 | 1,3 | 2.113 |  |
| [S01](perguntas/S01.md) | soja | — | — | — | 1,00 | 1,00 | 0,86 | 1,00 | 0,28 | 0,16 | 0,88 | 8,9 | 41.378 |  |
| [S05](perguntas/S05.md) | soja | — | — | — | 1,00 | 1,00 | 0,83 | 1,00 | 0,38 | 0,20 | 0,93 | 3,0 | 19.991 |  |
| [C01](perguntas/C01.md) | carne | — | — | — | 1,00 | 1,00 | 0,78 | 1,00 | 0,33 | 0,12 | 0,86 | 5,2 | 20.345 |  |
| [C04](perguntas/C04.md) | carne | — | — | — | 1,00 | 1,00 | 0,62 | 1,00 | 0,34 | 0,14 | 0,84 | 2,7 | 20.338 |  |
| [M01](perguntas/M01.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,55 | 0,94 | 1,00 | 0,33 | 0,13 | 0,90 | 5,9 | 24.653 |  |
| [M02](perguntas/M02.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,55 | 1,00 | 1,00 | 0,35 | 0,16 | 0,89 | 5,1 | 24.524 |  |
| [M03](perguntas/M03.md) | mista | 1,00 | 1,00 | 1,00 | 0,86 | 0,64 | 0,79 | 1,00 | 0,33 | 0,19 | 0,88 | 9,1 | 24.117 |  |
| [M04](perguntas/M04.md) | mista | 1,00 | 1,00 | 0,50 | 1,00 | 0,64 | 0,89 | 1,00 | 0,31 | 0,11 | 0,88 | 3,6 | 24.394 |  |
| [M05](perguntas/M05.md) | mista | 1,00 | 0,50 | 1,00 | 1,00 | 0,39 | 1,00 | 1,00 | 0,44 | 0,27 | 0,89 | 6,0 | 18.063 |  |
| [M06](perguntas/M06.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,70 | 1,00 | 1,00 | 0,23 | 0,07 | 0,89 | 4,9 | 24.775 |  |
| [M07](perguntas/M07.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,94 | 1,00 | 1,00 | 0,37 | 0,22 | 0,95 | 5,3 | 24.081 |  |
| [M08](perguntas/M08.md) | mista | 1,00 | 1,00 | 1,00 | 0,83 | 0,64 | 0,88 | 1,00 | 0,27 | 0,08 | 0,85 | 6,0 | 23.003 |  |
| [M09](perguntas/M09.md) | mista | 1,00 | 1,00 | 1,00 | 1,00 | 0,55 | 0,75 | 0,00 | 0,14 | 0,00 | 0,74 | 4,9 | 36.786 |  |
| [M10](perguntas/M10.md) | mista | 1,00 | 1,00 | 1,00 | 0,83 | 0,54 | 0,92 | 1,00 | 0,33 | 0,24 | 0,91 | 4,9 | 25.601 |  |
| [M11](perguntas/M11.md) | mista | 1,00 | 0,50 | 1,00 | 1,00 | 0,48 | 1,00 | 1,00 | 0,29 | 0,18 | 0,90 | 2,6 | 24.428 |  |

## Piores casos

- **Artigo essencial fora do top-10 da busca direta:** nenhum
- **Menor Faithfulness:** [C04](perguntas/C04.md) (0,62), [M09](perguntas/M09.md) (0,75), [C01](perguntas/C01.md) (0,78), [M03](perguntas/M03.md) (0,79), [S05](perguntas/S05.md) (0,83)
- **Menor Context Recall:** [M08](perguntas/M08.md) (0,83), [M10](perguntas/M10.md) (0,83), [M03](perguntas/M03.md) (0,86), [C01](perguntas/C01.md) (1,00), [C04](perguntas/C04.md) (1,00)
- **Menor acerto de valores:** [M09](perguntas/M09.md) (0,00), [C01](perguntas/C01.md) (1,00), [C04](perguntas/C04.md) (1,00), [L01](perguntas/L01.md) (1,00), [L02](perguntas/L02.md) (1,00)
- **Menor ROUGE-L F1 (ref. longa):** [M09](perguntas/M09.md) (0,14), [M06](perguntas/M06.md) (0,23), [M08](perguntas/M08.md) (0,27), [S01](perguntas/S01.md) (0,28), [L02](perguntas/L02.md) (0,28)
- **Menor cosseno (ref. longa):** [M09](perguntas/M09.md) (0,74), [C04](perguntas/C04.md) (0,84), [L02](perguntas/L02.md) (0,84), [M08](perguntas/M08.md) (0,85), [C01](perguntas/C01.md) (0,86)

## Limitações

- **Uma rodada só e sem controle de temperatura:** temperatura padrão da API (o código não envia temperatura), então o agente e o juiz podem dar respostas e notas um pouco diferentes se a avaliação for repetida. A busca direta (Hit/Recall/MRR) não usa LLM e é reprodutível.
- **Juiz diferente do agente:** juiz `anthropic/claude-haiku-5.5`, agente `deepseek/deepseek-v4.1-flash`. Isso reduz o viés de autoavaliação, mas as notas de rodadas com juízes diferentes não são diretamente comparáveis.
- **Poucas perguntas por tipo:** carne bovina e soja têm 2 perguntas cada; as médias desses tipos são instáveis.
- **Relevância anotada à mão:** os artigos essenciais/complementares do gabarito definem Hit, Recall e MRR.
- **Busca direta ≠ busca do agente:** Hit/Recall/MRR usam a pergunta original; o agente escreve o próprio texto de busca e escolhe o k (ver seção 3 de cada trilha).
- **ROUGE-L e BLEU medem palavras, não significado:** uma resposta correta com outra redação recebe nota baixa; por isso são complemento do juiz, não substituto.
- **Cosseno do e5-small tem faixa estreita e limite de 512 tokens:** textos sem relação também recebem notas altas (ver a linha de base) e respostas mais longas que o limite são cortadas. Serve para comparar perguntas e rodadas, não como nota absoluta. Números errados mudam pouco o cosseno: quem confere os valores é o acerto de valores.
- **Custo do juiz nesta rodada:** 208908 tokens de entrada e 68462 de saída (fora do bloco Custo, que mede só o sistema).
