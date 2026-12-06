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

## Confirmações para a homologação do Codex

| Item | Situação | Onde conferir |
|---|---|---|
| Commits do Codex | Todos os commits de `codex/resgate-pontos-loja` até ae6ad35 estão na branch. Nada do Codex foi alterado. | `git merge-base --is-ancestor ae6ad35 claude/loja-online-piloto` |
| Sessão e vínculo na transação do resgate | `consumerIdentity.resolve` lê, na transação do Codex e sem gravar nada, a sessão, a conta, a empresa e o cadastro do cliente. O Codex confere empresa, geração, Espaço e cliente ativo. `revalidate` faz o mesmo pelo vínculo, na confirmação do lojista. | `functions/src/services/store-customer-auth.js` (`consumerIdentity`), `online-loyalty-orders.js` (`authorizeCustomer`) |
| Sessão vencida ou encerrada | São recusadas dentro da transação: sessão com mais de 90 dias, saída do aparelho, "sair de todos", troca de senha, bloqueio pelo lojista e telefone trocado no cadastro. O cliente passado para outro Espaço também é recusado na loja e na confirmação do lojista. | `tests/emulator/store-pilot-journey.test.cjs` (4 testes aprovados) |
| Quatro chaves no painel master | Ficam em Painel master > empresa > Loja Online (piloto), com dependências entre elas, revisão e histórico. São lidas ao vivo a cada chamada. Desligar os resgates para a loja na hora, e o lojista ainda confirma ou cancela o que estava pendente. | `store-pilot-grants.js`, `js/device-management-admin.js` |
| Autorizações de desconto | `manageDeviceVersions` só ganhou a ação das chaves do piloto; a lógica de desconto não mudou. A publicação passa pelo `deploy-env-guard`, que preserva os escopos de desconto. | `git diff origin/main -- functions/src/services/device-management-service.js` |

## Lista exata para a publicação piloto (só com autorização)

Ordem: segredo, Functions, Rules, site e, por último, a liberação no painel master.

**Segredo (1)**
- `STORE_AUTH_PEPPER`: valor aleatório longo, criado por `firebase functions:secrets:set STORE_AUTH_PEPPER`. Se for trocado depois, todos os clientes precisam criar a senha de novo.
- Não configurar `VECONI_ONLINE_POINTS_REFUNDS_ENABLED`: o estorno fica desligado no piloto.

**Functions (14), região southamerica-east1, sem remover nenhuma outra**
- Novas (5): `storeCustomerAccess`, `manageStoreCustomerAccess`, `onlinePointsCheckout`, `manageOnlinePointsOrder` e `manageOnlineLoyaltyConfig`.
- Loja (2): `getOnlineStore` e `saveOnlineStore`.
- Pedidos online já existentes (6), para recusarem pedidos em pontos nas rotas em dinheiro: `submitCatalogOrder`, `getOnlineOrderStatus`, `changeOnlineOrderStatus`, `claimOnlineOrderFinalization`, `acknowledgeOnlineOrderFinalization` e `expireOnlineOrderReservations` (esta é agendada e roda a cada minuto).
- Painel master (1): `manageDeviceVersions`, só pelo `scripts/deploy-env-guard.cjs`.
- Ficam de fora: `commitOperationalSync` e as demais. Elas só precisam da leitura de estornos quando o estorno for ligado.

**Rules**
- Firestore: só o bloco das 6 coleções `storeCustomer*`, que é apenas negação. Hoje elas já estão bloqueadas, porque nenhuma regra libera esse caminho. Comparar as Rules publicadas com a main antes.
- Storage: sem mudança.

**Índices**
- Nenhum novo. As consultas novas usam só igualdade ou uma ordenação simples (índices automáticos). O índice composto da expiração de pedidos já existe. Nunca usar `--force`.

**Site**
- Branch `claude/release-v<versão>-loja-piloto`, com nova versão e novo cache do aplicativo (hoje `veconi-v24220-recebimentos-v1`).
- Versão nova em 14 arquivos existentes:
  - `catalogo-publico.js` (catalogo.html);
  - em index.html: `online-store-ui.js`, `client-actions.js`, `device-management-admin.js`, `online-orders-ui.js`, `activity-center.js`, `campaign-engine-v2.js`, `campanhas-ui.js`, `product-images.js` e `produtos-mobile.js`;
  - CSS: `online-store.css`, `online-orders.css`, `product-images.css` e `device-management-admin.css`.
- Os 8 arquivos novos já estão ligados às páginas, ao pacote público e ao cache.

**Painel master**
- Ligar as 4 chaves só para a empresa do responsável e publicar a loja dela de novo.

**Voltar atrás**: desligar as chaves e publicar a loja de novo. Os pedidos pendentes continuam podendo ser confirmados ou cancelados.
