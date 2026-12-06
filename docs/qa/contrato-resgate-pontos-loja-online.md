# VECONI — Contrato de resgate em pontos na Loja Online

Base remota `2337ad7`, branch `codex/resgate-pontos-loja`. Esta implementação local complementa a [auditoria d145536](campanhas-loja-online-integracao.md).

## Integração com a autenticação

A frente do Claude define o login por telefone e senha e o vínculo verificado ao cadastro existente. O módulo `onlineOrderService(db, { consumerIdentity })` recebe duas funções servidor-servidor. Ambas recebem a transação ativa, fazem somente leituras e conferem o vínculo contra a empresa, loja, Espaço e geração informados pelo servidor.

```js
consumerIdentity.resolve(tx, request, scope)
consumerIdentity.revalidate(tx, bindingId, scope)

// Contrato de identidade retornada pelo servidor
{
  subject,              // Identificador estável e opaco da identidade autenticada
  bindingId,            // Identificador estável do vínculo verificado e revogável
  businessId,
  clientId,             // ID canônico do cadastro VECONI
  workspaceGeneration,
  spaceIds              // Espaços autorizados para o vínculo
}
```

`scope` contém `businessId`, `spaceId`, `storeId` e `workspaceGeneration`. A vitrine informa somente a referência do catálogo para iniciar o contexto. O backend valida o catálogo vinculado e o cliente ativo e usa a identidade como vínculo da consulta e do pedido. Um vínculo ausente, de outra geração ou revogado bloqueia a confirmação. O tráfego do consumidor deve usar autenticação e rate limit próprios. A função pública fica para a integração com o Claude. O serviço `onlineOrders.loyalty.consumer` falha de forma segura até receber o verificador.

## API da vitrine

Nome de Function proposto `onlinePointsCheckout`. Os comandos abaixo chamam o serviço interno com `{ catalogToken, action, ... }`. Telefone, senha e identificador interno de cliente jamais entram no corpo desses comandos. Os comandos também dispensam `businessId` e `spaceId` no corpo.

| Ação | Campos adicionais | Resposta |
|---|---|---|
| `context` | — | `customerRef` opaco e escopo da loja. |
| `wallet` | — | `campaignId`, `wallet` com `status`, `availablePoints`, `pendingPoints`, `asOf`. Em `review_required`, valores são nulos. |
| `statement` | `cursor?` | Mesma carteira, `events` e `nextCursor`. Cada evento contém transição, estado, delta, data e validade. O extrato exibe eventos persistidos. O saldo considera a validade atual mesmo quando a prévia ainda não gravou expirações. |
| `offers` | `cursor?` | `campaignId`, `offers` e `nextCursor`. Cada oferta informa `catalogItemId`, nome, `unitPoints`, revisão e quantidade disponível hoje. |
| `preview` | `items: [{ catalogItemId, quantity }]` | Itens revalidados, `totalPoints`, `quoteVersion` e `eligible`. A prévia não grava. |
| `submit` | Mesmos itens, `quoteVersion`, `operationId` estável | `order`, `replayed`. Pedido novo em `recebido`, com estoque reservado e validade da reserva. Se o cliente perder a resposta, repete exatamente os mesmos dados e o mesmo `operationId`. |
| `status` | `id` | Pedido da identidade no escopo autenticado. |
| `history` | `cursor?` | `orders` e `nextCursor`. A paginação usa uma chave estável por pedido. |
| `cancel` | `id`, `revision` lida do pedido | Cancelamento antes da confirmação. Se já expirou, devolve o estado resultante. |

Uma variante usa o sufixo publicado `::variantId` de `catalogItemId`. O servidor resolve produto, variante, preço, estoque e versão por conta própria. O preço em reais permanece na vitrine existente. O pedido em pontos rejeita campos de pagamento monetário. Limites locais: 20 linhas únicas, até 999 unidades por linha e total em pontos inteiro seguro. O servidor pode responder com estoque indisponível, oferta alterada, vínculo inválido, saldo insuficiente ou necessidade de revisão. Nesses casos a vitrine mantém o carrinho e pede nova prévia ou conferência em vez de anunciar um resgate.

## API administrativa e estados

- `manageOnlineLoyaltyConfig` recebe `businessId`, `workspaceGeneration` e `action`. Ações `get`, `setCampaign` (`campaignId` ou `null`) e `setOffer` (`productId`, variante quando houver e `unitPoints` inteiro positivo ou `null`). O preço é editado no cadastro já existente. As configurações ficam privadas em descendentes de `settings/onlineLoyalty`, fora das escritas comuns e sem cópia de produto. A publicação explícita é que disponibiliza a oferta na vitrine.
- `manageOnlinePointsOrder` recebe `{ businessId, workspaceGeneration, id, revision, action }`. `action` é `confirm` ou `cancel`. O pedido tem `kind: 'points_redemption'` e `pointsTotal`. A confirmação gera `entregue` no fluxo atual de pedidos. Cancelamento libera reserva e gera `cancelado`. O job de expiração já existente libera reservas vencidas e gera `expirado`.
- A confirmação revalida vínculo, empresa, Espaço, geração, campanha ativa, publicação, preço e estoque na transação. Ela grava um pedido concluso, um recibo, um débito no extrato oficial e uma baixa por produto ou variante. A baixa usa o estoque reservado e libera o marcador no mesmo commit. O mesmo pedido confirmado responde com o mesmo resultado. As rotas monetárias recusam pedidos em pontos. O resgate alimenta estoque e fidelidade. Não cria venda, faturamento, caixa, Fiado ou ganho de pontos.
- Os controles existem no cadastro de produtos e variantes, em Campanhas e em Pedidos Online. A UI pública fica sob responsabilidade do Claude. Criação para consumidores deve permanecer fechada até autenticação, autorização por escopo e compatibilidade dos operadores que atenderão os pedidos estarem homologadas.

Para homologar com dados fictícios, selecione a campanha em Campanhas, use **Resgate na Loja Online** no cadastro de um produto ou variante, informe o preço e publique explicitamente a vitrine. Pedidos Online apresenta a solicitação como resgate em pontos e oferece ações de confirmação e cancelamento separadas das compras em reais.

## Decisões pendentes

- **Reserva de pontos.** O núcleo reserva estoque pelo mecanismo atual por até 30 minutos e só consome os pontos na aprovação. Solicitações concorrentes podem ficar pendentes e disputam o mesmo saldo oficial. A confirmação de apenas uma é possível se os pontos cobrirem somente um pedido. Reservar pontos de verdade exigiria usar a própria solicitação como retenção transitória e fazer o PDV e todos os caminhos offline respeitarem as retenções válidas. Antes disso, decidir prioridade entre resgate na loja e no PDV, prazo, liberação e tratamento de operações offline. Nenhum saldo paralelo ou retenção de pontos foi introduzido.
- **Cancelamento após confirmação.** Solicitação ainda pendente libera estoque uma vez. Para resgate confirmado, decidir se haverá devolução física, quem pode aprovar e como o estorno respeita a validade dos pontos originais. Proposta: criar movimentos compensatórios ligados ao resgate e estornar apenas após aceitar a devolução. O original fica preservado. O caminho local encaminha o caso confirmado para revisão.
- **Pontos que vencem e campanha encerrada.** A aprovação recalcula validade e bloqueia consumo sem saldo vigente. Casos de expiração parcial ambígua e legados que não reconciliam ficam em revisão. Campanha encerrada bloqueia confirmação online e preserva o histórico. O aproveitamento do saldo remanescente e a devolução de pontos vencidos dependem de política comercial explícita.
- **Venda já desfeita ou cancelada com pontos usados.** Mantém-se a regra existente de revisão da campanha quando o benefício foi consumido. Nenhuma dívida automática. Antes de liberar o piloto, homologar o procedimento de reversão do lojista e a comunicação ao cliente, incluindo troca e devolução parcial.
- **Escopo inicial do atendimento.** Retirada e pedidos exclusivamente em pontos. Frete, pagamentos mistos, novas regras de acumulação e mudanças em vendas ou recebimentos ficam para decisão separada.

## Reproduzir e retomar

- `node --test functions/test/online-loyalty-ledger.test.js tests/online-loyalty-admin.test.cjs`.
- `firebase emulators:exec --config firebase.v240-qa.json --only firestore --project demo-veconi-loyalty-orders "node --test --test-concurrency=1 tests/emulator/online-loyalty-orders.test.cjs tests/emulator/online-loyalty-config.rules.test.js"`.
- Integração, autenticação e revisão comercial concluídas são os gates para uma candidata de release. A versão e o cache seguem em desenvolvimento. Uma futura publicação deve testar primeiro backend e clientes antigos, depois frontend administrativo, e só então habilitar um piloto mediante autorização. Se houver retirada após operação confirmada, interromper novas solicitações e preservar as rotas de consulta, confirmação e cancelamento necessárias para liquidar pedidos pendentes. Preservar eventos, recibos e reservas do estoque.

## Evidências da candidata local

- Firestore Emulator: 8 cenários aprovados, com fixtures fictícias. Cobrem configuração e publicação, variante, última unidade, confirmações concorrentes disputando o saldo, repetição, cancelamento, expiração, revisão de legado, mudança de oferta e isolamento.
- Testes direcionados: 9 aprovados no registro de pontos e nos controles administrativos. Suíte principal: 1.296 de 1.361 aprovados, com as mesmas 65 falhas da base, comparadas por nome. Lint, build, pacote público e 66 verificações de contenção aprovados.
- Chromium: 10 combinações em 360, 390, 412, 768 e 1440 px, nos temas claro e escuro. Foram usados dados fictícios, CSS real e respostas de Functions simuladas. A verificação de contraste encontrou e corrigiu o fundo do diálogo no tema escuro.
- Ainda falta ligar o verificador de identidade e homologar a jornada completa com a vitrine pública. Versão mínima de leitores do PDV e comportamento de operações offline já preparadas devem integrar a homologação antes do piloto. O Admin atualiza a projeção por sincronização já existente.
