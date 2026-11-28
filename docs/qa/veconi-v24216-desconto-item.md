# V242.16 · Desconto por produto

Desenvolvimento local em `codex/v24216-desconto-item`, baseado na V242.15 (`ef1e746`). O editor na sacolinha aceita porcentagem e reais por unidade, com remoção e validação no próprio card. O desconto geral continua disponível e incide sobre o subtotal após os descontos por produto.

## Contrato monetário

- A venda com desconto por produto usa a política `line-discounts-cent-v2`. O pacote continua no protocolo de sincronização 1, formato 4 e `clientRelease` 242. Operações sem os novos metadados seguem o contrato anterior.
- Cada linha guarda preço-base, intenção de desconto, subtotal bruto, desconto individual, parte do desconto geral e subtotal líquido. O total e os subtotais gravados são canônicos. O unitário efetivo mantém quatro casas para exibição. Multiplicá-lo novamente pela quantidade pode perder centavos.
- O rascunho com desconto mantém seu conteúdo se um produto ficar indisponível. A confirmação é bloqueada até a revisão dos itens. Se uma alteração de quantidade, preço ou remoção deixar um desconto fora dos limites, a sacolinha mostra o erro e aguarda ajuste explícito.
- O servidor valida a composição em centavos. Preço cadastrado, quantidade baixada do estoque e custo original seguem seus caminhos existentes. A venda fica com o mesmo ID e a mesma operação em retentativas.
- O pedido on-line, o lançamento de venda anterior e o uso de crédito de troca mantêm as próprias políticas de preço. Desconto manual continua seguindo o comportamento existente em relação à combinação com campanhas. Permitir linha grátis é compatível com uma venda de total positivo. Um total zerado fica no carrinho para revisão, pois o fluxo de cancelamento exige valor positivo.
- Uma devolução parcial consome os centavos da linha proporcionalmente à quantidade acumulada. O cancelamento usa o líquido gravado na venda. Restrições existentes para troca de vendas Fiado e para estorno na maquininha continuam aplicáveis.
- O comprovante de venda na tela, a imagem PNG e o texto do WhatsApp leem a venda gravada. Os formatos mantêm os dados de vendas anteriores. O checkout não possui um gerador dedicado de PDF ou impressão de vendas.

## Evidências locais

- `npm test` registrou 1.295 testes aprovados e 65 falhas com os mesmos nomes da V242.15.
- 55 testes direcionados passaram, incluindo centavos, recibo original, formato do rascunho da maquininha e identidade do PWA.
- 6 testes de integração passaram no Firestore Emulator. Cobrem venda paga, Fiado, Crediário, repetição após resposta perdida, estoque, devoluções parciais, cancelamento, contrato anterior e rejeição de valores incoerentes.
- `node scripts/audit-sale-item-discount-v24216.cjs` abre o checkout real com dados fictícios no Chrome desktop (1440 px) e mobile simulado (390 px), nos dois temas. Confere valor unitário, quantidade, edição e remoção do desconto, bloqueio de excesso, preservação dos cards, rascunho na troca de tela offline, venda em Pix, dinheiro e cartão externo e os três formatos do comprovante. As capturas ficam na pasta ignorada `qa-artifacts/performance`.
- O mesmo roteiro verifica o espaço do editor e os alvos de toque em 360, 412 e 768 px, além de uma reabertura com produto indisponível e rascunho preservado.
- Lint, build, pacote público e 61 testes de contenção passaram. O navegador usa um servidor local e o Emulator usa o projeto fictício `demo-veconi-v24216-qa`.
- O smoke de navegação da V242.15 passou em ambos os temas com base grande: troca rápida de telas, rolagem durante o carregamento, pesquisa com foco preservado e descarte da repetição de venda iniciada em uma tela que já foi abandonada.

## Preparação do release

1. Publicar primeiro o suporte V1/V2 nas Functions que confirmam a venda, criam a intenção da maquininha, projetam leituras operacionais e calculam as prévias e confirmações de troca. Conferir o diff dos exports seletivos `commitOperationalSync`, `createTerminalPayment`, `readOperationalWorkspace`, `quoteSaleExchange` e `confirmSaleExchange` na preparação. As Rules e o protocolo de envio permanecem os atuais.
2. Distribuir primeiro os leitores compatíveis com V2, mantendo a criação de descontos por item desativada nessa rodada. A V242.15 pode multiplicar o unitário arredondado ao abrir recibos ou detalhes de uma venda V2. A diferença é reproduzida em teste monetário. A preparação da release precisa fechar esse ponto antes de habilitar as vendas V2, por meio de atualização dos leitores usados na operação ou distribuição prévia de um leitor compatível.
3. Validar atualização e reabertura do PWA com duas versões instaladas, incluindo filas sintéticas V1/V2, Android físico e maquininha de teste quando usada. Preparar APP_VERSION e GET_VERSION 242.16, cache `veconi-v24216-desconto-item-v1` e referências compatíveis de HTML e precache. O versionamento ficou reservado para a release.
4. Em rollback, pausar a criação do desconto por item com uma nova versão do frontend e novo cache. Manter leitura V2 e as Functions compatíveis para concluir pacotes V2 pendentes. Preservar IndexedDB, filas, recibos e vendas gravadas.
