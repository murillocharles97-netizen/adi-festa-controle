# Aviso de pedido novo com o app fechado (proposta, não implementada)

V242.27 · Loja Online. Esta é a parte da Etapa 4 que exige mudança estrutural. Ela foi pedida "apresentada separadamente antes de implementar".

## O que já funciona na V242.27 (sem custo novo)

- Com o app aberto, o pedido novo chega pela atualização automática que já existe (o sinal `syncMetadata/last-sync` que o servidor grava a cada pedido). Não foi criado nenhum ouvinte nem consulta nova.
- O aviso aparece na tela ("Novo pedido na loja", com "Ver pedido"), vibra no celular e mostra o contador no menu, no título da aba e no ícone do app instalado (Badging API, quando o aparelho permite).
- Pedidos ainda não vistos ficam marcados com "Não visto" até alguém abrir o pedido.

## O que falta: aviso com o app fechado

O caminho gratuito é o Firebase Cloud Messaging (FCM) com Web Push. A VECONI já usa Firebase, e o FCM não cobra por mensagem.

| Peça | O que muda | Onde |
|---|---|---|
| Chave VAPID | Gerar no console do Firebase (uma vez) | Configuração do projeto |
| Service worker | Receber e mostrar a notificação (`push`, `notificationclick` abrindo `#/pedidos`) | `service-worker.js` (na frente do Codex: combinar antes) |
| Permissão | Botão "Receber aviso de pedidos" em Configurações. Nunca pedir sozinho ao abrir o app. | Painel |
| Registro do aparelho | Guardar o token por pessoa e aparelho, sem dado do cliente | `businesses/{id}/members/{uid}/pushTokens/{tokenHash}` + regras |
| Envio | No gatilho que já grava o pedido, mandar um aviso para quem pode ver pedidos daquele Espaço | Function (deploy com autorização) |
| Limpeza | Apagar tokens recusados pelo FCM | Mesma Function |

### Limites que o lojista precisa saber

- **Android (Chrome):** funciona com o app instalado ou só no navegador.
- **iPhone:** só com o app instalado na tela de início (iOS 16.4 ou mais novo) e depois de a pessoa tocar em "Permitir".
- O texto do aviso não leva nome nem telefone do cliente, porque aparece na tela bloqueada. Vai só "Novo pedido · R$ 42,00 · Loja Centro".

### Custo e risco

- FCM: sem custo por mensagem. A Function envia uma mensagem por pedido e por aparelho autorizado.
- Leituras: uma leitura dos tokens da equipe por pedido novo.
- Toca o service worker, que está na frente de desempenho do Codex. Por isso a proposta fica separada e precisa de: (1) autorização para o deploy da Function e das regras; (2) alinhamento com o Codex sobre o service worker.

### Ordem sugerida

1. Chave VAPID e regras dos tokens (deploy de regras).
2. Service worker com `push` e `notificationclick` (junto com a frente do Codex).
3. Botão de permissão em Configurações e registro do token.
4. Envio na Function do pedido (deploy de Functions pelo caminho de sempre).
5. Teste em Android e iPhone instalados, com loja e dados fictícios.
