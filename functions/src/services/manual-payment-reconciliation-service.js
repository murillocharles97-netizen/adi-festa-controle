'use strict';

const MINUTE=60*1000,HOUR=60*MINUTE,DAY=24*HOUR;
const PENDING_STATUSES=['payment_pending','payment_challenge'];
const BATCH=100;
const RUN_BUDGET_MS=4*MINUTE;

const millis=value=>{const ms=typeof value?.toMillis==='function'?value.toMillis():Date.parse(value||'');return Number.isFinite(ms)?ms:null};
// The webhook keeps the first minutes. A Pix normally lives 24 hours, so the
// frequent checks stop there and an abandoned order costs almost nothing.
// Older orders are never settled automatically: a months-old payment appearing
// as a new period needs a person to review it.
const MAX_AGE=10*DAY;
function checkInterval(age){return age<3*MINUTE||age>MAX_AGE?null:age<2*HOUR?0:age<2*DAY?30*MINUTE:6*HOUR}
const createdAt=index=>millis(index.createdAt)??millis(index.updatedAt);
const isStale=(index,now)=>{const created=createdAt(index);return created===null||now-created>MAX_AGE};
function isDue(index,now){
  if(isStale(index,now))return false;
  const last=millis(index.lastReconciledAt),interval=checkInterval(now-createdAt(index));
  return interval!==null&&(last===null||now-last>=interval);
}

// Recovers approved Pix/monthly-card orders whose notification was lost. The order
// is always read again from Mercado Pago, and applyOrder stays the only writer of
// payments and periods: same validation, same receipt and same transaction as the
// webhook, so both can run together without charging or renewing twice.
function manualPaymentReconciliation(db,{provider,billing,finish=async()=>{},logger,now=Date.now}){
  async function reconcile(row){
    const index=row.data(),order=await provider.getOrder(row.id);
    if(String(order?.id||'')!==row.id)throw Object.assign(Error('Order do provedor diverge do índice.'),{code:'provider-order-mismatch'});
    const result=await billing.applyOrder(order,{source:'scheduled_reconciliation'});
    if(result.status==='payment_approved'){
      logger.warn('[BILLING_LOST_WEBHOOK_RECOVERED]',{businessId:result.businessId,orderId:row.id,paymentMethodType:index.paymentMethodType||'pix_monthly',idempotent:result.idempotent===true});
      await finish(result);
    }
    return result.status;
  }
  async function run(){
    const startedAt=now(),totals={pending:0,checked:0,approved:0,closed:0,review:0,failed:0,stale:0,truncated:false};
    const snapshot=await db.collection('billingOrderIndex').where('status','in',PENDING_STATUSES).limit(BATCH).get();
    totals.pending=snapshot.size;totals.truncated=snapshot.size===BATCH;
    for(const row of snapshot.docs){
      if(isStale(row.data(),startedAt)){totals.stale++;continue}
      if(!isDue(row.data(),startedAt))continue;
      if(now()-startedAt>RUN_BUDGET_MS){totals.truncated=true;break}
      totals.checked++;
      let code=null;
      try{
        const status=await reconcile(row);
        if(status==='payment_approved')totals.approved++;
        else if(status==='payment_review_required')totals.review++;
        else if(!PENDING_STATUSES.includes(status))totals.closed++;
      }catch(error){
        totals.failed++;code=String(error?.code||'unknown').slice(0,80);
        logger.error('[BILLING_PENDING_RECONCILIATION_FAILED]',{orderId:row.id,businessId:row.data().businessId||null,code,status:error?.status||null});
      }
      await row.ref.set({lastReconciledAt:new Date(now()).toISOString(),lastReconciliationError:code},{merge:true});
    }
    if(totals.truncated)logger.warn('[BILLING_PENDING_RECONCILIATION_TRUNCATED]',totals);
    return totals;
  }
  return{run};
}

module.exports={PENDING_STATUSES,MAX_AGE,checkInterval,isDue,isStale,manualPaymentReconciliation};
