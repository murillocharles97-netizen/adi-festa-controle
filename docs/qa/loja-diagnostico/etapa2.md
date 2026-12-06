# Loja online: etapa 2 (protótipos, acesso do cliente, pontos e segurança)

Nada foi publicado, nada mudou em produção e nada foi enviado ao GitHub. Todos os dados, lojas, clientes e fotos são fictícios. As fotos são do Unsplash, de uso livre, e carregam por link.

## Como ver

- **Protótipo navegável:** `v2/index.html`. A faixa escura no topo troca o segmento (6 lojas), liga ou desliga a fidelidade, troca cliente conectada por visitante e leva a qualquer tela. Funciona no celular e no computador.
- **Galeria de banners:** `v2/banners.html` mostra 6 tipos × 6 segmentos, no tamanho de celular e de computador.
- **Capturas:** `capturas-v2/`, com 25 telas de celular (390 px) e 9 de computador (1440 px).

Para abrir localmente, sirva a pasta do repositório com qualquer servidor estático e acesse `docs/qa/loja-diagnostico/v2/`.

## 1. Visual: a direção "Vitrine"

Ponto de partida: a Vitrine Clara, mais enxuta.

| Parte | O que mudou |
|---|---|
| Primeira tela do celular | O cabeçalho (56 px) e as categorias (44 px) vêm antes de um banner baixo (144 px) com o próximo aparecendo pela borda. O primeiro produto começa em cerca de 315 px: a primeira fileira aparece inteira e a segunda começa a aparecer. Na página do produto, as categorias somem para a foto subir. ![](capturas-v2/m-inicio.jpg) |
| Cabeçalho | Logo e nome da loja, busca, sacola e o saldo de pontos (quando há fidelidade e a cliente entrou). No computador, a busca fica no centro. |
| Categorias | Abas de texto com sublinhado, sem pílulas coloridas. Rolam no celular. |
| Cards | A foto ocupa o card, sem bordas nem sombras. Nome em até 2 linhas, sem cortar. Preço em reais em destaque e "ou 500 pts" logo abaixo, em dourado. Selos discretos: Novo, -19%, Últimas 2, Esgotado. Botão "+" sobre a foto, que vira um ✓ ao adicionar. |
| Tipografia | Uma família só (Instrument Sans), usando a versão estreita nos títulos. Nos banners de cosméticos e acessórios entra uma serifada (Instrument Serif). |
| Cores | Fundo branco e cinzas neutros. A cor da loja aparece só nos botões principais, nos selos e na marca. Os pontos usam sempre o mesmo dourado em todas as lojas, para a cliente reconhecer "isto é ponto". |
| Produto | Foto grande, preço, quadro de pontos (com "Faltam X pts" e uma barra de progresso), variações, estoque, quantidade e a barra de compra fixa no celular. Retirada, entrega e reserva de 30 minutos ficam explicadas. ![](capturas-v2/m-produto-faltam-pontos.jpg) |
| Sacola e finalização | Gaveta lateral, com o seletor "Pagar com: Reais / Pontos". Finalização em uma página: dados, como receber e pagamento. O resumo fica ao lado no computador. |
| Navegação | No celular, uma barra escura aparece com o total da sacola quando há itens. No computador, a sacola fica no cabeçalho. |
| Animações | Só onde respondem a um toque: o "+" vira ✓, o número da sacola pulsa, a gaveta desliza, a barra de pontos se preenche. Os banners avançam sozinhos a cada 6 s e param quando a cliente toca. Tudo é desligado para quem pede menos movimento no aparelho. |

O que **não** muda: catálogo, produtos, variações, estoque, reserva, pedidos pelo WhatsApp ou registrados, status, personalização e publicação. É só o desenho das telas.

### Revisão de UX aplicada

Um agente revisor de UX/UI analisou as capturas. Entraram:

- botões de quantidade e de conta com 40 a 44 px;
- cinzas mais escuros, para dar contraste suficiente;
- "ou" em cinza e o número em dourado, para não confundir pontos com desconto;
- "Pagar com" no topo da sacola, com o preço em reais e em pontos de cada item;
- o filtro de pontos sem repetição, mostrando quantos produtos há em cada opção;
- "Saldo depois do resgate" em destaque;
- a data de validade do link logo no início da tela de primeiro acesso;
- textos mais claros no pedido de nova senha;
- um degradê escuro atrás do texto dos banners com foto.

O dourado dos pontos continua igual em todas as lojas, de propósito: é o sinal de "isto é ponto" que a cliente aprende uma vez.

## 2. Banners

Os banners são montados com os dados que o lojista já cadastrou: foto, nome e preço do produto, cor da loja, horário e descrição. Não precisa criar arte.

| Tipo | Conteúdo automático |
|---|---|
| Produto em destaque | Foto, nome, preço e pontos do produto escolhido |
| Ofertas | O maior desconto da loja ("Até 23% off") e as duas fotos com desconto |
| Novidades | Mosaico dos produtos marcados como novos, com a contagem |
| Fidelidade | Para a cliente conectada: quantos produtos já cabem no saldo dela. Para o visitante: um convite. Some quando a empresa não usa pontos. |
| Apresentação da loja | Foto de capa, nome, frase de boas-vindas, horário e retirada |
| Banner próprio | A arte enviada pelo lojista, como já funciona hoje |

Cada segmento muda o desenho do banner, não só a cor. Os segmentos são escolhidos pelo lojista ou deduzidos das categorias.

| Segmento | Moldura | Título |
|---|---|---|
| Cosméticos | Arco | Serifado |
| Roupas | Foto cheia | Letra estreita |
| Papelaria | Foto como adesivo inclinado | Letra comum |
| Alimentação | Prato redondo | Letra comum |
| Acessórios | Foto cheia | Serifado |
| Variedades | Mosaico | Letra comum |

Ver `v2/banners.html` e `capturas-v2/d-galeria-banners.jpg`.

**Compatibilidade:** hoje o servidor aceita 7 modelos de banner (`robot`, `offers`, `arrivals`, `promotion`, `featured`, `discover`, `easy`).

- Destaque, ofertas, novidades e apresentação podem reaproveitar 4 desses nomes, sem mexer no servidor. O `robot` deixa de ser o padrão.
- A fidelidade precisa de um modelo novo na lista do servidor: é uma mudança pequena.
- Para o lojista escolher *qual* produto vai no destaque, precisamos guardar o `productId` no banner.

## 3. Acesso do cliente: telefone e senha

### Primeiro acesso: o lojista envia o link

1. No cadastro da cliente na VECONI, o lojista toca em **Gerar link de acesso**. O link:
   - abre só a conta daquela cliente, naquela empresa;
   - vale por **24 horas** e funciona **uma vez**;
   - deixa de valer se o lojista gerar outro.
2. O lojista envia pelo **WhatsApp da própria loja**, com o texto já pronto. Isso não tem custo por envio.
3. A cliente abre o link, vê o primeiro nome e o telefone mascarado ("(11) 9••••-4821") e cria a senha.
4. A partir daí, ela entra sozinha com telefone e senha.

**Por que isso impede alguém de tomar a conta de outra pessoa:** nenhuma senha nasce só porque alguém digitou um telefone. A senha só pode ser criada com o link, e o link só chega ao WhatsApp que o lojista conhece. Quem digita o telefone de outra pessoa na tela "Entrar" recebe a mesma resposta de erro de qualquer tentativa, e sem link não consegue criar senha.

### Recuperação de senha, sem serviço pago

1. A cliente toca em **Esqueci minha senha** e informa o telefone.
2. A resposta é sempre a mesma, exista ou não a conta: "se houver conta, a loja vai enviar um link". Assim ninguém descobre quem é cliente.
3. O pedido aparece no painel do lojista. Ele confere e gera um link novo, igual ao de primeiro acesso.
4. A senha antiga continua valendo até a nova ser criada. Assim, um pedido feito por outra pessoa não bloqueia a cliente.
5. Um botão abre o WhatsApp da loja para a cliente avisar e agilizar.

### Demais casos

| Caso | Como fica |
|---|---|
| Alterar a senha | Na "Minha conta", pedindo a senha atual. Desconecta os outros aparelhos. |
| Sessão | Até **90 dias** em cada aparelho. A cliente vê os aparelhos conectados e pode sair de um ou de todos. O lojista também pode desconectar todos. Sai automaticamente ao trocar a senha, ao trocar o telefone ou se o cadastro for desativado. |
| Tentativas repetidas | Limite por aparelho e loja, como já existe hoje. Por conta: após 5 erros, espera de 15 minutos; após 10, 1 hora e um aviso no painel. A mensagem de erro é sempre a mesma. |
| Telefone repetido no cadastro | Só um cliente por telefone pode ter acesso. Ao gerar o link, o painel mostra o conflito e o lojista escolhe quem usa. Os pontos continuam separados por cliente. |
| Telefone compartilhado (família) | Um acesso por telefone. A outra pessoa pode ser cadastrada com outro número. |
| Troca de telefone | Só o lojista troca, no cadastro. Isso desconecta tudo e pede um link novo. A cliente não consegue trocar sozinha, para evitar que alguém assuma a conta. |
| Cliente sem cadastro | A compra como visitante continua igual. Um pedido de acesso de telefone desconhecido aparece no painel como "sem cadastro", e o lojista cadastra se quiser. Na primeira versão, a cliente não cria conta sozinha. |
| Isolamento | Contas, links e sessões ficam dentro de cada empresa, e a loja descobre a empresa no servidor. O mesmo telefone em duas empresas gera duas contas independentes. |

### O que reaproveita e o que fica de fora

- **Reaproveita:**
  - o cadastro de clientes que já existe, sem criar uma segunda base;
  - o telefone normalizado do cadastro;
  - o limite de tentativas das funções públicas;
  - o modelo de código aleatório do acompanhamento de pedido;
  - o campo `customerSessionToken`, que o pedido da loja já envia vazio.
- **Fica de fora:**
  - o login do Firebase para clientes, porque várias regras atuais aceitam "qualquer pessoa logada";
  - o portal antigo por telefone.
- **Custo:** zero por acesso.
  - A senha é protegida com `scrypt`, que já vem no Node.
  - O processamento cabe na cota gratuita das Functions.
  - Nenhum serviço externo.

Detalhe técnico, para a implementação: guardar só o resumo (hash) de cada link e de cada sessão; colocar o link depois do `#`, para não ir para registros de servidor; criar as coleções de credenciais, links e sessões dentro da empresa, com leitura e escrita bloqueadas para o aplicativo.

## 4. Pontos na loja

- **Onde fica o preço em pontos:** no cadastro do produto, preenchido pelo lojista, como você decidiu.
  - Produto sem preço em pontos não aparece como resgatável.
  - Não existe catálogo separado de recompensas.
- **Telas:**
  - card com "R$ 29,90 ou 500 pts";
  - filtro **Resgatáveis**, com "Cabem no meu saldo" quando a cliente entrou;
  - "Dá para resgatar" ou "Faltam X pts" no card e no produto;
  - botão "Resgatar com X pts";
  - sacola com "Pagar com: Reais / Pontos";
  - finalização do resgate;
  - "Resgate solicitado";
  - "Minha conta": saldo, a confirmar, perto de resgatar, extrato, campanhas, pedidos e resgates, com o andamento.
- **Sem pagamento misto:** a opção "Pontos" só liga quando **todos** os itens têm preço em pontos e o saldo cobre o total. Caso contrário, a tela explica o motivo. ![](capturas-v2/m-sacola-pontos.jpg)
- **Sem fidelidade:** desligada a fidelidade da empresa, somem o saldo, o filtro, os preços em pontos, o banner de fidelidade e as abas de pontos. Ver `m-inicio-visitante-sem-fidelidade.jpg` e `d-inicio-sem-fidelidade.jpg`.
- **Resgate:** é um pedido da loja pago com pontos.
  - Usa a mesma reserva de estoque de 30 minutos e o mesmo andamento de status.
  - Os pontos ficam reservados até a loja concluir.
  - Se a loja cancelar, os pontos voltam.
- **Comunicação definitiva:** aguarda o contrato do Codex. O protótipo usa números fictícios. O que a loja precisa receber está na seção 5 do `diagnostico.md`, agora com o preço em pontos vindo do cadastro do produto.

## 5. Segurança: consulta em produção, somente leitura

Feita em 06/12/2026, só com leitura. Nada foi alterado nem desativado.

| Verificação | Resultado |
|---|---|
| Regras publicadas | Iguais às do repositório (publicadas em 27/11) |
| Catálogos públicos | 19 no total. 5 são antigos (versões 4 e 5), não estão ligados a uma loja atual, não foram aposentados e estão ativos. |
| Progresso de campanha por telefone (`campaignProgress`) | **0 documentos** em todos os catálogos |
| Índice de telefone, sessões e pedidos de resgate do portal antigo | **0 documentos** |
| Perfis do portal antigo (`portalProfiles`) | 74 em 6 catálogos. **15** deles (3 catálogos, 1 empresa) abrem sem login: um teste sem login recebeu "permitido" (HTTP 200). Os outros 59 recusam. |
| O que esses 15 perfis mostram | Primeiro nome, telefone mascarado, lista de campanhas e de pedidos daquele momento. O endereço de cada um é um código aleatório de 48 caracteres e listar é proibido, então não dá para varrer nem adivinhar. Só quem já tinha o link consegue abrir. |
| Função antiga de identificação por telefone | Não funciona para nenhum catálogo atual |

**Conclusão:** hoje **não há pontos expostos por telefone**. O risco que sobra é a regra antiga: ela ainda permitiria ler progresso por telefone nesses 5 catálogos, caso algum aplicativo antigo voltasse a gravar ali.

**Plano de correção** (cada passo só com o seu GO):

1. **Regras:** bloquear leitura e criação nas subcoleções do portal antigo (`campaignProgress`, `portalProfiles`, `portalSessions`, `redemptionRequests`), com testes no emulador antes.
2. **Catálogos antigos:** fazer cópia de segurança e marcar os 5 como aposentados.
3. **Código:** remover a função `identifyCatalogCustomer` e o portal antigo (`js/catalog-portal.js`).
4. **Limpeza opcional:** fazer cópia de segurança e apagar os 74 perfis antigos e o campo `portalRefToken` dos clientes.
5. **Depois:** App Check nas funções públicas.

As evidências detalhadas ficaram só neste computador, fora do Git.

## 6. Plano de implementação

| Fase | Conteúdo | Depende de |
|---|---|---|
| 0 | Correções de segurança acima | Seu GO |
| 1 | Novo visual da loja e banners automáticos, sem mudar o servidor, exceto o modelo de fidelidade | Aprovação do visual |
| 2 | Acesso por telefone e senha: link do lojista, recuperação, sessões, painel do lojista e testes de segurança no emulador | Aprovação do fluxo |
| 3 | Pontos: campo no cadastro do produto, saldo, extrato, filtro e resgate | Contrato do Codex |
| 4 | QA no celular e no computador, liberação por empresa e depois para todas | Fases anteriores |

## 7. Decisões que preciso de você

1. **Visual:** aprovar esta direção ou dizer o que ajustar.
2. **Banners:** aprovar os 5 tipos automáticos e o próprio, e a variação por segmento.
3. **Acesso:**
   - o link vale 24 horas;
   - a sessão dura até 90 dias;
   - o bloqueio é de 15 minutos após 5 erros;
   - a cliente não cria conta sozinha na primeira versão.
4. **Segurança:** GO para a fase 0, passo a passo.
