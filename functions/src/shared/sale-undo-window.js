'use strict';
// "Desfazer venda" (atalho da última venda, 5 minutos).
// O prazo vale para o momento em que a pessoa desfez a venda, gravado na própria operação
// (deletedAt da venda no envelope), e não para a hora em que uma conexão instável deixou a
// operação chegar ao servidor. Os dois horários vêm do aparelho de quem vendeu e desfez, então a
// diferença entre eles não depende do relógio do servidor.
// Continuam exigindo o cancelamento canônico com motivo:
// - quem não registrou a venda;
// - horário futuro ou anterior à venda;
// - desfazimento depois de 5 minutos;
// - entrega com mais de 7 dias.
// Última venda do Espaço: no desfazimento imediato, a venda precisa ser a mais recente, como antes.
// No atrasado, precisa ter sido a mais recente quando a pessoa desfez. Vendas registradas depois
// disso (por exemplo, em outro aparelho, enquanto este estava sem conexão) não impedem a entrega.
// As demais regras do atalho (sem recebimento, baixas originais) não mudam.
const WINDOW_MS = 5 * 60 * 1000;
const SKEW_MS = 30 * 1000;
const DELIVERY_MS = 7 * 24 * 60 * 60 * 1000;
const LATER_SALES_LIMIT = 50;

function millis(value) {
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value) return Date.parse(value);
  return NaN;
}

// occurred: data da venda original; requested: deletedAt do desfazimento; received: hora do servidor.
function decide({occurred, requested, received, sameActor}) {
  if (!Number.isFinite(occurred) || !Number.isFinite(received) || occurred > received + SKEW_MS) return {allowed: false, delayed: false};
  if (received - occurred <= WINDOW_MS) return {allowed: true, delayed: false};
  if (sameActor !== true || !Number.isFinite(requested)) return {allowed: false, delayed: false};
  const elapsed = requested - occurred;
  if (elapsed < -SKEW_MS || elapsed > WINDOW_MS || requested > received + SKEW_MS || received - requested > DELIVERY_MS)
    return {allowed: false, delayed: false};
  return {allowed: true, delayed: true};
}

// docs: vendas do Espaço em ordem decrescente de data, como {id, at} (at em ms).
// Venda sem data legível, ou que pode ter ocorrido antes do desfazimento, mantém a recusa.
function lastSaleWhenUndone({saleId, delayed, requested, docs}) {
  if (!delayed) return docs[0]?.id === saleId;
  for (const doc of docs) {
    if (doc.id === saleId) return true;
    if (!Number.isFinite(doc.at) || !Number.isFinite(requested) || doc.at <= requested + SKEW_MS) return false;
  }
  return false;
}

module.exports = {decide, millis, lastSaleWhenUndone, WINDOW_MS, SKEW_MS, DELIVERY_MS, LATER_SALES_LIMIT};
