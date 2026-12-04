# V242.19 — Desempenho da experiência de venda

Base `484feca` (V242.18.2). Desenvolvimento em `codex/v24219-experiencia-venda`.

## Implementação

- A busca de produtos e clientes agrupa as entradas no próximo quadro. O catálogo mantém os cartões montados quando os resultados visíveis e a paginação coincidem. O seletor normaliza o diretório uma vez por abertura, sob demanda. Trocas de rota, sessão, empresa, geração ou Espaço invalidam o trabalho atrasado conforme o contexto.
- A sacolinha mobile recebe uma atualização específica do carrinho. A abertura e o fechamento usam um único manipulador. O carrinho reaproveita a cotação da montagem, conserva o cartão de cliente sem mudanças e evita consultar benefícios para venda avulsa.
- A primeira venda seguinte reutiliza Vender quando o recibo pertence à mesma tela e ao mesmo contexto. Isso vale para Nova venda no mobile e Concluir no recibo de uma venda recém-gravada no desktop. O recibo permanece atrás da gravação durável e sinaliza quando há sincronização pendente.
- A normalização local reutiliza os objetos de clientes que acabou de criar, dispensando uma segunda cópia. A gravação, as revisões e a fila conservam a transação existente.

## Medições

Chrome headless no Windows. Mobile escuro, 390 × 844, CPU 4×, rede de 80 ms e 200 kB/s. Desktop claro, 1440 × 950, CPU e rede sem limitação. Três rodadas por versão, dispositivo e volume, com a ordem da comparação alternada. Bases fictícias de 25, 400 e 2.000 clientes e produtos, além dos registros fixos da fixture. Há 50, 1.200 e 5.000 vendas sintéticas respectivamente.

Tempos em ms, da ação a duas oportunidades de pintura. O intervalo é mín–máx da base grande. A confirmação inclui a espera pela gravação local e montagem do recibo. A coluna de espera residual mede apenas um `DB.flush()` depois do recibo.

### Mobile escuro

| Ação | Pequena | Média | Grande | Intervalo, grande |
|---|---:|---:|---:|---|
| Abrir Vender | 303 → 304 | 323 → 328 | 321 → 337 | 318–350 → 313–358 |
| Buscar por nome | 182 → 62 | 175 → 62 | 177 → 66 | 177–191 → 65–70 |
| Busca sem resultado | 304 → 46 | 228 → 46 | 185 → 47 | 173–283 → 46–61 |
| Buscar por EAN | 276 → 40 | 290 → 40 | 366 → 40 | 165–400 → 40–46 |
| Adicionar produto | 81 → 66 | 72 → 63 | 89 → 64 | 70–94 → 57–65 |
| Abrir sacolinha | 130 → 128 | 121 → 114 | 120 → 120 | 119–132 → 114–128 |
| Alterar quantidade | 61 → 61 | 65 → 61 | 64 → 54 | 60–64 → 54–55 |
| Aplicar desconto geral | 72 → 56 | 75 → 59 | 76 → 60 | 73–76 → 57–64 |
| Alterar quantidade com desconto | 58 → 58 | 58 → 53 | 58 → 51 | 58–60 → 50–63 |
| Abrir seletor de clientes | 182 → 152 | 176 → 149 | 190 → 156 | 183–202 → 155–156 |
| Buscar cliente no fim da base | 184 → 53 | 185 → 46 | 199 → 47 | 184–199 → 46–53 |
| Abrir/ajustar pagamento | 70 → 55 | 63 → 55 | 69 → 59 | 63–70 → 53–62 |
| Confirmar até o recibo | 244 → 220 | 366 → 324 | 711 → 650 | 674–712 → 648–661 |
| Espera residual de flush | 12 → 12 | 12 → 12 | 12 → 11 | 11–12 → 11–12 |
| Do recibo ao primeiro item seguinte | 424 → 122 | 404 → 103 | 457 → 98 | 378–551 → 93–122 |

### Desktop claro

| Ação | Pequena | Média | Grande | Intervalo, grande |
|---|---:|---:|---:|---|
| Abrir Vender | 77 → 82 | 91 → 83 | 99 → 99 | 98–99 → 99–101 |
| Buscar por nome | 142 → 25 | 147 → 24 | 153 → 33 | 149–158 → 31–39 |
| Busca sem resultado | 138 → 19 | 144 → 19 | 138 → 19 | 137–145 → 19–26 |
| Buscar por EAN | 144 → 26 | 144 → 26 | 144 → 26 | 144–158 → 26–26 |
| Adicionar produto | 19 → 21 | 21 → 23 | 19 → 22 | 17–23 → 21–22 |
| Abrir sacolinha | 26 → 26 | 33 → 33 | 40 → 40 | 40–47 → 40–41 |
| Alterar quantidade | 19 → 19 | 19 → 19 | 19 → 19 | 19–26 → 19–19 |
| Aplicar desconto geral | 22 → 21 | 20 → 21 | 26 → 21 | 20–27 → 21–22 |
| Alterar quantidade com desconto | 17 → 17 | 18 → 17 | 17 → 17 | 17–17 → 17–18 |
| Abrir seletor de clientes | 32 → 33 | 32 → 32 | 33 → 33 | 32–33 → 32–54 |
| Buscar cliente no fim da base | 164 → 26 | 164 → 26 | 164 → 26 | 164–164 → 25–37 |
| Abrir/ajustar pagamento | 27 → 30 | 30 → 30 | 30 → 28 | 28–32 → 27–32 |
| Confirmar até o recibo | 55 → 53 | 82 → 82 | 179 → 172 | 173–236 → 172–179 |
| Espera residual de flush | 12 → 12 | 12 → 12 | 12 → 13 | 11–12 → 12–13 |
| Do recibo ao primeiro item seguinte | 223 → 41 | 233 → 39 | 290 → 36 | 266–298 → 34–38 |

Na base grande, abrir a sacolinha mobile teve mediana de 120 ms nos dois lados e caiu de 9,90 para 4,59 ms de JavaScript. Na confirmação mobile, o bloqueio acumulado acima de 50 ms por tarefa foi de 462 para 431 ms. A preparação e a comparação da base antes da escrita continuam o principal custo. No microensaio Node de `DB.prepare`, 13 amostras úteis por volume, a mediana foi 0,17 → 0,16 ms, 3,08 → 2,65 ms e 14,61 → 14,39 ms, com saídas normalizadas idênticas. Os intervalos se sobrepõem. Esse ensaio cobre normalização, sem IndexedDB.

O heap pontual ao concluir na base grande ficou em 30,33 → 30,49 MB no mobile e 30,25 → 30,66 MB no desktop. Depois de adicionar o primeiro item seguinte, ficou em 26,98 → 35,60 MB e 24,57 → 35,99 MB respectivamente, sem coleta forçada. O novo caminho conserva a rota. A leitura pontual mede a memória no momento da ação e ainda requer observação em uso prolongado no Android.

### Interações adicionais na base média

Três rodadas por lado. O fechamento mede o início da resposta visual, com a animação de saída preservada.

| Ação | Mobile escuro, ms | Desktop claro, ms |
|---|---:|---:|
| Remover desconto | 78 (75–82) → 59 (54–61) | 27 (26–27) → 23 (17–24) |
| Selecionar cliente | 139 (127–141) → 154 (144–157) | 30 (23–30) → 32 (30–114) |
| Fechar sacolinha | 42 (40–69) → 31 (31–36) | 13 (12–19) → 18 (17–18) |

A seleção de cliente ainda monta os elementos associados à conta e à forma de pagamento. A mediana mobile aumentou 15 ms neste recorte. O ganho da busca do cliente ocorre antes dessa etapa.


## Reprodução

```powershell
$env:VECONI_BENCH_BASE_REF = '484feca'
$env:VECONI_BENCH_PROFILE = 'mobile-dark,desktop-light'
$env:VECONI_BENCH_ROUNDS = '3'
node scripts/audit-performance-selling-v24219.cjs
```

Os JSON de tempo, tarefas longas, heap e layout ficam na pasta temporária, configurável com `VECONI_BENCH_OUTPUT`. Para as verificações de abertura/fechamento rápido, offline e conclusão durável, rode com `VECONI_BENCH_SIDE=candidate` e `VECONI_BENCH_EDGES=1`. Para conferir uma largura específica, use `VECONI_BENCH_WIDTH`. A fixture usa IndexedDB real e fila em memória. Ela confirma o registro da venda e seu identificador no dispositivo. A validação do protocolo de fila e da retentativa vem dos testes de regressão.

## Verificação

- 36 jornadas pareadas confirmaram valores, estoque, Espaço, quantidade e venda gravada com seu ID de operação. O controle offline verificou fechamento e reabertura da sacolinha, duas tentativas rápidas, botão desabilitado durante a espera por `DB.flush`, recibo somente após a gravação e sincronização explicitamente pendente. Rodadas nos dois temas em 360, 390, 412, 768 e 1440 px.
- Os laboratórios existentes validaram descontos em reais, porcentagem e total manual, combinação com desconto individual, edição de preço e quantidade, estoque, recibo, WhatsApp, Pix, dinheiro e cartão. O teste de Crediário foi repetido usando o seletor real nos dois lados. A fixture antiga selecionava diretamente uma opção ainda ausente do controle nativo mobile.
- O roteiro funcional de Vender da V242.15 confirmou busca e leitura de EAN, variantes, Fiado, filtros preservados, rascunho, isolamento e atualização do estoque após venda.
- O laboratório de persistência V242.14 confirmou, com IndexedDB, transação abortada e retomada, ordem e preservação da fila, isolamento, estoque e recibos. O recorte de vendas, retentativa e persistência teve as mesmas 8 falhas da base e ganhou um caso de descarte de busca após saída da rota. A suíte geral teve 1.296 aprovações e as mesmas 65 falhas preexistentes, comparadas por nome.
- Lint, build, pacote público de 296 arquivos, contenção 65/65 e identidade do PWA 5/5 aprovados.
- Participaram Performance, Arquitetura, Mobile/PWA e QA. O Android físico e a confirmação pela nuvem de uma venda real ficam fora da validação local.

## Publicação futura

A candidata local mantém a identidade de desenvolvimento da V242.18.2. Para publicar, alinhar `APP_VERSION`, `GET_VERSION`, cache e referências de recursos dos quatro módulos JS alterados e ensaiar a atualização de uma instalação existente. O rollback é um novo commit de frontend e uma nova identidade de cache, preservando armazenamento, rascunhos e filas. A V242.19 permanece local.
