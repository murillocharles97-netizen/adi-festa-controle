# VECONI — Campanhas e Loja Online

Base da auditoria `2337ad7`, branch local `codex/auditoria-campanhas-loja`. Diagnóstico e proposta para coordenação com a Loja Online. A autenticação do consumidor pertence à frente do Claude.

## O que já existe

| Área | Implementação comprovada |
|---|---|
| Campanhas | Compre e ganhe por quantidade, Programa de pontos por valor ou unidade, Leve mais e pague menos por faixas, Volte e ganhe por quantidade/compra com opção de limite diário, e Monte um combo. Há filtros de produtos, variantes e categorias, prioridade e regras de combinação de benefícios. |
| Público e prazo | Todos os clientes ativos, seleção de clientes e segmentos do CRM. Ao salvar um segmento, a interface registra um retrato dos participantes. Também existem formatos legados de segmento. A campanha pode ser agendada, ativa, pausada ou encerrada. O período usa o calendário de São Paulo. |
| Pontuação | Por valor, considera o subtotal líquido dos itens elegíveis e arredonda para baixo conforme a regra. Exemplo: a R$ 1 = 1 ponto, R$ 24,99 elegíveis dão 24 pontos. Por unidade, usa quantidade × pontos configurados. Venda identificada à vista gera efeito confirmado após aceitação da operação. Em Fiado, o efeito fica pendente até uma alocação quitar a venda. |
| Saldo e extrato | `campaignProgress` é a projeção por campanha e cliente dentro da empresa. `campaignEvents` registra ganho, confirmação, consumo, reversão e expiração com IDs estáveis. A aba Campanhas mostra saldo disponível e pendente, participantes, extrato, resgates e indicadores. Existe `ledgerBaseline` para legados. A expiração opcional parte da data original do ganho, preservada na quitação. O motor aplica a expiração em operações como venda e resgate. |
| Recompensa e resgate interno | A configuração já comporta produto, variante, quantidade e custo em pontos, além de outros tipos de recompensa. O resgate de produto no motor usa o cadastro existente e pode produzir uma saída de estoque, uma entrada de consumo no extrato e um registro em `campaignRedemptions`. O fluxo operacional usa o mesmo motor no navegador e no servidor. |
| Descontos | Faixas de quantidade e combos já alteram preços no checkout seguindo as regras atuais. O desconto individual tem política monetária própria e restrições com promoções e pedidos online. É possível pontuar sobre o que foi efetivamente registrado em reais sem ativar novos descontos na vitrine. |
| Cancelamento | Desfazer possui transições de reversão e validações de prazo, última venda e escopo. Venda cujos pontos já foram consumidos pode exigir revisão. A resolução administrativa demonstrada localmente ainda precisa de paridade com o replay do servidor. O cancelamento canônico do Histórico bloqueia venda com efeito de campanha. Trocas e devoluções parciais precisam de teste e política de reversão de pontos antes de entrar no fluxo. |
| Permissões | O gravador verifica empresa, geração, permissões e escopo dos documentos envolvidos. Gerenciar campanhas exige a permissão existente de relatórios e o plano aplicável. Resgate operacional exige `sales.create`. As coleções internas continuam sob a política operacional. Não há autorização de consumidor para ler ou editar esses registros diretamente. |

Referências de código. [Motor e projeção](../../js/campaign-engine-v2.js#L397), [participação e retrato de segmento](../../js/campanhas.js#L145), [extrato do lojista](../../js/campanhas-ui.js#L484), [recebimentos](../../js/fiados.js#L159), [validação no servidor](../../functions/src/services/operational-engagement-validation.js#L21), [cancelamento no Histórico](../../functions/src/services/sale-cancellation-service.js#L41).

## Reaproveitamento e limites

Há dados suficientes para usar o saldo existente **quando a origem e o escopo forem comprovados**. A fonte oficial continua sendo campanhas, eventos, projeção e resgates da VECONI. A leitura deve sair do servidor com o `clientId` resolvido pela identidade autenticada e a campanha explicitamente elegível. Saldos de Fiado, créditos, caches e projeções de checkout restrito têm propósitos diferentes.

O replay operacional valida os efeitos de campanha apresentados pelo pacote. Ele não garante sozinho que todo canal tenha emitido todos os efeitos esperados. A avaliação do piloto deve comparar venda à vista, venda online paga, Fiado parcial e quitação com alocação, crediário, venda offline e retorno à rede. O limite atual de replay é de 300 documentos por coleção e cliente consultado. Saldo legado incompleto, segmento sem prova autoritativa ou histórico acima do limite devem retornar revisão. A leitura móvel de checkout já usa projeções e recortes. O contrato público deve paginar o extrato e validar o saldo sem supor que uma página representa o conjunto todo.

O portal legado identifica por telefone em catálogos antigos. Esse caminho é desabilitado em lojas vinculadas e não serve de prova de titularidade. Há tipos e coleções legadas de solicitação de resgate e um aprovador local. Eles orientam o fluxo de trabalho, mas a Loja Online vinculada ainda precisa de um serviço que confirme o resultado na nuvem.

Referências. [Teto e validação dos eventos](../../functions/src/services/operational-engagement-validation.js#L29), [projeção operacional](../../functions/src/services/operational-read-service.js#L129), [identificação legada](../../functions/src/index.js#L903), [aprovação local](../../js/campanhas.js#L319), [Rules do catálogo legado](../../firestore.rules#L905).

## Cadastro, publicação e estoque

Proposta de preço opcional por produto ou variante no cadastro existente. O lojista configura a campanha elegível e o custo unitário em pontos. Produtos simples usam sua própria oferta. No piloto, variantes habilitadas têm preço explícito, com a ausência do campo significando indisponível. Isso evita habilitar variações por herança inadvertida. O preço em reais e as recompensas internas atuais ficam independentes. Uma recompensa interna compatível pode ser escolhida por referência em uma etapa posterior, sem duplicar seu preço.

O backend trata preço em pontos como configuração voluntária e versionada. A vitrine recebe apenas a projeção publicada por produto e variante. Alterar o rascunho não deve mudar a vitrine vigente. A confirmação confere versão publicada, `productId`, variante, quantidade, campanha, estoque atual menos reservas ativas, permissões, vínculos e contexto. Estado desatualizado exige nova prévia. Preço zero ou ausente não vira resgate gratuito. A precisão do saldo existente deve ser preservada, inclusive se uma regra por unidade utilizar pontos fracionários.

O pedido em reais já tem reserva temporária e só baixa estoque pela venda canônica. Ele exige valor em reais positivo. O resgate pode reaproveitar a identidade do pedido, a consulta de disponibilidade e o atendimento, com um tipo de pedido próprio para pontos. A confirmação gera exatamente uma baixa pelo resgate canônico. Proposta para o piloto: solicitação pendente sem consumir saldo ou estoque, confirmação pelo lojista em uma transação. Se futuramente houver reserva, o mesmo protocolo deve consumir ou liberar a reserva associada, sem nova baixa. Um pedido de pontos fica fora dos totalizadores de faturamento, caixa e Fiado. A baixa consta no estoque e o resgate no extrato e nos relatórios de fidelidade.

Referências. [Projeção de produto](../../functions/src/shared/online-store.js#L14), [pedido e preço publicado](../../functions/src/services/online-order-service.js#L59), [reserva](../../functions/src/services/online-stock-reservation.js#L17), [baixa e confirmação de pedido em reais](../../functions/src/services/online-order-service.js#L115), [movimento de resgate](../../functions/src/services/operational-commit-service.js#L599).

## Contrato proposto para o Claude

Nomes abaixo são propostos. O servidor deriva a identidade canônica da sessão e do vínculo com a loja. Telefone, identificador avulso, preço, saldo e status enviados pelo frontend são apenas dados de entrada sujeitos a validação. As respostas públicas não incluem saldo, extrato, IDs internos de cliente ou dados de outro Espaço.

| Serviço | Entrada | Resposta e garantia |
|---|---|---|
| Contexto autenticado | Identidade verificada pelo Claude e referência da loja | `customerRef` opaco, escopo da loja e geração. O servidor resolve `businessId`, `clientId` ativo e vínculos ao Espaço. Revalida sessão e escopo em toda operação. |
| Saldo e extrato | Loja, campanha se aplicável, cursor | Programa, disponível, pendente, validade, data de referência e estado `confirmed` ou `review_required`. Extrato paginado com ganho, confirmação, consumo, expiração e estorno, contendo apenas eventos do titular. |
| Ofertas e prévia | Loja, itens publicados com variante e quantidade | Preço unitário/total em pontos, versão da oferta, disponibilidade, elegibilidade e referência de prévia com validade. Dados da prévia não geram consumo. |
| Solicitar resgate | Referência de prévia, itens e `operationId` estável | `orderId` e estado `pending_review`. Repetir a mesma chave e conteúdo retorna o mesmo pedido. Uma chave com outro conteúdo gera conflito. |
| Confirmar ou cancelar | Pedido, referência de prévia e idempotência sob sessão autorizada | Revalidação transacional dos pontos, preço, escopo e estoque. Confirmação grava evento, projeção, resgate, movimento e recibo de forma atômica. O cancelamento pendente encerra o pedido. Estorno confirmado usa eventos compensatórios vinculados aos originais, após aprovação da regra comercial. |
| Histórico do consumidor | Loja, cursor | Pedidos e resgates do titular com status confirmado pelo servidor. Abertura de WhatsApp, envio do formulário e solicitação em revisão não significam resgate confirmado. |

## Decisões comerciais

1. Uma campanha por loja no piloto ou escolha entre programas. Saldo atual é por campanha, com isolamento de Espaço conforme a configuração comprovada. Não somar pontos de programas distintos automaticamente.
2. Confirmação pelo operador, sugerida para o piloto, ou confirmação imediata pelo consumidor. Decidir prazo da solicitação e se é necessário reservar pontos ou estoque. Definir retirada e eventual frete depois do fluxo básico.
3. Elegibilidade para emitir e gastar após pausar ou encerrar. Definir como restituir pontos expirados e como tratar compra desfeita depois de seus pontos terem sido consumidos.
4. Preço inteiro em pontos no piloto ou custo fracionário. Ofertas por variante, herança explícita e exibição pública ou só após autenticação.
5. Pedidos somente em pontos no piloto, sugerido, ou combinação de reais e pontos. Definir quando pedidos pagos da Loja pontuam e quais meios de pagamento e campanhas entram no piloto.

## Etapas e testes

1. **Leitura e prova.** Concordar com o contrato de identidade. Testar vínculos entre empresas, clientes, lojas e Espaços, geração renovada, revogação, cliente duplicado ou inativo e prova incompleta. Conferir saldos históricos por campanha e limites de leitura com dados fictícios.
2. **Oferta publicada.** Implementar configuração opcional no produto/variante, permissões e publicação explícita. Testar ausência de preço, alteração de rascunho, pausa, produto retirado, estoque reservado e conflito de preço. A frente do Claude consome o contrato na vitrine.
3. **Pedido em pontos e confirmação.** Isolar do caminho monetário, reaproveitar resgate, reserva quando necessária e registro idempotente. Testar duplo clique, resposta perdida, duas pessoas disputando a última unidade, dois resgates do mesmo saldo, venda/resgate concorrentes e operação offline retida. Comprovar uma baixa e um débito, sem nova venda em reais, caixa, Fiado ou novo ganho.
4. **Reversão e piloto.** Implementar cancelamento e estorno como transições compensatórias com rastreabilidade. Testar antes e depois da confirmação, pontos expirados, Desfazer com benefício consumido, troca/devolução e relatórios. Conferir o caminho de pontuação do pedido online pago, recebimentos e a reconciliação das filas de versões anteriores antes de liberar o piloto.

## Evidência e parecer

- 67/67 testes dos motores, campanha/finanças, assistente e pedidos passaram. Quatro cenários direcionados no Firestore Emulator passaram: configuração, acúmulo/resgate com uma baixa, Fiado e quitação única e reversão sob permissão de cancelamento. Uma asserção antiga da suíte auxiliar da fila de recebimentos voltou a falhar na main, a mesma já registrada nas verificações anteriores.
- Revisão de Arquitetura e Segurança Financeira em leitura. Nenhuma mudança no funcionamento do app. Os ensaios cobriram os caminhos existentes com fixtures fictícias, incluindo o gravador do Emulator. O contrato de consumidor, ofertas em pontos, fechamento e estorno da Loja ainda são propostas.
- **GO para desenhar e validar os serviços.** Liberar resgate para consumidores depende da identidade segura e da confirmação transacional. A publicação e a migração ficam fora desta etapa.
