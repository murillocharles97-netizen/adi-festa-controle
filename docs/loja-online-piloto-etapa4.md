# Loja Online piloto — etapa 4 (candidata integrada)

Branch `claude/loja-online-piloto`. Nada desta candidata foi publicado. A etapa 0 de segurança já está publicada (main 96574b3).
Dados de teste, capturas e exemplos são fictícios.

## O que muda para quem foi liberado

A liberação é feita no painel master, na tela da empresa, em **Loja Online (piloto)**. São quatro chaves:

| Chave | O que liga | Depende de |
|---|---|---|
| Novo visual da loja | Visual Vitrine na loja online | — |
| Novo editor de banners | Quatro modelos universais e a arte própria | Novo visual |
| Acesso de clientes | Entrar com telefone e senha | Novo visual |
| Resgates em pontos | Saldo, extrato, preço em pontos, troca e acompanhamento | Acesso de clientes |

A mudança vale depois da próxima publicação da loja. Empresas sem liberação continuam exatamente como estão: mesmo visual,
mesmo editor, mesmos banners e nenhuma chamada nova.

**Lojista**
- Loja Online > Layout e banners: lista com ordem, ligar e desligar, modelos já preenchidos com os produtos da loja,
  foto de produto ou envio de imagem, enquadramento, textos com sugestões, cores com contraste conferido, destino do botão
  e verificação do que cabe no celular e no computador. Os banners atuais viram banners universais sem perder a arte.
  A prévia ao lado mostra a loja inteira enquanto edita. Publicar leva para a loja real.
- Clientes > Ações > **Acesso à loja online**: situação do acesso, gerar link (primeiro acesso ou nova senha, vale 24 horas,
  uso único), copiar, enviar pelo WhatsApp do próprio aparelho, desconectar aparelhos e bloquear. Nenhuma mensagem paga.
- Loja Online > início: lista de **pedidos de nova senha** feitos pelos clientes na loja.

**Cliente**
- Entrar com telefone e senha; criar a senha pelo link; pedir nova senha; trocar a senha; sair deste ou de todos os aparelhos.
  Sessão de até 90 dias; tentativas erradas bloqueiam por um tempo.
- Com resgates ligados: saldo no topo, preço "ou X pts" nos produtos, extrato, "Trocar por pontos" na sacola,
  acompanhamento e cancelamento do resgate. Os pontos só saem quando a loja confirma (regras do Codex).

## Testes desta candidata

- `npm test`: 1.371 testes; 65 falhas, as mesmas da base 97dce08. Nenhuma falha nova. Mais 5 testes novos da loja piloto.
- Lint, `build:public` e `test:public-containment`: aprovados.
- Emulador (11 arquivos, 71 testes): 70 aprovados, entre eles a jornada completa do piloto, o acesso do cliente, os resgates do
  Codex, as regras e o layout da loja. A única falha (envio de logo no Storage) acontece igual na base 97dce08: já existia.
- Navegador, com dados fictícios: loja no celular e no computador, sacola com pontos, entrar, saldo, extrato, resgate,
  editor de banners e janela de acesso do cliente.

## Correções após o NO-GO do Codex (revisão de 60c86be)

| Bloqueio | Correção |
|---|---|
| 1. Sessão revogada devolvia INTERNAL | A ponte do resgate devolve UNAUTHENTICATED. Data de validade ilegível conta como vencida. O vínculo guarda a geração da empresa em que a senha foi criada e o Espaço da loja do link. Cadastro sem Espaço só vale nesse Espaço, nunca no Espaço da vitrine. A vitrine pede novo login e volta para a sacola, que não é apagada. |
| 2. Isolamento do piloto | Dentro da transação do resgate são conferidos a liberação do painel master (na geração atual), a sessão, o vínculo, o cliente e o Espaço. Com os resgates pausados: nada novo (ofertas, prévia, pedido), mesmo em sessão aberta; o cliente ainda vê saldo, extrato e pedidos e cancela o que pediu; o lojista confirma ou cancela os pendentes. Com o acesso de clientes desligado, a conta para de funcionar. A rota de preços em pontos e a publicação de preços na loja exigem a liberação. No painel, os controles de pontos só aparecem para a empresa liberada. Autorizações de desconto: nenhuma mudança. |
| 3/4. Desligar e voltar | Publicar com o piloto desligado não falha. A loja volta ao layout anterior (ou aos banners antigos) e sem preços em pontos. Ao trocar de layout, o servidor guarda o outro: nada é apagado. Religar recupera os banners universais. Layout novo vindo de uma tela antiga fica só guardado. |
| 5. Nova senha por Espaço | Quem cuida de parte dos Espaços só vê os pedidos de nova senha dos seus clientes. |
| 6. Reset da empresa | As 6 coleções de acesso do cliente entram no reset junto com os cadastros: o reset não trava e as sessões terminam. Na nova geração, o lojista gera links novos. |

**Estorno integral**: está implementado pelo Codex e foi validado no emulador com a chave `VECONI_ONLINE_POINTS_REFUNDS_ENABLED` ligada só lá. No piloto, essa chave não é configurada, então o estorno fica desligado. Ligar depois exige autorização própria e, antes, a publicação dos leitores compatíveis (`commitOperationalSync` e o espelho de campanhas).

**Fica para decisão**: limite próprio de chamadas dos pontos (hoje vale o limite de instâncias da Function e a sessão com senha).

## Testes desta correção

- Emulador: 53 testes em 8 arquivos (jornada do piloto, acesso do cliente, resgates e configuração do Codex, layout, Loja Online V3 e pedidos online). Todos passaram.
  - Novos casos: código UNAUTHENTICATED, data ilegível, sessão vencida, outra geração, cadastro sem Espaço, pausa na transação, desligamento e retorno ao visual anterior, e nova senha por Espaço.
- Unidade: suíte completa 1.376 testes, 65 falhas, as mesmas de antes (vendas e painel, sem relação com a loja). Painel de pontos 27 de 27, com o caso sem liberação.
- Lint (803 arquivos), pacote público (304 arquivos) e contenção (66 de 66): aprovados.

## Lista exata para a publicação piloto (só com autorização)

Ordem: segredo, Functions, Rules, site e, por último, a liberação no painel master.

**Segredo (1)**
- `STORE_AUTH_PEPPER`: valor aleatório longo (`firebase functions:secrets:set STORE_AUTH_PEPPER`). Trocar depois obriga todos os clientes a criar senha de novo.
- Não configurar `VECONI_ONLINE_POINTS_REFUNDS_ENABLED`.

**Functions (17), southamerica-east1, sem remover nenhuma outra**
- Novas (5): `storeCustomerAccess`, `manageStoreCustomerAccess`, `onlinePointsCheckout`, `manageOnlinePointsOrder` e `manageOnlineLoyaltyConfig`.
- Loja (2): `getOnlineStore` e `saveOnlineStore`.
- Pedidos online já existentes (6): `submitCatalogOrder`, `getOnlineOrderStatus`, `changeOnlineOrderStatus`, `claimOnlineOrderFinalization`, `acknowledgeOnlineOrderFinalization` e `expireOnlineOrderReservations`.
- Reset da empresa (3): `requestBusinessReset`, `retryBusinessReset` e `processBusinessReset`, para reconhecerem as novas coleções.
- Painel master (1): `manageDeviceVersions`, só pelo `scripts/deploy-env-guard.cjs`, que preserva os escopos de desconto.
- Ficam de fora até o estorno ser ligado: `commitOperationalSync` e as demais.

**Rules**
- Firestore: só o bloco de negação das 6 coleções `storeCustomer*`; essas coleções já ficam bloqueadas hoje. Antes, comparar as Rules publicadas com a main e anotar o ruleset em vigor.
- Storage: sem mudança.

**Índices**
- Nenhum novo. O índice composto da expiração está READY em produção (conferido pelo Codex). Sem `--force`.

**Site**
- Branch `claude/release-v<versão>-loja-piloto`, com novo cache (hoje `veconi-v24220-recebimentos-v1`).
- Versão nova em 14 arquivos existentes:
  - `catalogo-publico.js`;
  - `online-store-ui.js`, `client-actions.js`, `device-management-admin.js`, `online-orders-ui.js`, `activity-center.js`, `campaign-engine-v2.js`, `campanhas-ui.js`, `product-images.js` e `produtos-mobile.js`;
  - CSS: `online-store.css`, `online-orders.css`, `product-images.css` e `device-management-admin.css`.
- Também versionar `online-loyalty-admin.js`, que hoje está sem `?v=`. Os 8 arquivos novos já estão ligados às páginas, ao pacote e ao cache.

**Painel master**
- Ligar as 4 chaves só para a empresa do responsável e publicar a loja dela de novo.

## Como desfazer (rollback)

1. **Painel master**, imediato e sem apagar nada: desligar as chaves. Na mesma hora, a loja não aceita pedido novo em pontos nem login. Depois, publicar a loja de novo, que volta ao visual anterior e sem preços em pontos. Banners novos, preços, contas e pedidos ficam guardados.
2. **Pedidos em pontos pendentes**: o lojista confirma ou cancela antes de qualquer passo seguinte. As Functions antigas não conhecem pedidos em pontos.
3. **Site**: reverter na main o commit da release (com autorização). O GitHub Pages volta à versão anterior, e o cache antigo é trocado pelo nome de cache anterior. O site antigo ignora os campos novos.
4. **Functions**: publicar de novo, a partir de 96574b3, as 12 já existentes da lista (`manageDeviceVersions` pelo deploy-env-guard). As 5 novas ficam inertes com as chaves desligadas. Removê-las só com autorização própria e depois do passo 2.
5. **Rules**: publicar de novo o ruleset anotado antes da publicação. O bloco novo é só negação, então manter também é seguro.
6. **Segredo**: manter. Apagar invalida as senhas criadas.
