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

`scope` contém `businessId`, `spaceId`, `storeId` e `workspaceGeneration`. A vitrine informa somente a referência do catálogo para iniciar o contexto. O backend valida o catálogo vinculado e o cliente ativo e usa a identidade como vínculo da consulta e do pedido. Um vínculo ausente, de outra geração ou revogado bloqueia a confirmação. `resolve` exige uma sessão do consumidor válida e consulta o vínculo verificado. `revalidate` é usada pelo servidor no atendimento pelo lojista e verifica o vínculo persistente, mesmo que o navegador do cliente esteja fechado. Expirar uma sessão por inatividade difere de revogar o vínculo do cadastro. O tráfego do consumidor deve usar autenticação e rate limit próprios. A função pública fica para a integração com o Claude. O serviço `onlineOrders.loyalty.consumer` falha de forma segura até receber o verificador.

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
| `cancel` | `id`, `revision` lida do pedido | Cancelamento antes da confirmação. Se a própria ação liberar a reserva vencida, a resposta pede nova revisão e traz a revisão atualizada para repetir a ação. |

Uma variante usa o sufixo publicado `::variantId` de `catalogItemId`. O servidor resolve produto, variante, preço, estoque e versão por conta própria. O preço em reais permanece na vitrine existente. O pedido em pontos rejeita campos de pagamento monetário. Limites locais: 20 linhas únicas, até 999 unidades por linha e total em pontos inteiro seguro. O servidor pode responder com estoque indisponível, oferta alterada, vínculo inválido, saldo insuficiente ou necessidade de revisão. Nesses casos a vitrine mantém o carrinho e pede nova prévia ou conferência em vez de anunciar um resgate.

## API administrativa e estados

- `manageOnlineLoyaltyConfig` recebe `businessId`, `workspaceGeneration` e `action`. Ações `get`, `setCampaign` (`campaignId` ou `null`) e `setOffer` (`productId`, variante quando houver e `unitPoints` inteiro positivo ou `null`). O preço é editado no cadastro já existente. As configurações ficam privadas em descendentes de `settings/onlineLoyalty`, fora das escritas comuns e sem cópia de produto. A publicação explícita é que disponibiliza a oferta na vitrine.
- `manageOnlinePointsOrder` recebe `{ businessId, workspaceGeneration, id, revision, action }`. Solicitações usam `confirm` ou `cancel`. Resgates já confirmados podem usar `refundPreview` seguido de `refund`, conforme as condições de estorno integral abaixo. O pedido tem `kind: 'points_redemption'` e `pointsTotal`. A confirmação gera `entregue` no fluxo atual de pedidos. Cancelamento gera `cancelado` e libera estoque só se ainda estiver reservado. O filtro **Resgates em pontos** consulta esses pedidos e seu histórico dentro do Espaço selecionado.
- A confirmação revalida vínculo, empresa, Espaço, geração, campanha ativa, publicação, preço e estoque na transação. Ela grava um pedido concluso, um recibo, um débito no extrato oficial e uma baixa por produto ou variante. A baixa deduz do estoque reservado ou disponível, conforme o caso, e consome o marcador no mesmo commit. As outras reservas são preservadas. O mesmo pedido confirmado responde com o mesmo resultado. As rotas monetárias recusam pedidos em pontos. O resgate alimenta estoque e fidelidade. Não cria venda, faturamento, caixa, Fiado ou ganho de pontos.
- Os controles existem no cadastro de produtos e variantes, em Campanhas e em Pedidos Online. A UI pública fica sob responsabilidade do Claude. Criação para consumidores deve permanecer fechada até autenticação, autorização por escopo e compatibilidade dos operadores que atenderão os pedidos estarem homologadas.

Para homologar com dados fictícios, selecione a campanha em Campanhas, use **Resgate na Loja Online** no cadastro de um produto ou variante, informe o preço e publique explicitamente a vitrine. Pedidos Online apresenta a solicitação como resgate em pontos e oferece ações de confirmação e cancelamento separadas das compras em reais.

## Prazo da reserva e estados

Os 30 minutos limitam a retenção de estoque. O pedido em pontos continua em `recebido` até ser confirmado ou cancelado. O serviço de expiração existente libera a reserva uma vez e registra a liberação no histórico. O prazo da compra em reais segue seu fluxo atual.

| Estado | Sugestão de texto para a vitrine |
|---|---|
| `recebido` + `stockHoldState: 'held'` | Aguardando a loja. Estoque reservado até o horário informado. Os pontos só serão debitados na confirmação. |
| `recebido` + `stockHoldState: 'elapsed'` ou `'released'` | O prazo da reserva terminou. A loja ainda pode confirmar se houver estoque e pontos e o preço continuar válido. |
| `stockHoldState: 'review_required'` | A loja precisa conferir este pedido. |
| `entregue` + `stockHoldState: 'consumed'` | Resgate confirmado. |
| `cancelado` sem `refundStatus` | Solicitação cancelada. |
| `cancelado` + `refundStatus: 'completed'` | Resgate estornado. Os pontos foram devolvidos. |

`reservationExpiresAt` informa o fim da garantia do estoque. `reservationReleasedAt` registra o momento em que o servidor efetivamente liberou a reserva. `status` e `history` informam esses estados sem precisar de uma gravação; releia ao retornar à página ou após uma ação. Se a primeira tentativa administrativa encontrar o prazo vencido, ela devolve `reservationExpired: true` e a revisão atualizada, com pedido ainda em aberto. Mostre a revisão antes de repetir. Em caso de estoque, saldo ou preço divergente, o pedido segue pendente sem débito; preço alterado requer nova solicitação aceita pelo consumidor. Não prometer entrega ou pontuação antecipada.

## Cadastro de preços em lote

Em Loja Online → Produtos → Preços em pontos, pesquise por produto, variante ou categoria, selecione as linhas e edite os valores ou preencha uma sugestão. O multiplicador é opcional, usa o preço em reais exibido e arredonda para cima quando não resulta em pontos inteiros. As sugestões permanecem editáveis. A prévia mostra os valores atuais e os propostos, inclusive remoções. Salvar grava apenas a configuração privada do lote. Para atualizar a vitrine, mantenha o produto na seleção da loja e publique explicitamente.

- `listOffers` usa empresa, geração, Espaço e de 1 a 50 referências `{ productId, variantId? }` do catálogo do painel. Cada linha retorna `offer`, `revision` e `editable`.
- `setOffers` recebe as mesmas referências e acrescenta `unitPoints` (inteiro positivo ou `null` para retirar) e `expectedRevision`. Lote atômico de até 50. Divergência de revisão exige releitura e nova prévia. Remover um preço mantém a revisão de retirada. O servidor nunca calcula preço a partir do multiplicador.

## Estorno integral

O lojista confere os itens devolvidos e em condições de revenda. O painel exige confirmação de que todos os itens voltaram em condições de reintegração e um motivo. O servidor exige proprietário ou permissões de atendimento, cancelamento e ajuste de estoque no Espaço. `refundPreview` recebe a identificação e revisão do pedido e `allItemsReturnedReusable: true` e devolve `previewVersion`, pontos e unidades. `refund` reapresenta esses campos e `reason`. A prévia é somente leitura. Se os dados mudarem, obtenha nova prévia.

Em uma transação, o estorno comprova recibo e débito originais, os lotes consumidos, a validade e a baixa por SKU. Acrescenta a restituição `redemption_reversed` no extrato, as entradas de estoque vinculadas às saídas originais e um recibo exclusivo. O pedido conserva a confirmação anterior no histórico e passa a `cancelado` com `refundStatus: 'completed'`. O consumidor lê o estado em `status` e `history`. Um caso ambíguo ou com alterações posteriores de lotes que impedem provar a restituição segue para conferência. Não há nova validade, venda, caixa, Fiado ou pontos de compra.

A emissão depende de `VECONI_ONLINE_POINTS_REFUNDS_ENABLED=true`, desativada por padrão. Para uma futura release, primeiro publique os leitores e o gravador canônico compatíveis com a transição, confirme a cobertura dos dispositivos que leem ou recalculam campanhas e valide filas antigas. Só então autorize emissão. Depois do primeiro estorno, rollback pode desligar a emissão, mas deve preservar os leitores compatíveis, o extrato, o estoque, os recibos e as filas. O verificador de identidade do Claude segue necessário para a experiência do consumidor.

## Decisões pendentes

- **Prazo comercial do pedido.** A retenção do estoque dura 30 minutos e a aprovação tardia revalida as condições. Definir posteriormente se existe um prazo máximo para a própria solicitação. O débito ocorre na confirmação, conforme aprovado, sem retenção de pontos.
- **Devoluções sob revisão.** Devolução parcial, item danificado, ponto vencido, campanha encerrada ou prova histórica insuficiente ficam em revisão. O estorno integral só está disponível para confirmações feitas com a funcionalidade habilitada e origem dos pontos comprovável.
- **Pontos que vencem e campanha encerrada.** A aprovação recalcula validade e bloqueia consumo sem saldo vigente. Casos de expiração parcial ambígua e legados que não reconciliam ficam em revisão. Campanha encerrada bloqueia confirmação online e preserva o histórico. O aproveitamento do saldo remanescente e a devolução de pontos vencidos dependem de política comercial explícita.
- **Venda já desfeita ou cancelada com pontos usados.** Mantém-se a regra existente de revisão da campanha quando o benefício foi consumido. Nenhuma dívida automática. Antes de liberar o piloto, homologar o procedimento de reversão do lojista e a comunicação ao cliente, incluindo troca e devolução parcial.
- **Escopo inicial do atendimento.** Retirada e pedidos exclusivamente em pontos. Frete, pagamentos mistos, novas regras de acumulação e mudanças em vendas ou recebimentos ficam para decisão separada.

## Reproduzir e retomar

- `node --test functions/test/online-loyalty-ledger.test.js tests/online-loyalty-admin.test.cjs`.
- `firebase emulators:exec --config firebase.v240-qa.json --only firestore --project demo-veconi-loyalty-orders "node --test --test-concurrency=1 tests/emulator/online-loyalty-orders.test.cjs tests/emulator/online-loyalty-config.rules.test.js tests/emulator/online-orders-v2.rules.test.js"`.
- Integração, autenticação e revisão comercial concluídas são os gates para uma candidata de release. A versão e o cache seguem em desenvolvimento. Uma futura publicação deve testar primeiro backend e clientes antigos, depois frontend administrativo, e só então habilitar um piloto mediante autorização. Se houver retirada após operação confirmada, interromper novas solicitações e preservar as rotas de consulta, confirmação e cancelamento necessárias para liquidar pedidos pendentes. Preservar eventos, recibos e reservas do estoque.

## Evidências da primeira candidata local

- Firestore Emulator: 8 cenários aprovados, com fixtures fictícias. Cobrem configuração e publicação, variante, última unidade, confirmações concorrentes disputando o saldo, repetição, cancelamento, expiração, revisão de legado, mudança de oferta e isolamento.
- Testes direcionados: 9 aprovados no registro de pontos e nos controles administrativos. Suíte principal: 1.296 de 1.361 aprovados, com as mesmas 65 falhas da base, comparadas por nome. Lint, build, pacote público e 66 verificações de contenção aprovados.
- Chromium: 10 combinações em 360, 390, 412, 768 e 1440 px, nos temas claro e escuro. Foram usados dados fictícios, CSS real e respostas de Functions simuladas. A verificação de contraste encontrou e corrigiu o fundo do diálogo no tema escuro.
- Ainda falta ligar o verificador de identidade e homologar a jornada completa com a vitrine pública. Versão mínima de leitores do PDV e comportamento de operações offline já preparadas devem integrar a homologação antes do piloto. O Admin atualiza a projeção por sincronização já existente.

## Validação da confirmação após a reserva

- Firestore Emulator: 20 cenários aprovados na rodada de integração, incluindo as regressões de pedidos em reais. A jornada da variante passou pela vinculação da campanha, configuração de preço, publicação explícita, consulta do saldo, solicitação, confirmação e histórico. A identidade do consumidor foi injetada como fixture. A confirmação tardia, concorrência, liberação única, saldo e estoque insuficientes, mudança de oferta e vinculação indevida também foram verificados.
- Dez testes unitários direcionados de administrativo e extrato e 50 regressões da Loja Online V3 passaram. O painel mantém a revisão devolvida pelo servidor após a liberação e pede nova ação do lojista.
- Chromium: 10 combinações com o estado de reserva liberada, em 360, 390, 412, 768 e 1440 px, nos temas claro e escuro e com respostas simuladas.
- A branch `claude/loja-online-diagnostico` foi conferida em `f11aa39`. Esse commit contém documentação e protótipo. A integração usa o contrato deste documento enquanto a Function de autenticação e a vitrine funcional são desenvolvidas. O teste emulator não comprova o link de ativação nem o login real por telefone e senha.

## Passagem do estorno e da tabela

- Base `2337ad7`, candidata anterior `8768fe6`, estorno `305c57c` e tabela `d876bad` na branch local `codex/resgate-pontos-loja`.
- Firestore Emulator em loopback 8240 e projeto fictício. Passaram 25 cenários, com regressões de pedidos em reais e novos casos de preço em lote, estorno simultâneo, validade original, falha de prévia desatualizada, devolução incompleta e campanha encerrada. Os dois testes de estorno foram repetidos com o espelho final do motor.
- Passaram 50 testes direcionados de campanhas e administrativo e 50 regressões da Loja Online V3. Chromium em 360, 390, 412, 768 e 1440 px nos dois temas, tanto para tabela como estorno, com callables simuladas. A falha preexistente `Regenerate engagement domain` ocorre também em `2337ad7`. O espelho do servidor incorpora somente a leitura de estornos. Uma regeneração global teria incluído mudanças independentes em Fiado e assinaturas.
- A homologação integrada será concluída quando houver commit de autenticação no Claude. No Emulator, usar loja e clientes fictícios e exercer link de primeira ativação, criação de senha, login, consulta de saldo, pedido, confirmação, estorno, histórico e revogação. Incluir sessão vencida e troca de Espaço. Usar a identidade emitida pelo próprio serviço do Claude, sem substituir o verificador por fixture nesta rodada.
- A branch do Claude permanece independente. Encaixar a identidade em `onlineOrderService` e reutilizar os comandos deste documento. Preservar o fluxo monetário. Para a integração final, reconciliar juntos as alterações de `index.html`, `service-worker.js` e os pontos de entrada de administração quando a nova versão do painel estiver disponível. A identidade de versão e cache fica para a release autorizada.
