# Ilha 3D do Ambiance — plano de produção

## Objetivo

Transformar a maquete da landing page em uma exploração curta, bonita e compreensível da cadeia agroambiental. O jogador atravessa uma ilha contínua, conhece seis regiões distintas, interfere em processos visíveis no mundo e chega ao Hub com uma leitura de como floresta, desmatamento, produção, emissões e exportação se relacionam. Cada missão deve ter uma ação física, uma decisão e uma consequência observável. A experiência também precisa funcionar para quem só quer olhar a maquete e seguir para o produto.

Este documento planeja a implementação. As coordenadas e medidas abaixo são alvos de layout para bloquear o cenário e testar a navegação. A versão atual usa unidades de cena aproximadamente equivalentes a metros, mas mistura descrições de quilômetros com distâncias locais. O mapa e a linguagem da interface devem adotar uma escala consistente antes da expansão.

## Diagnóstico da versão atual

| Sistema | Estado observado no código | Consequência |
| --- | --- | --- |
| Mundo | Uma malha de terreno, trilhas calculadas e biomas centrados nos seis `HOTSPOTS` em `maquete.js` | O relevo e a costa são contínuos, mas quase todas as atividades ficam concentradas em torno de um único ponto de cada região. |
| Desmatamento | Cinco focos em torno de `(-26, 18)`, árvores mortas e dois trabalhadores que patrulham a clareira | O fogo ocupa uma clareira pequena. Falta a progressão entre floresta íntegra, borda recém-aberta e área afetada. |
| Emissões | Três colunas em torno de `(24, -22)` e sete marcadores em círculo de raio `4,8` | O cenário representa três fontes diferentes como uma única instalação. A missão termina por seleção de opções e alvos. |
| Floresta | Árvores densas no noroeste, seis pontos de plantio, cervos e raposas | O volume de árvores existe, mas falta estrutura de trilhas, sub-bosque, clareiras legíveis e trabalho de campo. |
| Pecuária | Porteira, quatro vacas conduzidas com corda e um círculo de destino | A condução já existe. O piquete precisa mostrar pasto em descanso, água, cerca e consequências do manejo. |
| Porto | Seis caixas com manifesto e uma escolha entre embarcar e reter | As escolhas têm sentido, mas faltam percurso físico, inspeção e retorno visual do destino da carga. |
| Hub | Cinco cristais com sequência de memória | Funciona como jogo de memória. Ainda conecta pouco as ações das outras áreas à análise ambiental. |
| Movimento e arte | Explorer com poses calculadas no esqueleto, cavalo com clipes próprios, malhas locais com estilos variados e colisões simples | A caminhada pode parecer rígida. Proporções, pé no solo, obstáculos, câmera e leitura de silhuetas precisam de uma mesma referência. |

## Direção de experiência e escala

**Percurso previsto.** O Hub apresenta a ilha. A floresta mostra o estado preservado. A borda desmatada revela o conflito. A fazenda mostra o uso produtivo. A estação ambiental mede impactos. O porto fecha a cadeia. O jogador pode escolher a ordem e retornar às áreas. Um tour guiado oferece essa sequência a quem prefere uma visita curta.

**Padrão de proporção.** Explorer com aproximadamente `1,7 m`. Porteira com `1,2 a 1,5 m`, vaca na cernelha com cerca de `1,3 a 1,5 m`, cavalo na cernelha com cerca de `1,5 a 1,7 m`, casa térrea com paredes de `2,8 a 3,2 m`, celeiro com paredes de `4 a 5 m` e árvores de `5 a 12 m` conforme espécie. O cais, silos, rochas e ferramentas entram na mesma tabela de referência. Medir caixas delimitadoras dos modelos antes da importação. Ajustar comprimento e largura além da altura, pois alguns arquivos atuais têm proporções incomuns.

**Expansão proposta.** Reservar manchas de pelo menos `45 × 35 m` para a clareira e `55 × 40 m` para o complexo de emissões. A floresta deve ter uma travessia de `60 a 90 m` com pelo menos duas rotas. O porto deve conter pátio, controle de carga e cais com espaço para caminhar entre eles. A expansão deve deslocar a costa, realocar marcadores e NPCs, redesenhar trilhas, posicionar pontos de teleporte em solo seguro e atualizar minimapa, câmera de tour e cercas. Não aumentar apenas a malha do chão, pois isso criaria vazios e distâncias artificiais.

**Três distâncias distintas.** Usar metros de cena no minimapa e na interação. Mostrar dados territoriais reais somente nos painéis informativos do Ambiance, acompanhados da fonte e do ano. Remover afirmações da maquete como “3–4 km entre biomas” quando a travessia no jogo não representar essa distância.

**Linguagem visual.** Low poly de proporções coerentes, materiais com variação sutil de cor, silhuetas fáceis de reconhecer e efeitos de luz controlados. O fogo deve ocupar matéria orgânica identificável. O CO₂ equivalente deve ser explicado pela interface e pelas fontes, enquanto o cenário mostra emissões ou indicadores de medição sem tratar todos os gases como fumaça visível.

## Projeto das seis regiões

### 1. Floresta e cabeceira do rio

Criar três camadas perceptíveis. Na entrada, árvores espaçadas e luz filtrada orientam o jogador. No interior, copas mais densas, troncos de diferentes idades, raízes, pedras, folhas e sub-bosque diminuem a visibilidade sem fechar a trilha. Na cabeceira, água, vegetação ribeirinha e uma clareira de recuperação conectam a missão à bacia do rio. Marcar bifurcações com sinais ambientais discretos e manter corredores para o cavalo. Animais surgem nos seus habitats e fogem ou recuam quando abordados rapidamente.

**Missão “Restaurar a nascente”.** Inspecionar três parcelas com diferenças de solo e umidade, escolher mudas adequadas, limpar apenas resíduos presentes nas parcelas e plantar com ferramenta e animação. Proteger duas mudas com cobertura morta. A decisão errada devolve um motivo claro e permite corrigir. Árvores plantadas crescem gradualmente durante a visita e permanecem na sessão. Uma observação opcional de cervo, raposa ou ave preenche o diário de campo. O resultado altera a aparência da margem e registra as espécies escolhidas.

### 2. Frente de desmatamento

Ampliar a região em três faixas. A floresta intacta serve de referência visual. A borda tem troncos cortados, marcas de máquinas, solo exposto e vegetação estressada. A clareira possui material inflamável, dois ou três focos de diferentes intensidades, abrigo de brigada, reservatório de água e rotas alternativas de aproximação. O vento e a propagação devem ser legíveis por fumaça e vegetação, com intensidade moderada para manter a visão. NPCs podem ser avistados e registrados, sem exigir combate.

**Missão “Conter e documentar”.** Primeiro identificar um alerta com binóculo, placa ou mapa de satélite. Depois fotografar evidências, marcar trabalhadores ou equipamentos e acionar a brigada. Extinguir focos com tanque limitado, linha de visão e alcance da ferramenta. Criar um aceiro curto ou retirar material combustível em pontos definidos. O fogo cresce de forma previsível se a origem do risco permanecer, e o jogador pode reabastecer sem limite punitivo. Concluir ao proteger a borda da mata e registrar as evidências. A coloração do solo, partículas e áudio mudam após a contenção. O jogo não confunde registro de suspeita com constatação legal.

**Câmera.** Oferecer primeira pessoa ao entrar na ocorrência, com braços, tanque e ferramenta alinhados à mira. Manter a troca por `V` e uma opção de completar em terceira pessoa. Ajustar altura da câmera, oclusão da vegetação e alcance da água antes de calibrar a dificuldade.

### 3. Fazenda, lavoura e pastos

Organizar a área como uma propriedade legível. Casa funcional na entrada, celeiro e ferramentas em um pátio, canteiros separados por caminhos, fonte de água e ao menos dois piquetes cercados. Vacas permanecem próximas ao rebanho. O cavalo espera num ponto com espaço para montar e desmontar. Remover elementos que pareçam de outra região ou que estejam presos ao terreno por escala incorreta.

**Missão “Rotacionar o rebanho”.** Verificar o estado dos dois pastos, abrir a porteira, aproximar-se de uma vaca, prender a corda e conduzir pelo vão. A vaca acompanha mantendo distância, contorna cercas e interrompe o avanço se o jogador correr demais ou a corda atravessar um obstáculo. Soltar o animal no piquete marcado, fechar a porteira e conferir água e alimentação. Progresso baseado em cada animal que atravessou o vão e permaneceu dentro do piquete. Permitir recuperar vaca presa e retomar a corda. Mostrar o pasto original em descanso após a conclusão.

**Interações opcionais.** Colher e replantar milho e abóboras, verificar bebedouro, examinar cerca e conversar com o trabalhador. A colheita deve ter modelo, animação, feedback e tempo de replantio coerentes. Esses gestos não substituem os objetivos da missão principal.

### 4. Emissões e monitoramento ambiental

Criar um pequeno percurso entre três fontes com cenários próprios. O setor de transporte contém depósito, veículos e medidor. O setor agropecuário liga o rebanho a práticas de manejo e tratamento de resíduos. O setor de uso da terra mostra uma parcela preservada e outra convertida, com instrumentos de observação. Um observatório central compara as leituras. Caminhos, vegetação e relevo separam os setores em vez de dispor marcadores ao redor de três colunas.

**Missão “Construir o diagnóstico”.** Coletar uma leitura por fonte, examinar a origem da estimativa e escolher uma intervenção possível em cada setor. Energia do transporte, manejo do rebanho e preservação ou restauração da vegetação são decisões distintas. O painel compara um índice ilustrativo antes e depois de cada intervenção, com unidade e rótulo explícito. Não apresentar redução percentual como dado científico real sem base no produto. Fechar a missão quando o jogador ligar as três leituras ao observatório e explicar qual fonte corresponde a qual ação. A conclusão revela no céu um traçado discreto conectando as áreas.

**Visualização.** Emissões de veículos podem ter escape visível. Metano e CO₂ equivalentes devem aparecer como instrumentos, partículas abstratas ou gráficos rotulados. Substituir o plume genérico por sinais vinculados à fonte. Evitar a fantasia de “clicar em CO₂ para neutralizar” no texto e na mecânica.

### 5. Porto e rastreabilidade

Dividir o porto em pátio de recebimento, balança e mesa de inspeção, armazém, guindaste e cais. Carga deve caber sob o guindaste e sobre veículos. Trilhas de circulação separam pedestres e operação. A embarcação precisa de posição de atracação coerente com o cais, embarque visível e saída após o despacho.

**Missão “Auditar o lote”.** Receber seis lotes, localizar etiqueta e manifesto, comparar origem, documentação e trajeto e então embarcar ou reter. Duas caixas com problemas diferentes exigem leitura, não cor evidente. Animar o deslocamento até retenção ou navio. Um erro exige revisão dos dados e pode ser corrigido. Ao final, mostrar um resumo curto das decisões e a rota da carga liberada. Materiais do mundo não substituem dados reais do módulo de rastreabilidade.

### 6. Hub e síntese

O Hub é uma central de leitura da ilha com mapa, displays de cada região e entrada para o produto. Antes de completar missões, displays trazem exemplos. Depois, exibem os efeitos visíveis das ações feitas na sessão. Bob pode apontar relações causais entre as regiões sem repetir a descrição de cada local.

**Missão “Conectar as evidências”.** Receber três ou quatro evidências reunidas na ilha e colocá-las na cadeia correta. Uma etapa de sincronização por sinais pode permanecer como momento final breve. O feedback explica os vínculos entre mudança do uso da terra, produção, emissões e exportação. O convite ao globo abre o módulo correspondente com pergunta contextual, sem obrigar a completar o jogo para usar a aplicação.

## Sistemas comuns necessários

1. **Mapa e navegação.** Definir uma fonte única para dimensões, posições, rotas, colisões, teleporte e minimapa. Usar polígonos ou áreas de navegação para o cavalo, NPCs e vacas. Validar a ligação entre todos os pontos principais e as duas margens do rio. Água funda impede travessia, salvo pontes e vaus rasos sinalizados.
2. **Interação.** Uma tecla ou botão, mira com destaque discreto, nome da ação, alcance consistente e feedback por som, animação e texto curto. Clique, `E`, toque e controle devem acionar a mesma operação. Diálogos e alvos têm prioridade clara para evitar que o mesmo toque abra um cartão ou mova o personagem.
3. **Estado das missões.** Separar estado transitório da apresentação. Guardar progresso, decisões, objetos alterados e selos na sessão, com opção de reiniciar a missão. Saída, teleporte, troca de câmera e recarga devem ter comportamento definido. Não criar novo modelo completo a cada abertura de missão se a região já existir no mundo.
4. **Personagem e cavalo.** Buscar ou produzir clipes compatíveis com o esqueleto do Explorer. Mapear idle, início de caminhada, marcha, corrida, parada, giro, salto, interação, ferramenta e montar. Misturar transições e sincronizar passos com deslocamento e terreno. Testar contato do pé, subida, declive, colisão, cavalo e primeira pessoa. O Mixamo é uma possibilidade após confirmar licença, formato, esqueleto e retarget. A animação atual calculada por código serve como referência de funcionalidade.
5. **HUD.** Em exploração, manter minimapa pequeno, objetivo ativo e dica de interação. Durante missão, mostrar etapa atual, recurso usado, progresso e saída. Colocar diálogo fora da área de mira e não sobrepor minimapa, ferramentas ou botões em telas menores. Permitir reduzir movimento, sombras e partículas.
6. **Arte e som.** Um guia com escala, paleta por região, densidade de detalhes, clima e distância de leitura. Áudio espacial de mata, vento, fazenda e porto, com volumes controlados e opção de silenciar. Shaders e partículas têm versões leves. Cada recurso baixado terá URL, autor, licença, termos de atribuição e teste de importação antes de entrar no build.
7. **Desempenho.** Agrupar vegetação estática por instância, carregar as regiões por proximidade, usar níveis de detalhe, limitar luzes com sombra e partículas, evitar criação por quadro e medir tempo de frame nas câmeras panorâmica e próxima. Priorizar uma cena legível com estabilidade no computador comum e no celular suportado.

## Sequência de implementação

| Etapa | Entrega observável | Critério de aprovação |
| --- | --- | --- |
| 0. Referências e protótipo de escala | Guia visual, planilha de medidas, lista de assets e mapa de regiões com rotas | Explorer, vaca, cavalo, casa, árvore e guindaste fotografados lado a lado em escala. Licenças verificadas. |
| 1. Território e navegação | Novo layout da ilha, expansão da clareira e da estação, caminhos, água, pontes, colisões, minimapa | Caminho contínuo a pé entre os seis pontos e percurso a cavalo onde indicado. Nenhum teleporte nasce dentro de um obstáculo. |
| 2. Controle e linguagem visual | Animação do Explorer, câmera, ferramentas, materiais, vegetação, iluminação e HUD | Caminhada e giro naturais, braços alinhados na primeira pessoa, leitura do cenário de dia e à noite, HUD legível no desktop e no celular. |
| 3. Clareira e emissões | Regiões expandidas com seus objetivos, efeitos e estados finais | Jogador atravessa cada região, toma decisões distintas e percebe o resultado no mundo. Tutorial de cada missão sem travar a exploração. |
| 4. Floresta e fazenda | Restauração, fauna, plantio, dois pastos e condução com corda | Plantas persistem na sessão. Vacas cruzam a porteira, contornam obstáculos e não contam se estiverem fora do piquete. |
| 5. Porto e Hub | Inspeção de cargas, destino físico, síntese e ligação contextual ao globo | Cada caixa tem rastro verificável e correção de erro. Hub reflete decisões tomadas nas outras regiões. |
| 6. Polimento | Som, microinterações, controles alternativos, otimização e captura de demonstração | Todas as seis missões concluídas numa sessão completa. Nenhum travamento ou bloqueio de percurso nos cenários de teste. |

## Verificações antes de dar a ilha por pronta

- Capturar panorama e câmera próxima de cada região em três horários, além da vista a cavalo e em primeira pessoa. Comparar silhuetas e escala com o Explorer.
- Percorrer as seis missões do começo ao fim com teclado e mouse. Repetir por toque nos controles disponibilizados. Pausar, sair, reiniciar e trocar de região em cada uma.
- Testar cada interação no limite do alcance, atrás de cerca ou parede, com câmera obstruída e durante animação. O jogador deve receber uma resposta compreensível.
- Verificar movimento, colisão e câmera nos dois vaus, pontes, cais, floresta densa, declives, porteira fechada, porta aberta e junto aos animais.
- Comparar tempo de frame e uso de memória no panorama, na floresta e na clareira com todos os efeitos ligados. Inspecionar erros de WebGL e downloads com rede lenta.
- Revisar ortografia, conteúdo ambiental, atribuição dos assets e a transição da landing para os módulos reais do Ambiance.

## Ordem de trabalho imediata

Começar pelo bloqueio de escala e rotas das duas áreas pequenas. Em seguida, fechar a experiência de caminhar e interagir. Só então produzir detalhes, efeitos e missões expandidas. Isso evita decorar um terreno que precisará ser deslocado quando a clareira e o observatório crescerem.
