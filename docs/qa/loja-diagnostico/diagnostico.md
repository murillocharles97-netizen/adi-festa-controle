# Loja online: diagnóstico, identificação do cliente e pontos (etapa 1)

- **Base:** main `2337ad7` (V242.20). Branch `claude/loja-online-diagnostico`.
- **Escopo:** só leitura e proposta. Nada foi implementado em produção. Não houve deploy, push nem mudança no motor de campanhas.
- **Dados:** todas as capturas usam a loja fictícia "Doceria Aurora", aberta no modo prévia da vitrine, sem Firebase.
- **Propostas visuais:** `propostas-visuais.html`, nesta pasta. Capturas em `capturas/`.

## Resumo em um minuto

1. **A loja funciona.** Catálogo por espaço, carrinho, pedido pelo WhatsApp ou pedido registrado com reserva de estoque, painel do lojista com rascunho e publicação, pausa e link próprio. Isso fica; não vamos reconstruir.
2. **O problema principal é o visual.** No celular, o primeiro produto só aparece no fim da primeira tela. Os banners padrão usam artes 3D genéricas (robô, selo de %, caixa de presente) sobre fundo escuro: não combinam com a marca da loja e não mostram nenhum produto.
3. **Identificação do cliente:** existe no backend uma busca antiga só pelo telefone (`identifyCatalogCustomer`). Hoje ela não funciona para nenhuma loja e **não deve ser reaproveitada**: quem soubesse o telefone de alguém veria os pontos dessa pessoa.
4. **Recomendação de acesso:** na V1, link de acesso enviado pelo próprio lojista no WhatsApp dele, sem custo por envio. Depois, se o volume justificar, código automático pelo WhatsApp.
5. **Pontos:** o preço em pontos fica no próprio produto e aparece ao lado do preço em reais. O resgate vira um pedido online comum, pago só com pontos, usando a mesma reserva de estoque. Saldo, extrato e baixa dos pontos ficam com o motor de campanhas (Codex).
6. **Direção visual recomendada:** "Vitrine Clara", com a foto do produto como protagonista e a cor da loja só nos botões, preços e pontos.

## 1. Estrutura atual

| Parte | Onde está | Situação |
| --- | --- | --- |
| Vitrine pública | `catalogo.html`, `js/catalogo-publico.js` (74 kB), `css/catalogo.css`, `css/storefront-art.css` | Pronta |
| Regras compartilhadas da vitrine | `js/loja/store-kit.js` (cores, contraste, link, rascunho, mensagem do WhatsApp, banners) | Pronta e reaproveitável |
| Painel do lojista | `js/online-store-ui.js` (100 kB) dentro do app; `js/catalogo-admin.js` só redireciona | Pronto |
| Leitura do documento público | `js/firebase/catalog-bridge.js` | Pronta |
| Publicação | `getOnlineStore`, `saveOnlineStore` (`online-store-service.js`, `storefront-layout.js`) | Pronta |
| Pedidos | `submitCatalogOrder`, `getOnlineOrderStatus`, `changeOnlineOrderStatus`, finalização em duas fases | Pronta |
| Estoque | `online-stock-reservation.js`, `online-store-stock-projection.js`, expiração a cada minuto | Pronta |
| Portal antigo de clientes | `identifyCatalogCustomer`, `js/catalog-portal.js`, regras `portalSessions`, `portalProfiles`, `phoneIndex`, `campaignProgress`, `redemptionRequests` | Inoperante. Não reaproveitar |

**Rotas.** `catalogo.html?loja=<endereço>` resolve o endereço público para o token. Também funcionam `?v=<token>`, o caminho antigo `/catalogo/<token>` (via `404.html`) e `?preview=1` (prévia do painel, sem rede).

**Telas da vitrine.** Início, busca, categorias, ficha do produto com variações, carrinho, finalizar, enviado pelo WhatsApp, pedido recebido e "Meus pedidos". "Meus pedidos" só lista os pedidos feitos naquele aparelho.

### O que está pronto

- **Catálogo por espaço:** até 400 produtos por loja, com variações, destaque, ordem manual, nome e descrição próprios na loja e enquadramento da foto.
- **Categorias:** renomear, ordenar e ocultar. Busca sem acento. Filtro por categoria em abas.
- **Personalização:** nove paletas prontas ou cores livres, com aviso de contraste. Logo, capa, texto de boas-vindas, horário, Instagram, retirada e entrega, formas de pagamento, endereço próprio da loja (link curto) e pausa.
- **Banners:** carrossel de até 24 slides, banner secundário, sete modelos prontos e arte própria enviada ao Storage da loja, com validação no servidor.
- **Carrinho e pedido:** carrinho salvo no aparelho. Mensagem completa para o WhatsApp, com cópia manual quando o link fica longo demais. Pedido registrado com número público, token de acesso, tentativa durável (não duplica ao reenviar) e limite por IP.
- **Estoque:** a vitrine mostra "Esgotado" e "Últimas N". Pedido registrado reserva estoque por 30 minutos. Ao concluir, o lojista escolhe o cliente da base e a venda entra no fluxo normal.
- **Isolamento:** o documento público não tem custo, cliente nem dado interno. Pedidos só são gravados pela Function. A leitura de pedidos exige membro da empresa com acesso ao espaço.
- **Offline e PWA:** última versão da loja guardada no aparelho; atualiza ao voltar para a aba.

### O que está incompleto

- **Cliente:** não existe identificação segura do consumidor. O nome e o telefone digitados no checkout ficam só no aparelho e no pedido.
- **Pontos:** a loja não mostra nem usa pontos. Campanhas e cadastro de clientes não aparecem na vitrine.
- **Filtros:** só categoria e busca. Não há filtro por preço nem por "dá para trocar".
- **Banner por produto:** o lojista não escolhe produtos para o banner. Os modelos não usam fotos nem preços da loja.
- **Segmento:** não há presets por segmento de comércio. Só existe a paleta.
- **Pendências já registradas na V3:** paginação acima de 1.000 produtos, mais de 400 itens por loja e o limite de 1 MB do documento público.

### O que dá para reaproveitar

- **Toda a vitrine:** estado, carrinho, checkout, tentativas duráveis, leitura do documento público e cache offline. A reformulação visual troca as funções de desenho (`band`, `hero`, `card`, `productSheet`, `cartView`) e o CSS, mantendo o restante.
- **`store-kit.js`:** contraste automático, paletas e montagem do layout. É a base dos presets por segmento.
- **O contrato de banners** (`storefrontLayout` v1). Os sete modelos podem ganhar desenho novo sem mudar o backend; veja a seção 4.
- **Fluxo de pedido registrado:** reserva de estoque, expiração e finalização. O resgate de pontos entra aqui.
- **Padrão do `orderAccessToken`:** token aleatório guardado no aparelho e conferido no servidor. Serve de modelo para a sessão do cliente.
- **`enforcePublicRateLimit`:** limite por IP, loja e janela de 15 minutos. Dá para estender com uma chave por telefone.
- **Escolha do cliente na conclusão do pedido:** já liga o pedido ao ID do cliente existente.
- **Mensagens por WhatsApp para clientes:** `js/mensagens.js` já abre conversas com o número do cadastro. É o canal da V1 de acesso.

## 2. Problemas encontrados

### Funcionais e de segurança

| # | Gravidade | Problema | Recomendação |
| --- | --- | --- | --- |
| F1 | Média | `identifyCatalogCustomer` entrega sessão de 30 dias e os pontos a quem informa um telefone cadastrado. Hoje está inoperante: a checagem comum recusa lojas antigas e a própria Function recusa as novas. O risco é alguém reativá-la. | Remover a Function, com autorização e deploy próprios. |
| F2 | Alta (verificar) | As regras permitem leitura pública de `publicCatalogs/{token}/campaignProgress/{hash do telefone}` em catálogos antigos não vinculados. O hash de um telefone é fácil de recalcular. | Fazer uma leitura autorizada para confirmar se ainda existe catálogo antigo ativo sem vínculo. Depois, fechar `get` nessas subcoleções. |
| F3 | Média | Não há App Check nas Functions públicas. O limite é só por IP. | Ativar App Check (reCAPTCHA) antes de abrir qualquer identificação de cliente. |
| F4 | Média | O nome, o WhatsApp e o endereço do checkout ficam salvos no aparelho sem aviso. Em celular compartilhado, outra pessoa vê esses dados. | Avisar e oferecer "Esquecer meus dados". |
| F5 | Baixa | "Meus pedidos" só mostra o que foi feito no aparelho. | Com o cliente identificado, listar os pedidos dele pelo servidor. |
| F6 | Baixa | O telefone único por empresa só é conferido no app do lojista. Cadastros antigos podem repetir números. | Conferir no servidor no momento do vínculo e tratar duplicados (seção 3). |

### Visuais (capturas em `capturas/atual-*`)

| # | Problema | Captura |
| --- | --- | --- |
| V1 | No celular de 390 px, o cabeçalho (cerca de 210 px) e o banner (cerca de 250 px) empurram o primeiro produto para perto do fim da tela. | `atual-390-inicio-banner-robo.jpg` |
| V2 | Os banners padrão são artes 3D genéricas sobre fundo escuro e iguais para qualquer loja. Não combinam com a cor da marca, não mostram produtos e prometem "Ofertas" sem haver oferta. | `atual-390-banner-*.{jpg,png}`, `atual-1440-banner-secundario.jpg` |
| V3 | O nome do produto é cortado no meio da palavra ("Bolo de cenoura co…") porque o botão + divide a largura com o texto. | `atual-390-destaques-e-bolos.jpg` |
| V4 | Os destaques repetem os mesmos produtos logo abaixo, nas categorias. | `atual-390-destaques-e-bolos.jpg` |
| V5 | No desktop, o banner é mais largo que a coluna de produtos e o "Seu pedido" vazio ocupa uma coluna inteira. | `atual-1440-inicio.jpg` |
| V6 | Os chips de horário, retirada, entrega e Instagram ocupam duas linhas no celular. São informação, mas parecem botões. | `atual-390-inicio-banner-robo.jpg` |
| V7 | Tudo usa Inter nos mesmos pesos. O resultado é limpo, mas parece um sistema e não uma loja. | todas |
| V8 | As artes dos banners somam 97 kB (`storefront-courier.webp` e `storefront-models.webp`) e o robô tem animação contínua. | — |

**Funciona bem e deve ficar:** ficha do produto, carrinho e finalizar (`atual-390-produto-variacao.jpg`, `atual-390-carrinho.jpg`, `atual-390-finalizar.jpg`). Precisam só seguir o novo estilo.

**Não verificado nesta rodada:** tema escuro da vitrine e aparelho físico.

**Desempenho:** a vitrine baixa os módulos Firestore e Functions do Firebase direto do gstatic. Esse é o maior peso inicial, maior que o próprio JS da loja. A tela "Meus pontos" deve carregar só quando aberta.

## 3. Identificação segura do cliente

### Comparativo

| Opção | Segurança | Implementação | Experiência | Infraestrutura | Custo por acesso |
| --- | --- | --- | --- | --- | --- |
| Só telefone (o que já existe) | Inaceitável: qualquer pessoa vê os pontos de outra | Já existe | Ótima | Nenhuma | Zero |
| **Link de acesso enviado pelo lojista** (WhatsApp do próprio lojista, via wa.me) | Boa: só quem recebe no WhatsApp do cadastro entra. Link de uso único e com prazo | Baixa: reaproveita `mensagens.js` e o padrão de token | Boa, mas depende do lojista responder | Nenhuma nova | **Zero** |
| Código automático pelo WhatsApp (API oficial da Meta, modelo de autenticação) | Boa | Média: conta Meta verificada, número próprio, modelo aprovado e webhook | Ótima: chega onde o cliente já está | Conta WhatsApp Business Platform da VECONI | Varia por mercado e data. Para o Brasil, as fontes apontam algo entre US$ 0,007 e US$ 0,03 por mensagem, fora a taxa de intermediário. Conferir na tabela oficial antes de orçar |
| Código por SMS (Firebase Phone Auth) | Média: sofre fraude de envio em massa e troca de chip | Baixa no código, mas cria contas Firebase para consumidores no mesmo projeto dos lojistas | Boa | Firebase Auth / Identity Platform e reCAPTCHA | US$ 0,02 por SMS enviado no Brasil (10 por dia grátis). Reenvio também é cobrado |
| Senha pessoal | Média: senha fraca e reaproveitada. "Esqueci a senha" exige outro canal | Média | Fraca para compra eventual | Nenhuma | Zero, mas a recuperação custa |
| Código mostrado no balcão (o lojista gera na venda) | Boa | Baixa | Boa para quem compra presencialmente | Nenhuma | Zero |

**Ponto de atenção do SMS pelo Firebase:** algumas regras do Firestore liberam acesso a qualquer usuário autenticado (`signedIn()`). Um consumidor logado por telefone passaria a ser "autenticado" no mesmo projeto. Para usar Firebase Auth com consumidores, seria preciso revisar todas essas regras ou separar os consumidores em outro locatário. Por isso, a recomendação usa sessão própria, sem conta Firebase para o consumidor.

### Recomendação

**V1, sem custo:** "Ver meus pontos" na loja leva a uma de duas entradas.

1. **Convite do lojista:** no cadastro do cliente, o lojista toca em "Enviar acesso aos pontos". Abre o WhatsApp dele com uma mensagem pronta e um link de uso único que vale 24 horas. O link é ligado ao **ID do cliente** e à **empresa**, não ao telefone. Por isso funciona também com número compartilhado: o lojista escolhe a pessoa certa.
2. **Pedido pelo consumidor:** o consumidor informa o WhatsApp. A resposta é sempre a mesma, exista ou não cadastro: "Pedido enviado. A loja vai mandar seu link de acesso pelo WhatsApp." O lojista vê o pedido no app e responde com o convite. Assim, a loja nunca confirma se um número está cadastrado.

**V2, opcional:** código de 6 dígitos automático pelo WhatsApp oficial, com SMS de reserva, quando o volume compensar o custo.

### Sessão

- **Abertura:** o link ou código abre uma sessão própria: um token aleatório de 32 bytes guardado no aparelho. O servidor guarda só o hash, com empresa, ID do cliente, criação, validade e revogação.
- **Validade e saída:** dura 90 dias e renova com o uso. Há "Sair deste aparelho" e, no cadastro do cliente, "Desconectar todos os aparelhos".
- **O que a sessão permite:** só ler o próprio saldo, extrato, trocas e pedidos, e pedir uma troca. Nunca mostra telefone completo, endereço ou dados de outra pessoa.
- **Quem decide o cliente:** o navegador nunca informa o ID do cliente. O servidor tira esse ID da sessão e confere se a empresa da sessão é a mesma da loja.

### Casos especiais

| Caso | Tratamento |
| --- | --- |
| Cadastro duplicado (mesmo telefone em dois clientes) | Não vincula automaticamente. O lojista vê o aviso "Telefone em mais de um cadastro" e escolhe ou une os cadastros. O convite manual sempre aponta um cliente específico. |
| Troca de telefone | Quando o lojista muda o telefone, as sessões daquele cliente são encerradas e é preciso novo convite. Operadoras reaproveitam números. |
| Número compartilhado (família) | O pedido pelo consumidor não resolve sozinho; o convite do lojista resolve, porque é feito a partir do cadastro escolhido. |
| Cliente sem cadastro | A loja oferece "Quero participar". Vira um pré-cadastro (nome e WhatsApp) que o lojista aprova ligando a um cliente existente ou criando um novo **na mesma base de clientes**. Não existe uma segunda base. |
| Tentativas em massa | Respostas e tempos iguais, limite por IP, loja e telefone, App Check e link de uso único com prazo. Códigos e tokens guardados só em hash. |
| Outra empresa | A sessão leva a empresa. Qualquer chamada com o token de outra loja ou de outra empresa é recusada. |

## 4. Pontos no catálogo existente

- **Preço em pontos:** opcional, inteiro, por produto e, quando houver, por variação. Aparece no card como "ou 400 pts", abaixo do preço em reais. Para o cliente identificado com saldo suficiente, o texto muda para "dá para trocar".
- **Filtro:** "Dá para trocar" ao lado das categorias. Só aparece se a loja tiver campanha de pontos ativa e o cliente estiver identificado.
- **Ficha do produto:** escolha entre "Comprar R$ 24,00" e "Trocar por 400 pts". Mostra o saldo e quanto sobra, ou "Faltam 120 pontos".
- **Resgate na V1:** só pontos, sem pagamento misto. A troca vira um **pedido online separado**, com total de R$ 0,00 e forma "pontos". Usa a mesma reserva de estoque, a mesma confirmação do lojista e a mesma expiração. Um carrinho em reais e uma troca nunca se misturam no mesmo pedido.
- **Meus pontos:** saldo, nome do programa, pontos a vencer, extrato (ganhos, trocas, estornos e vencidos) e histórico de trocas com o andamento do pedido.
- **Fora do meu escopo:** regras de pontuação, cálculo de saldo, vencimento, estorno e baixa dos pontos. Isso é do motor de campanhas (Codex). A loja só lê e pede.

### Banners padrão (detalhes em `propostas-visuais.html`)

Os quatro modelos novos usam as fotos, os preços e as cores da própria loja:

- **A. Produto em foco:** um produto com preço e pontos.
- **B. Colagem de categoria:** três produtos de uma categoria.
- **C. Aviso com textura do segmento:** não precisa de foto.
- **D. Pontos:** só com campanha ativa.

**Primeira entrega sem mudar o backend.** O contrato atual aceita sete modelos fixos (`robot`, `offers`, `arrivals`, `promotion`, `featured`, `discover`, `easy`). A vitrine pode desenhar esses mesmos modelos no estilo novo, usando os produtos em destaque. Por exemplo, `robot` e `featured` viram "Produto em foco", `arrivals` vira "Colagem" e `offers`, `promotion`, `discover` e `easy` viram "Aviso". As lojas já publicadas mudam de visual sem republicar.

**Depois, com backend.** Para o lojista escolher quais produtos entram em cada banner, é preciso um campo novo no slide (`productIds`) validado em `storefront-layout.js` e um deploy de Functions.

**Segmentos:** doceria, moda, mercado, pet shop, festas e beleza. Cada preset traz paleta, fonte dos títulos, textura e textos prontos. Tudo continua editável, e o contraste segue conferido por `store-kit.js`.

## 5. Contrato necessário com o sistema de campanhas (para alinhar com o Codex)

Proposta. Nomes e formatos ficam para a decisão conjunta. Tudo passa por Functions; o navegador não lê nem grava coleções de campanha.

**Publicado no documento público da loja** (sem dado de cliente):

```
loyalty: { enabled: true, programName: "Clube Aurora", unitLabel: "pontos" }
items[].pointsPrice: 400           // inteiro; ausente = não resgatável
items[].variants[].pointsPrice     // opcional
```

**Leitura pelo cliente identificado** (`catalogToken` + `sessionToken`; a Function tira empresa e cliente da sessão):

```
getCustomerLoyalty -> { firstName, maskedPhone, programs: [{ campaignId, name, unitLabel,
  balance, pendingBalance, expiring: [{ amount, at }] }], asOf }
listCustomerLoyaltyStatement(campaignId, cursor) -> { entries: [{ id, at,
  kind: earned|confirmed|reversed|redeemed|expired|adjusted, amount, label, status }], next }
listCustomerRedemptions(cursor) -> { redemptions: [{ id, orderId, publicOrderNumber, at, points, status, items }] }
```

**Resgate** (idempotente pela chave enviada):

```
requestPointsRedemption({ catalogToken, sessionToken, idempotencyKey,
  items: [{ catalogItemId, quantity }], serviceModeId })
```

Passos do resgate:

1. **Responsável: motor (Codex).** Confere o preço em pontos no servidor e o saldo disponível, e então reserva os pontos (`hold`).
2. **Responsável: loja.** Cria o pedido online com `paymentMode: "points"`, `total: 0` e `pointsTotal`, e reserva o estoque.
3. **Responsável: motor e loja, no mesmo commit, ou motor com compensação.**
   - Na conclusão do pedido pelo lojista, o `hold` vira `redeemed`.
   - No cancelamento ou na expiração, o `hold` é liberado.

**O que o motor precisa garantir:**

- saldo nunca negativo;
- `hold` com prazo igual ao da reserva de estoque (30 minutos), mais a revisão;
- idempotência por `operationId` do pedido;
- estorno quando a venda for desfeita;
- escopo por empresa e, se o Codex decidir, por espaço.

**Decisão pendente:** onde mora o preço em pontos.

- **Opção 1, no cadastro do produto.** Vale também para troca no balcão.
- **Opção 2, na apresentação da loja.** Vale só no online, e cada espaço pode ter um preço.

Minha sugestão é a opção 1, com projeção na loja, mas a decisão é conjunta com o motor. Também é preciso saber se as recompensas que já existem (`rewards`, `pointsCost`) somem ou passam a apontar para produtos.

## 6. Plano de implementação por etapas

| Etapa | O quê | Backend? | Depende de |
| --- | --- | --- | --- |
| 0. Fechar o portal antigo | Leitura autorizada para confirmar se existe catálogo antigo sem vínculo. Remover `identifyCatalogCustomer` e fechar a leitura de `campaignProgress`, `portalProfiles` e `portalSessions`. Ativar App Check nas Functions públicas | Sim (Rules e Functions) | Sua autorização de deploy |
| 1. Nova vitrine | Direção aprovada, novo desenho dos sete modelos de banner com os produtos, remoção das artes 3D e correção de V1 a V8. Mesmas telas, mesmo contrato, mesmos testes (`audit-loja-online-v3*.cjs`) | Não (só GitHub Pages) | Aprovação visual |
| 2. Painel | Presets por segmento e escolha de produtos por banner | Sim (`storefront-layout.js`, um campo novo) | Etapa 1 |
| 3. Cliente identificado | Sessões próprias, convite pelo WhatsApp do lojista, pedido de acesso com resposta uniforme, "Meus pontos" e "Meus pedidos" pelo servidor, desconectar aparelhos | Sim (Functions e coleção só do servidor) | Etapa 0 e contrato de leitura com o Codex |
| 4. Preço em pontos e resgate | Campo de preço em pontos, cards e filtro, ficha com "Trocar", pedido de resgate integrado à reserva e histórico de trocas | Sim | Motor do Codex pronto para `hold` e `redeemed` |
| 5. Código automático (opcional) | WhatsApp oficial com SMS de reserva | Sim, e custo por envio | Decisão de custo |

Cada etapa terá:

- testes no emulador (Rules e Functions);
- roteiro no navegador em 360, 390, 412, 768 e 1440 px;
- capturas só com dados fictícios;
- publicação somente com sua autorização.

## 7. Decisões que preciso de você

1. Qual direção visual: **1 Vitrine Clara** (recomendada), 2 Balcão do Bairro ou 3 Prateleira?
2. Aprova os quatro modelos de banner e os seis segmentos?
3. Acesso do cliente na V1: **link enviado pelo lojista, sem custo** (recomendado), ou código automático pelo WhatsApp, com custo por envio?
4. A sessão do cliente pode durar 90 dias no aparelho?
5. Autoriza a etapa 0 (fechar o portal antigo), com uma leitura de produção só para conferência?

## Fontes de custo

- [Meta: preços da WhatsApp Business Platform](https://developers.facebook.com/docs/whatsapp/pricing)
- [Sleekflow: tabela de preços da API do WhatsApp](https://help.sleekflow.io/pt_BR/whatsapp/pricing)
- [Authgear: preços da API do WhatsApp em 2026](https://www.authgear.com/post/whatsapp-api-pricing)
- [Google Cloud: preços do Identity Platform](https://cloud.google.com/identity-platform/pricing)
