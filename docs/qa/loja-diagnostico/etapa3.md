# Loja online: etapa 3 (banners universais, editor, acesso do cliente e segurança)

Nada foi publicado, nada mudou em produção e nada foi enviado ao GitHub. Todas as lojas, clientes, telefones e fotos são fictícios.

## Como ver

- **Editor de banners com a loja ao lado:** `v3/editor.html`. Tudo o que se muda no editor aparece na hora na prévia do celular e do computador. No topo dá para trocar a loja de exemplo (6 segmentos) e ligar ou desligar a fidelidade.
- **Loja:** `v3/index.html` (os mesmos parâmetros da etapa 2: `seg`, `pontos`, `login`).
- **Capturas:** `capturas-v3/`, 18 telas (editor no computador e no celular, loja nos 6 segmentos, loja sem fidelidade).

Para abrir localmente, sirva a pasta do repositório com qualquer servidor estático e acesse `docs/qa/loja-diagnostico/v3/`.

## 1. Quatro modelos universais, mais a arte própria

Os banners por segmento acabaram. Qualquer loja usa os mesmos modelos e muda só fotos, textos e cores.

| Modelo | Para que serve |
|---|---|
| Texto e imagem | Texto de um lado e foto do outro. A foto pode ficar à esquerda ou à direita, ocupando a metade ou em um cartão. |
| Imagem em destaque | Foto ocupando o banner, com o texto por cima. Uma sombra feita com a cor de fundo garante a leitura. O texto pode ficar à esquerda, no centro ou embaixo. |
| Promoção | Chamada grande e uma ou duas fotos de produto. O desconto aparece sozinho quando o produto tem preço "de". |
| Fidelidade | Mostra o saldo da cliente e os produtos que já cabem nos pontos. Só existe quando a empresa usa fidelidade. |
| Arte própria | A arte pronta do lojista, inteira. Um ponto de foco escolhe o que fica visível em cada tela. |

Uma loja pode usar só um modelo, ou nenhum. São até 8 banners, cada um com um botão de ligar e desligar, e podem ser reordenados.

## 2. O editor

Criar um banner leva quatro passos: escolher o modelo, a foto, o texto e a cor. O editor já começa preenchido com o produto em destaque da loja (na Promoção, com os produtos em oferta), um título sugerido e as cores da marca. Na maioria dos casos basta trocar o título.

- **Foto:** de um produto da loja (um toque) ou enviada do aparelho. A foto enviada é reduzida sozinha para carregar rápido. O enquadramento é feito arrastando um ponto sobre a foto e com um controle de aproximação. A foto nunca deforma.
- **Textos:** texto superior, título, descrição e botão, todos com limite de tamanho e sugestões prontas.
- **Destino do botão:** produto, categoria, catálogo, ofertas ou fidelidade.
- **Cores:** paletas prontas (Marca, Claro, Escuro, Neutro, Pontos e Da foto, que tira a cor da imagem). Todas passam no teste de leitura.
- **Uma arte para celular e computador:** o banner mantém a mesma proporção em qualquer tela. No celular, a descrição se esconde quando faltaria espaço, e o título nunca some.

O editor confere cada banner e avisa em linguagem simples:

- **Contraste:** se a cor do texto ficar ilegível, a loja troca sozinha por preto ou branco, e o editor oferece um botão "Corrigir".
- **Título longo:** avisa quando o título seria cortado no celular ou no computador e sugere o tamanho máximo.
- **Foto pequena:** avisa quando a foto tem menos de 1200 px e ficaria borrada no computador.
- **Destino que deixou de existir:** se o produto esgotou, a categoria ficou vazia, não há ofertas ou a fidelidade foi desligada, o botão leva ao catálogo, e o editor diz isso.
- **Banner de fidelidade sem programa:** fica oculto na loja, e o editor mostra "Fica oculto: a fidelidade está desligada".

![Editor no computador](capturas-v3/d-editor.jpg)
![Avisos de contraste e de título cortado](capturas-v3/d-editor-avisos.jpg)
![Editor no celular](capturas-v3/m-editor.jpg)

O botão "Publicar" do protótipo não publica nada. O rascunho fica só no navegador.

## 3. Visual da loja

A estrutura é a mesma para todos os segmentos. Saíram as fontes e as molduras próprias de cada segmento. A personalidade vem do logo, da cor da marca, das fotos e dos banners. No celular, o banner tem cerca de 140 px de altura, então a primeira fileira de produtos continua na primeira tela. No computador, dois banners aparecem lado a lado (ou um só, mais baixo e largo).

![Loja de acessórios com arte própria](capturas-v3/m-loja-acessorios.jpg)
![Loja sem fidelidade](capturas-v3/d-loja-sem-fidelidade.jpg)

## 4. O que já ficou pronto no código (local, ainda não ligado à loja real)

- **Banners:** uma única peça desenha os banners na loja, no editor e no protótipo, com o mesmo visual (`js/loja/storefront-banners.js` e `css/storefront-banners.css`).
- **Servidor:** passou a aceitar o novo formato e recusa banner sem título, cor inválida, link sem HTTPS, foto de fora da loja ou produto que não é da loja. O formato atual continua aceito sem mudança. Os banners atuais podem ser convertidos, e a arte própria de cada loja é preservada.
- **Na loja publicada:** banners desligados não aparecem. Os de fidelidade somem quando o programa está desligado.
- **Testes:** 10 testes automáticos, todos passando.

Falta ligar isso à loja real e ao painel do lojista. Isso fica para depois da aprovação visual.

## 5. Acesso do cliente (preparado e testado, não publicado)

O serviço foi escrito e testado no emulador. Ainda não é chamado por nenhuma tela.

- **Primeiro acesso:** o lojista gera, no cadastro da cliente, um link de uso único válido por 24 h e o envia pelo próprio WhatsApp. Pelo link, a cliente cria a própria senha. Um link novo cancela o anterior.
- **Entrar:** telefone e senha. A mensagem de erro é a mesma para telefone sem conta e para senha errada, para não revelar quem é cliente. A sessão dura até 90 dias.
- **Esqueci a senha:** a resposta é sempre igual. O pedido aparece no painel do lojista, que gera um link novo. Cada rede pode fazer no máximo 5 pedidos a cada 15 minutos.
- **Nova senha:** só depois da troca efetiva, os links antigos e as sessões abertas em todos os aparelhos deixam de valer.
- **Proteção contra tentativas sem trancar a cliente:**
  - 5 erros seguidos travam só o aparelho que errou, por 15 minutos.
  - Muitos erros da mesma rede travam aquela rede.
  - Se alguém tentar a conta de muitos aparelhos diferentes, os aparelhos novos passam a ter 1 tentativa por minuto, enquanto os aparelhos onde a cliente já entrou continuam livres. Assim um terceiro não consegue trancar a cliente para fora.
- **Senhas:** guardadas de forma irreversível. A senha precisa ter 8 caracteres ou mais e não pode ser o próprio telefone nem uma sequência como 12345678.
- **Mesma base de clientes:** a conta é ligada ao cadastro de clientes que já existe na VECONI. Se o telefone da cliente mudar no cadastro, o telefone antigo deixa de entrar. Um telefone só pode entrar em uma conta por empresa. As empresas não se enxergam.
- **Ninguém lê senhas pelo app:** nem visitantes nem o próprio lojista conseguem ler ou gravar senhas, links ou sessões. Só o servidor.
- **Testes:** 9 testes no emulador, todos passando. Eles cobrem cada item acima.

## 6. Segurança: etapa 0 (preparada e testada, não publicada)

**O que muda:** sem login, ninguém consegue mais ler os perfis, o progresso, as sessões e os pedidos de resgate gravados nos catálogos antigos. Também não dá mais para criar pedido de resgate por eles. A equipe da própria empresa continua consultando esses dados.

**O que foi conferido no emulador (5 testes, todos passando):**
- as lojas atuais, os links antigos e os links curtos continuam como estão;
- os pedidos existentes continuam iguais: só a equipe lê e só o servidor grava;
- outra empresa não lê os dados.

**Comparação com as regras atuais da main:** a bateria completa de regras foi rodada com as duas versões. As 81 falhas que aparecem já existiam e são exatamente as mesmas nas duas, então a mudança não criou nenhuma falha nova.

**Para publicar:** só as regras do Firestore, com autorização.

Observação: um teste de tela do CRM falha porque procura um texto que não existe mais no código. Ele também falha na main e não tem relação com a loja.

## 7. Os 5 catálogos antigos

Eles não são usados:
- nunca receberam pedido;
- a última alteração foi em 28/09/2026;
- nenhum link curto aponta para eles;
- a empresa dona não tem loja atual;
- a página da loja de hoje já recusa esses links e mostra "Esta loja antiga foi desativada".

Nenhum foi desativado ou apagado. A lista com os identificadores ficou só no computador, fora do repositório.

## 8. Integração com o Codex

O acesso do cliente não cria uma segunda base de clientes nem um sistema de pontos paralelo:

- **O que a sessão entrega:** o identificador da cliente no cadastro que já existe.
- **O que o Codex fornece:** saldo, extrato, campanhas e resgates, a partir desse identificador, pelo contrato compartilhado: preço em pontos do produto e pedido pago com pontos.
- **O que a loja faz:** só mostra essas informações e envia o pedido.

## 9. Próximas decisões

1. **Aprovação visual:** aprovar o editor e a loja a partir desta demonstração.
2. **Etapa 0:** autorizar a publicação das regras.
3. **Banners:** ligar o novo formato à loja real e ao painel, substituindo o editor atual com a conversão automática dos banners existentes.
4. **Acesso do cliente:** criar as funções no servidor, o botão "Gerar link de acesso" no cadastro da cliente, a lista de pedidos de nova senha no painel e as telas de entrar na loja. Isso exige uma chave secreta nova no servidor e a limpeza automática dos registros de tentativas.
