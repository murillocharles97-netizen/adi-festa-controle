# V242.20 — Recebimentos de Fiado mais rápidos

## Candidata

- Base `7967c46` (V242.19), que é a main remota em 2026-12-05.
- Versão V242.20, cache `veconi-v24220-recebimentos-v1`, `clientRelease=242`.
- O HTML, o precache e os imports de sincronização (`auth.js` e `firebase-ui.js`) usam o pin `24220-recebimentos`. O `storage.js` continua no pin `24219-venda`.
- Commits:
  - `c0c8463`: recebimento mais rápido;
  - `5fc845b`: confirmação junto à gravação;
  - `d57d06e`: recebimento retido sem travar outros clientes;
  - `bbf65ea`: orientações na tela;
  - mais esta nota.
- A mensagem do `c0c8463` ainda cita o reuso da rota por 15 s. Esse reuso foi removido no `5fc845b`.
- A única Function alterada é `commitOperationalSync`. As Rules, os índices e as demais Functions têm o mesmo conteúdo da V242.19.

## O que muda

- **Rota a cada toque.** A rota do recebimento é lida de novo em todo toque, em paralelo com a capacidade do servidor e com a conta do Espaço. Se o saldo ou a origem mudou, o toque é recusado e nada é gravado.
- **Recibo junto com a gravação.** O `commitOperationalSync` aceita `paymentConfirmationVersion: 1`.
  - Depois da transação, ele roda a mesma leitura `payment_confirmation`, com as mesmas checagens de permissão e de valores, e devolve o recibo.
  - Se a leitura falha, a resposta fica igual à da V242.19.
  - Apps antigos não pedem o recibo, e servidores antigos ignoram o pedido.
- **Uso do recibo no aparelho.** O recibo fica só em memória, para um único uso, por até 60 s, preso a usuário, empresa e geração.
  - Só a tela de confirmação o usa, e só se pagamento, operação, cliente e escopo baterem.
  - Para compartilhar, o app sempre lê o servidor de novo.
- **Envio imediato.** O recebimento vai para a fila na hora, sem os 500 ms de espera.
- **Recebimento retido não trava outros clientes.** Um recebimento retido para conferência continua segurando o mesmo cliente, a mesma venda e a ordem de estoque. Deixou de segurar vendas e recebimentos de outros clientes que só compartilham um produto.
- **Orientações na tela:**
  - recusa por falha de conexão no toque: "Nada foi registrado. Verifique a conexão…";
  - recebimento retido: a tela mostra a orientação de conferência assim que a fila pausa o envio.
- **Sem mudança:** o recebimento sem resposta que o servidor dá como ausente continua indo para conferência e nunca é reenviado sozinho.

## Validação em ambiente isolado

Tudo foi feito com o app real ligado aos Emulators de Auth, Firestore e Functions, com dados fictícios. O roteiro está em `scripts/audit-receipt-emulator-v24220.cjs`.

Tempo do toque até "Pagamento recebido", em ms:

| Cenário | V242.19 | V242.20 |
|---|---:|---:|
| Internet rápida | 1789–1896 | 890–1117 |
| Internet lenta | 10400–10500 | 3637–3753 |
| Resposta do servidor perdida | 3281 | 1575 |
| Clique duplo (1 pagamento) | 1935 | 1064 |

Chamadas ao servidor depois do toque:

| Internet | V242.19 | V242.20 |
|---|---:|---:|
| Rápida | 9 | 4 |
| Lenta | 13 | 4 |

Etapas em sequência até a confirmação: 8 na V242.19 e 2 na V242.20 (rota e conta em paralelo, depois a gravação com o recibo).

Internet instável, 6 execuções:

| | V242.19 | V242.20 |
|---|---|---|
| Confirmados | 1 (18,4 s) | 3 (6,5–8,9 s) |
| Recusados no toque | 4 | 1 |
| Sem confirmação na tela | 1, aplicado no servidor | 2, não aplicados e em conferência |

Nenhuma execução teve pagamento duplicado ou saldo divergente.

Outros cenários:
- **Dois aparelhos no mesmo cliente:** o segundo toque é recusado; fica um só pagamento e o saldo certo.
- **Venda fiado nova depois de um recebimento retido de outro cliente, com o mesmo produto com estoque:**
  - a venda confirma em cerca de 1,3–1,6 s;
  - o servidor fica com um pagamento por operação;
  - os saldos de todos os clientes batem;
  - o estoque é igual ao inicial menos as vendas, com um movimento por venda;
  - o recebimento retido fica preservado neste aparelho, sem aplicar.
- **Compatibilidade:**
  - app V242.19 com a Function nova: confirma pela leitura de sempre;
  - app V242.20 com a Function da V242.19: 5 de 5 confirmados pela leitura.

Testes:
- Testes de serviço no Emulator: 62 aprovados.
- Suíte geral:
  - js: 1.296/1.361, com as mesmas 65 falhas da base;
  - cjs: 1.280/1.335, com as mesmas 54 falhas da base;
  - falhas comparadas por nome.
- Lint e build: 594 arquivos.

## Publicação futura

A publicação depende de autorização.
1. Confirmar de novo a main remota.
2. Procurar dados reais em cada commit do intervalo.
3. Publicar a partir do repositório sanitizado.
4. Publicar primeiro a Function `commitOperationalSync`, sozinha, com a proteção das variáveis de ambiente. Guardar o pacote atual como rollback.
5. Depois, o frontend pelo GitHub Pages.
6. Validar a versão servida e as variáveis de ambiente da Function.

A ordem é segura nos dois sentidos, porque cada versão do app funciona com qualquer uma das duas Functions.
