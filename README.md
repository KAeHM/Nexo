# Nexo

Nexo é um board local para organizar projetos, grupos e tarefas. Cada grupo tem seu próprio fluxo. A central do projeto reúne tickets, pendências e métricas. Os cards aceitam Markdown e imagens e podem ser vinculados a chats do Codex Desktop.

## Instalar no Mac

Escolha o pacote para o seu Mac em **[Releases](https://github.com/KAeHM/Nexo/releases)**. Em **Sobre Este Mac**, “Chip Apple” corresponde a `arm64` e “Processador Intel” a `x64`. Extraia o ZIP e coloque **Nexo.app** em **Aplicativos** antes de conectar o MCP. Os pacotes desta versão têm assinatura ad hoc. Em Macs gerenciados que exigem Developer ID e notarização, peça à TI a distribuição pelo canal aprovado.

Para executar a partir do código em macOS ou Windows, use uma versão LTS do Node.js 24 com npm e rode na pasta do repositório:

```sh
npm ci
npm test
npm start
```

O primeiro acesso cria um projeto fictício. Use **+** na sidebar para criar seu projeto e escolher uma pasta local. O app salva o board em `~/Library/Application Support/Nexo/workspace.sqlite` no Mac e em `%LOCALAPPDATA%/Nexo/workspace.sqlite` no Windows. A variável `NEXO_DB` permite escolher um arquivo diferente. Cada instalação começa com seu próprio banco.

## Usar o Codex Desktop

1. Instale e autentique o Codex Desktop conforme a política do computador. Git é necessário para grupos com worktrees.
2. Em **Codex** no rodapé da sidebar, escolha **Conectar MCP ao Codex**. Essa ação cadastra o servidor local `nexo` via **stdio**. Ele recebe chamadas pelo processo iniciado pelo Codex. A integração dispensa um serviço HTTP.
3. Abra um novo chat. Peça: “Consulte o workspace no Nexo e mostre os projetos que posso usar”. Para um ticket, consulte `card_context` antes de editar. Registre resultados com `record_activity`.
4. **Configurar contexto automático** adiciona um hook opcional de início de sessão. O chat e o board também podem ser usados sem o hook. O chat vinculado é aberto com **Abrir no Codex**. A execução automática de uma etapa depende do suporte da versão instalada do Codex à fila de chats.

### No Codex Enterprise

O administrador pode permitir servidores MCP específicos pelo executável e seus argumentos (stdio) ou pela URL (HTTP). Uma lista gerenciada vazia desativa todos os servidores MCP. Executar no próprio Mac continua sujeito a essa política. A TI pode revisar a saída de `codex mcp get nexo --json` e aprovar a invocação específica. No pacote instalado em Aplicativos, o executável é `/Applications/Nexo.app/Contents/MacOS/Nexo` e o argumento é `/Applications/Nexo.app/Contents/Resources/app/mcp.cjs`. O app usa `ELECTRON_RUN_AS_NODE=1` e `NEXO_DB` para abrir o banco correto. [MCP no Codex](https://developers.openai.com/codex/mcp) · [Configuração gerenciada](https://developers.openai.com/codex/enterprise/managed-configuration)

Se a empresa permitir colar o conteúdo dos tickets no chat, abra **Card → Contexto → Copiar prompt**. Revise o texto antes de enviá-lo ao Codex corporativo. O prompt inclui projeto, grupo, etapa, descrição, critérios e pendência. A resposta traz um resumo para você registrar no card. Para trabalhar inteiramente nesse modo, desmarque **Iniciar o Codex ao entrar** nas etapas do grupo e atualize os cards pela interface.

O banco fica no computador. Ao abrir uma tarefa no Codex, o Nexo fornece ao chat o contexto do ticket e seus anexos. Colar um prompt também compartilha o texto com o serviço de IA usado pela empresa.

## Usar o board

Clique com o botão direito em um projeto, grupo, etapa ou tarefa para abrir suas ações. Na lista geral e no quadro, **Mover para** oferece as etapas do grupo da tarefa. No teclado, use **Shift + F10** no item em foco, as setas para navegar e **Esc** para fechar.

- Use o botão **+** em **Projetos** para criar um projeto e vincular sua pasta. Na central do projeto, o ícone **Adicionar grupo** abre a configuração de instruções, etapas e modo de execução.
- Clique no projeto para ver as pendências marcadas para você, as revisões e as falhas do Codex, os tickets em aberto e os concluídos. Cada indicador de contagem abre sua lista. Em **Grupos**, clique em uma etapa para ver os tickets daquela etapa ou no nome do grupo para abrir seu fluxo.
- O gráfico mostra os tickets criados e concluídos em 7, 30 ou 90 dias. Um ticket que foi reaberto e concluído novamente conta uma vez no período, na última conclusão. O tempo de realização é a mediana do intervalo entre a primeira entrada registrada em andamento e o fim desse ciclo. O painel indica quantos tickets têm as duas datas. As tarefas antigas entram no cálculo quando seu histórico permite recuperar esses marcos.
- Crie a tarefa com **Nova tarefa** ou com a tecla **C**. Em **Etiquetas**, busque e marque quantas precisar ou digite um novo nome para criar uma. Os seletores aceitam busca, setas, Enter e Esc. **Expandir editor** aumenta o espaço vertical. **Ctrl + Enter** salva e o switch **Criar outra** abre um novo ticket. **Ctrl K** busca tarefas no workspace.
- Marque **Pendência para mim** na criação, no detalhe ou pela bandeira do card no quadro. A lista **Precisa de mim** mostra somente tarefas com a bandeira ativa. Ao marcar ou desmarcar, a lista e o contador se atualizam imediatamente. O Codex consulta a marcação atual em `card_context` e a recebe no envio de cada etapa. Desmarque quando resolver a pendência. A aba **Atividade** reúne as movimentações, os registros do Codex e os comentários de versões anteriores em um histórico de leitura. **Voltar** recupera a visualização de origem.
- Em **Todas as tarefas**, você pode consultar a lista do workspace. Abra um grupo para mover seus cards entre as etapas do quadro. No ícone **Configurar** ao lado do nome do grupo, edite o nome, as instruções e o ambiente. Em **Fluxo de etapas**, abra **Etapas do fluxo** no canto superior direito. No painel lateral, selecione ou adicione uma etapa. Arraste pela alça para reordenar ou use Alt + ↑/↓ com a etapa em foco. Cada linha tem uma lixeira e um indicador de categoria. Clique no indicador para alterar a classificação usada nas métricas. O switch **Iniciar o Codex ao entrar** vale para a etapa selecionada. Confirme em **Salvar alterações**. Os editores de projeto, grupo e etapa seguem o formato de **Nova tarefa**, com nome, instruções, propriedades e ação de salvar no rodapé. O cabeçalho da etapa permite voltar ao grupo mantendo o rascunho. Use **Expandir editor** para ganhar espaço ao escrever.
- **Abrir no Codex** abre a conversa do ticket no Codex Desktop. No primeiro clique, o Nexo prepara a conversa com o contexto do projeto, do grupo e da etapa. Os próximos cliques retomam o mesmo chat. O Codex precisa estar instalado e autenticado. Os exemplos usam uma pasta local de teste. Os projetos de desenvolvimento usam a worktree do ticket.
- Enquanto aberto, o Nexo consulta o histórico local do chat vinculado periodicamente e recupera, inclusive após reabrir, as alterações de arquivos disponíveis e um resumo de cada rodada. Com o MCP conectado, o chat também pode publicar marcos, testes ou bloqueios durante o trabalho com `record_activity`.
- Cada grupo escolhe as etapas que iniciam uma rodada do Codex. O modelo de desenvolvimento inicia em **In Design**, com uma branch e uma worktree próprias. O modelo de investigação usa o sandbox de leitura. O modelo geral inicia em **Em andamento**. Tarefas de exemplo podem ser movidas livremente. Use **Duplicar como tarefa real** para executar uma delas.
- PR, QA e produção são etapas de acompanhamento nesta versão. Execuções de CI, resultados de QA e releases ainda precisam ser registrados pelo fluxo do projeto. O isolamento implementado é de worktree e sandbox. Um ambiente Docker depende da configuração do projeto.

## Arquivar e excluir

Clique com o botão direito no projeto, grupo ou card e escolha **Arquivar**. Em **Arquivados**, restaure o item ou exclua-o permanentemente. Arquivar um projeto recolhe seus grupos e tarefas. Arquivar um grupo recolhe seu fluxo e suas tarefas. Para restaurar um grupo, o projeto precisa existir e estar ativo. Para restaurar um card, o grupo também precisa estar ativo. Ao restaurar o item pai, os descendentes arquivados individualmente mantêm seus próprios prazos. A exclusão permanente do item pai inclui seus descendentes e as imagens armazenadas nas tarefas.

A exclusão automática ocorre após 30 dias. Se o Nexo estiver fechado, a limpeza ocorre no próximo acesso do aplicativo ou de seu MCP. Na exclusão manual, o switch **Excluir também o chat vinculado no Codex** começa desligado. Em um projeto, a opção inclui os chats vinculados às suas tarefas. A inclusão de chats vale somente para aquela confirmação. O projeto na barra lateral do Codex e a pasta local são mantidos.

Na descrição e nos critérios de aceite, digite **/** para inserir títulos, listas, citações, código ou imagens. Continue digitando para filtrar os comandos. Use as setas e **Enter** para escolher ou **Esc** para continuar escrevendo. A formatação aparece durante a edição e o Nexo salva o conteúdo em Markdown para o Codex. Cole imagens com **Ctrl + V**, arraste um arquivo até o texto ou escolha **/imagem**. Cada tarefa aceita até oito imagens PNG, JPEG, GIF ou WebP, com até 8 MB por imagem e 20 MB no total. Ao abrir a tarefa, clique na imagem para ampliá-la.

Ao criar o chat do card ou enfileirar uma etapa, o Nexo envia os anexos atuais ao Codex. A aba **Atividade** exibe a resposta formatada e as imagens que a conversa vinculada disponibiliza. Imagens locais referenciadas no projeto e na worktree são copiadas para o banco. Imagens HTTPS em Markdown carregam da origem. Nos chats com o MCP, use `images` em `save_card` ou `record_activity` para anexar imagens e `read_card_image` para consultar um anexo pelo ID.

Ao entrar em uma etapa automática, o Nexo enfileira o pedido e aciona o Codex Desktop. O ícone do Codex abre o chat vinculado, inclusive durante a rodada. Responda a perguntas, revise aprovações e interrompa a execução dentro desse chat. A lista, o quadro e o detalhe do card mostram o estado observado. Quando o histórico contém uma rodada aberta sem confirmação de encerramento, o Nexo indica **Rodada em aberto**. Uma resposta final com pergunta aparece no detalhe do card.

Nos grupos com **Pasta do projeto · permissões do Codex** ou **Worktree Git isolada**, um chat novo usa o perfil local selecionado no Codex Desktop. Com **Acesso completo**, consultas e comandos de terminal seguem a política nativa desse perfil. O modo **Somente leitura** continua disponível para investigações. A fila usa as permissões da conversa vinculada nas rodadas seguintes.

Na aba **Atividade**, os eventos aparecem do mais recente ao mais antigo, agrupados por dia e origem. Na visão geral, o horário de cada evento de tarefa abre o registro correspondente no card.

Ao marcar **Pendência para mim**, descreva o que cabe ao usuário. A ação aparece no detalhe da tarefa, no quadro, na central e em **Precisa de mim**. Pelo MCP, use `save_card` com `needsUserAction` e `pendingAction`. Quando a verificação terminar, o chat pode mover o card durante a rodada para uma etapa de conclusão sem início automático. A movimentação manual exigida por uma etapa de publicação continua a cargo do usuário.


## Desenvolvimento

O editor está em `editor/`. O app inclui os bundles e os avisos de licença de terceiros em `ui/vendor/` e a licença da fonte Inter em `ui/Inter-LICENSE.txt`. A compilação nativa do macOS usa `npm run package:mac`. Os testes de MCP e interface rodam com dados temporários.
