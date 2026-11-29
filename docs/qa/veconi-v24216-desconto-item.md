# V242.16 · Desconto por produto

Desenvolvimento local em `codex/v24216-desconto-item`, baseado na V242.15 (`ef1e746`). O editor na sacolinha aceita porcentagem e reais por unidade, com remoção e validação no próprio card. O desconto geral continua disponível e incide sobre o subtotal após os descontos por produto.

## Contrato monetário

- A venda com desconto por produto usa a política `line-discounts-cent-v2`. O pacote continua no protocolo de sincronização 1, formato 4 e `clientRelease` 242. Operações sem os novos metadados seguem o contrato anterior.
- Cada linha guarda preço-base, intenção de desconto, subtotal bruto, desconto individual, parte do desconto geral e subtotal líquido. O unitário efetivo mantém a compatibilidade com a V242.15. A V242.16 mostra nos cards e recibos os valores antes do desconto geral e apresenta o desconto geral separadamente depois do subtotal. O rateio gravado e o total da venda permanecem iguais.
- O rascunho com desconto mantém seu conteúdo se um produto ficar indisponível. A confirmação é bloqueada até a revisão dos itens. Se uma alteração de quantidade, preço ou remoção deixar um desconto fora dos limites, a sacolinha mostra o erro e aguarda ajuste explícito.
- O servidor valida a composição em centavos. Preço cadastrado, quantidade baixada do estoque e custo original seguem seus caminhos existentes. A venda fica com o mesmo ID e a mesma operação em retentativas. O rascunho V2 tem chave própria para impedir que uma V242.15 o abra como rascunho comum.
- O pedido on-line, o lançamento de venda anterior e o uso de crédito de troca mantêm as próprias políticas de preço. Desconto manual continua seguindo o comportamento existente em relação à combinação com campanhas. Permitir linha grátis é compatível com uma venda de total positivo. Um total zerado fica no carrinho para revisão, pois o fluxo de cancelamento exige valor positivo.
- Uma devolução parcial consome os centavos da linha proporcionalmente à quantidade acumulada. O cancelamento usa o líquido gravado na venda. Restrições existentes para troca de vendas Fiado e para estorno na maquininha continuam aplicáveis.
- O atalho antigo de desfazer e a recuperação antiga ficam bloqueados para V2. O Histórico usa o cancelamento canônico. A maquininha exige um leitor V2 para assumir a finalização e o gravador confere os itens e o desconto contra a cobrança aprovada. O recibo de uma operação confirmada continua reconhecível com a criação pausada.
- O comprovante de venda na tela, a imagem PNG e o texto do WhatsApp leem a venda gravada. Os formatos mantêm os dados de vendas anteriores. O checkout não possui um gerador dedicado de PDF ou impressão de vendas.

## Evidências locais

- `npm test` registrou 1.295 testes aprovados e 65 falhas com os mesmos nomes da V242.15.
- 56 testes direcionados passaram, incluindo centavos, proteção da recuperação antiga, recibo original, formato do rascunho da maquininha e identidade do PWA.
- 8 testes de integração passaram no Firestore Emulator. Cobrem venda paga, Fiado, Crediário, repetição após resposta perdida, estoque, devoluções parciais, cancelamento, contrato anterior, habilitação por empresa e geração e rejeição de valores incoerentes. O provedor simulado recebeu 1.301 centavos. Uma tentativa de cobrar o bruto foi recusada. Um cliente antigo não assumiu a finalização. O replay deixou uma venda e um recebível.
- `node scripts/audit-sale-item-discount-v24216.cjs` abre o checkout real com dados fictícios no Chrome desktop (1440 px) e mobile simulado (390 px), nos dois temas. Confere valor unitário, quantidade, edição e remoção do desconto, bloqueio de excesso, preservação dos cards, rascunho na troca de tela offline, venda em Pix, dinheiro e cartão externo e os três formatos do comprovante. As capturas ficam na pasta ignorada `qa-artifacts/performance`.
- O mesmo roteiro verifica o espaço do editor e os alvos de toque em 360, 412 e 768 px, além de uma reabertura com produto indisponível e rascunho preservado.
- Lint, build, pacote público e 61 testes de contenção passaram. O navegador usa um servidor local e o Emulator usa o projeto fictício `demo-veconi-v24216-qa`.
- O smoke de navegação da V242.15 passou em ambos os temas com base grande, incluindo troca rápida, scroll no carregamento e descarte de uma repetição abandonada. O teste de sacolinha verifica identidade do card vizinho, edição de quantidade e conclusão.
- No caso de 201 unidades, ambos os recibos mostram o total de R$ 98,48. A V242.16 apresenta R$ 98,49 na linha e separa o desconto geral de R$ 0,01. O leitor V242.15 mostra o valor após o rateio.
- `node scripts/audit-pwa-discount-v24216.cjs` testa os workers de V242.15 e V242.16 em localhost. Confere a identidade do cache, as duas confirmações de atualização, os recursos das duas gerações e a reabertura offline. A fila no IndexedDB, o tema e os rascunhos V1/V2 são verificados no mesmo contexto de navegação. O marcador de sessão desse roteiro é fictício.
- Um segundo ensaio com o pacote público e Auth/Firestore Emulator confirmou sessão autenticada, 275 produtos, registros no IndexedDB, fila pendente e operação retida, tema e rascunho durante a atualização. O novo worker usou o recurso exato com o script da rede travado, e o PWA reabriu com a origem estática indisponível. Foram conferidos 17 recursos no roteiro isolado e 10 hashes no teste autenticado.

## Preparação do release

1. Com autorização específica, publicar suporte V1/V2 e manter `VECONI_ITEM_DISCOUNT_SCOPE` ausente. Seleção: `commitOperationalSync`, `readOperationalWorkspace`, `quoteSaleExchange`, `confirmSaleExchange`, `checkSaleExchangeUndo`, `decideSaleRecovery`, `createTerminalPayment`, `claimTerminalPaymentFinalization` e `acknowledgeTerminalPaymentSale`. As Rules e o protocolo de envio permanecem os atuais.
2. Distribuir os leitores V242.16 com `itemDiscountCreationEnabled: false`. A branch `codex/release-v24216-desconto-item` usa APP_VERSION e GET_VERSION 242.16, cache `veconi-v24216-desconto-item-v1` e pins dos recursos atualizados. Confirmar a atualização dos dispositivos do piloto e homologar a aparência no Android.
3. Após homologação no Android e confirmação dos leitores, habilitar o escopo exato `empresa:geração` em `commitOperationalSync`, com autorização separada. Liberar o editor em uma nova versão/cache do frontend com `itemDiscountCreationEnabled: true`. O cliente só mostra o editor após receber a capacidade do servidor para a empresa e geração da sessão. Uma sessão iniciada offline sem essa confirmação preserva o rascunho para retomada.
   A maquininha integrada para vendas com desconto por produto permanece fora do piloto. O backend exige também `VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE` e o frontend exige `itemDiscountTerminalEnabled: true`. Manter ambos desligados até a homologação física. As vendas normais na maquininha seguem o fluxo atual.
4. Em rollback, pausar o editor com uma nova versão e cache. Manter leitores V2, Functions compatíveis e escopo do gravador para escoar os originais pendentes. Após confirmar os recibos e a inexistência de pendências V2, retirar o escopo do gravador. Preservar IndexedDB, filas, recibos e vendas gravadas.

### Etapa de ativação

- A candidata V242.16.1 usa o cache `veconi-v242161-desconto-piloto-v1`. O frontend disponibiliza o editor quando o servidor autoriza a sessão. Somente `commitOperationalSync` recebe o escopo da empresa e geração do piloto. O escopo fica na configuração da Function, fora do repositório.
- O Android homologado e os demais aparelhos que registram vendas ou emitem recibos no piloto devem usar V242.16 ou posterior. O servidor protege gravações e retentativas de versões antigas, mas o cadastro atual não lista os leitores instalados por aparelho. Aparelhos ainda sem conferência devem permanecer fora da operação do piloto.
- Manter `itemDiscountTerminalEnabled: false` e `VECONI_ITEM_DISCOUNT_TERMINAL_SCOPE` ausente. A homologação física da maquininha é uma etapa separada.

## Homologação da maquininha no Android

O simulador confirma o contrato de cobrança e a finalização local. O adaptador Cielo deste repositório retorna `provider-not-configured`. A validação física depende de um provedor homologável e de terminal em ambiente de teste.

1. Atualizar o PWA do ambiente isolado e verificar versão, sessão e fila antes do teste.
2. Montar uma sacolinha fictícia com desconto individual e geral e comparar o líquido exibido com o valor na maquininha antes de aprovar. Sugestão de teste: R$ 135,00 brutos e R$ 120,00 líquidos.
3. Interromper a conexão após a autorização. Reabrir o PWA e consultar a cobrança existente. Conferir o valor, o identificador da tentativa, um único recibo, um único recebível e a baixa única do estoque.
4. Repetir com autorização negada e com cancelamento antes da aprovação. Conferir que nenhum desses casos gerou venda. Entregar o comprovante e os valores anonimizados de teste para revisão.
