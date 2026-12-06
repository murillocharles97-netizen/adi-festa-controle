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
- Emulador (11 arquivos, 70 testes): 69 aprovados, entre eles a jornada completa do piloto, o acesso do cliente, os resgates do
  Codex, as regras e o layout da loja. A única falha (envio de logo no Storage) acontece igual na base 97dce08: já existia.
- Navegador, com dados fictícios: loja no celular e no computador, sacola com pontos, entrar, saldo, extrato, resgate,
  editor de banners e janela de acesso do cliente.

## Publicação piloto (só com autorização)

1. Criar o segredo `STORE_AUTH_PEPPER` (valor aleatório longo). Trocar depois obriga todos os clientes a criar senha de novo.
2. Functions, nesta ordem e só estas: `storeCustomerAccess`, `manageStoreCustomerAccess`, `onlinePointsCheckout`,
   `manageOnlinePointsOrder`, `manageOnlineLoyaltyConfig`, `getOnlineStore`, `saveOnlineStore`, `submitCatalogOrder`,
   `getOnlineOrderStatus`, `changeOnlineOrderStatus`, `claimOnlineOrderFinalization`, `acknowledgeOnlineOrderFinalization`,
   `expireOnlineOrderReservations` e `manageDeviceVersions`. Esta última lê os escopos de desconto: publicar pelo
   deploy-env-guard. Nenhuma outra Function é removida.
3. Rules: comparar as Rules publicadas com a main antes; o acréscimo é só o bloqueio das coleções de acesso do cliente.
4. Site: branch `claude/release-v<versão>-loja-piloto`, com as versões de `catalogo-publico.js`, `online-store-ui.js`,
   `client-actions.js` e o cache do aplicativo atualizados na release.
5. Painel master: ligar as chaves só para a empresa do responsável e publicar a loja dela de novo.

**Voltar atrás**: desligar as chaves no painel master e publicar a loja de novo. A loja volta ao visual atual; as
Functions novas recusam empresas sem liberação.

## Coordenação com o Codex

A branch inclui a integração de resgates do Codex (ae6ad35), ainda fora da main. A ponte de identidade usa o contrato
`onlineOrderService(db, { consumerIdentity })` sem alterar os arquivos do Codex. Antes da release: o Codex confirma que
não há commit novo dele sobre os mesmos arquivos e que os índices do Firestore dos resgates já estão publicados.
