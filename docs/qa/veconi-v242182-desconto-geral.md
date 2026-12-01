# V242.18.2 — desconto geral e sacolinha

A base é a V242.18.1 publicada no commit `b684187`. A candidata reúne as correções `c3f3b06` e `42d8b57`, a conclusão da remoção de descontos individuais e o campo **Valor final da venda** dentro do painel de desconto geral também no desktop.

- O desconto geral usa os preços-base do carrinho, inclusive após editar o preço unitário, alterar a quantidade, adicionar ou remover produtos. O operador pode mudar o modo ou zerar o desconto. O valor final informado acompanha o rascunho.
- A pausa da liberação permite retirar um desconto existente. Tirar o último desconto muda um rascunho editável para o formato comum, preserva a intenção geral e substitui a cópia anterior só depois de gravar o rascunho novo. Vendas, recibos e tentativas preservadas mantêm seus dados originais.
- O formato comum usa preços unitários com até quatro casas decimais. Quando o valor ou o rateio em centavos muda por essa limitação, o checkout mostra o resultado e pede confirmação. Recusar deixa os itens no carrinho.

## Validação local

A auditoria de navegador `scripts/audit-sale-general-discount.cjs` usa dados fictícios em loopback. Executar com `GENERAL_QA_FINAL` igual a `amount`, `percent` e `total` nos dois layouts. Os testes comparam a venda registrada com a projeção do Histórico, o total do dia, o recibo e o texto do WhatsApp. O envio de mensagens fica com o operador.

A auditoria `scripts/audit-sale-item-discount-v24216.cjs` cobre descontos por item nos dois temas, alterações de quantidade, edição de preço, recibos, rascunhos e venda offline. Os testes do Firestore Emulator cobrem confirmação da operação, reenvio idempotente, estoque, Fiado, cancelamento, estorno parcial e controles de liberação central. A validação do Android físico segue pendente.

## Publicação e rollback

A publicação depende de autorização. Reconfirmar a main remota e a versão publicada. Publicar somente o frontend pelo GitHub Pages. APP_VERSION e GET_VERSION usam `242.18.2`, com cache `veconi-v242182-desconto-geral-v1` e release de compatibilidade `242`. As referências de HTML, Auth/UI e precache mantêm o mesmo identificador do Sync.

Conferir o SHA publicado, o Service Worker ativo e os recursos versionados. Após a atualização, conferir a abertura da sacolinha e a retomada dos rascunhos. Em caso de regressão, publicar o frontend anterior em novo commit com versão, cache e referências inéditos. Manter o backend com suporte às operações enfileiradas e preservar os dados locais.
