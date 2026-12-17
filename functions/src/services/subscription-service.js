'use strict';

const {getPlan}=require('./plan-service');
const Catalog=require('../shared/plan-catalog');

const MP_STATUS={authorized:'active',pending:'pending',paused:'paused',cancelled:'cancelled',canceled:'cancelled',expired:'expired'};
const ACTIVE_STATUSES=new Set(['trial','active','grace_period']);

function parseDate(value){if(!value)return null;const date=new Date(Catalog.dateMs(value));return Number.isNaN(date.getTime())?null:date}
function mapProviderStatus(value){return MP_STATUS[String(value||'').toLowerCase()]||'pending'}
function normalizedStatus(subscription={}){const raw=String(subscription.status||subscription.subscriptionStatus||'inactive').toLowerCase();return raw==='trial'?'trialing':raw==='cancelled'?'canceled':raw}
function isTrialActive(subscription,now=new Date()){const end=parseDate(subscription?.trialEndsAt);return normalizedStatus(subscription)==='trialing'&&Boolean(end)&&end>now}
function computeAccess(subscription={},now=new Date()){
  const legacy=Catalog.legacyState(subscription,now);
  if(legacy.legacy)return{status:legacy.active?'active':'expired',planId:subscription.planId,active:legacy.active,canAccessApp:true,canMutate:legacy.active,readOnly:!legacy.active,trial:false,features:legacy.features,limits:subscription.legacyTransition?.limits||getPlan(subscription.planId)?.limits||{},unlimited:false,legacy};
  const status=normalizedStatus(subscription),trial=isTrialActive(subscription,now),plan=getPlan(trial?'professional':subscription.planId),internal=subscription.planId==='internal'&&(subscription.isInternal===true||['active','internal'].includes(status)),active=internal||status==='active'||status==='grace_period'||trial;
  return{status,planId:subscription.planId||'',active,canAccessApp:true,canMutate:active,readOnly:!active,trial,features:internal?Catalog.plans.premium.features:plan?.features||{},limits:internal?null:plan?.limits||{},unlimited:internal};
}
function providerPatch(provider,{planId,now,existing={},billingCycle,discount,paymentMethodType,providerPlanId,localStatus,currentPeriodStart}={}){
  const status=localStatus||mapProviderStatus(provider.status),active=status==='active',pending=['pending','trialing'].includes(status),hadPaidSubscription=existing.hasPaidSubscription===true,plan=getPlan(planId||existing.planId),lastPaymentDate=active?(provider.summarized?.last_charged_date||currentPeriodStart||existing.lastPaymentDate||null):(existing.lastPaymentDate||null);
  return{
    ...existing,
    status,
    subscriptionStatus:status,
    planId:plan?.id||planId||existing.planId||'',
    pendingPlanId:pending?(existing.pendingPlanId||plan?.id||planId||null):null,
    pendingBillingCycle:pending?(existing.pendingBillingCycle||billingCycle||'monthly'):null,
    pendingPaymentMethodType:pending?(existing.pendingPaymentMethodType||paymentMethodType||'card'):null,
    pendingBillingPayerEmail:pending?(existing.pendingBillingPayerEmail||null):null,
    billingCycle:billingCycle||existing.billingCycle||'monthly',
    paymentMethodType:paymentMethodType||existing.paymentMethodType||existing.pendingPaymentMethodType||'card',
    provider:'mercado_pago',
    startedAt:active?(provider.date_created||existing.startedAt||now):(existing.startedAt||null),
    expiresAt:active?(provider.auto_recurring?.end_date||existing.expiresAt||null):(hadPaidSubscription?existing.expiresAt||null:null),
    nextBillingDate:active?(provider.next_payment_date||existing.nextBillingDate||null):(hadPaidSubscription?existing.nextBillingDate||null:null),
    lastPaymentDate,
    currentPeriodStart:active?(currentPeriodStart||provider.summarized?.last_charged_date||existing.currentPeriodStart||provider.date_created||now):(hadPaidSubscription?existing.currentPeriodStart||null:null),
    currentPeriodEnd:active?(provider.next_payment_date||existing.currentPeriodEnd||null):(hadPaidSubscription?existing.currentPeriodEnd||null:null),
    cancelAtPeriodEnd:false,
    updatedAt:now,
    ...(discount?{discount:{...discount}}:{}),
    mercadoPago:{
      ...(existing.mercadoPago||{}),
      subscriptionId:String(provider.id||existing.mercadoPago?.subscriptionId||''),
      preapprovalId:String(provider.id||existing.mercadoPago?.preapprovalId||''),
      providerPlanId:String(provider.preapproval_plan_id||providerPlanId||existing.mercadoPago?.providerPlanId||''),
      customerId:provider.payer_id==null?(existing.mercadoPago?.customerId||null):String(provider.payer_id),
      providerStatus:String(provider.status||''),
      lastWebhook:now
    }
  };
}
// A payment attempt is not an access decision. Whoever has access keeps exactly
// the status that grants it; whoever has none gains nothing by starting one.
// Expiry stays with the trial/grace dates and expireSubscriptionsDaily.
function attemptAccess(existing={},now=new Date(),withoutAccess='payment_pending'){
  const access=computeAccess(existing,new Date(now));
  if(!access.active)return{granted:false,trial:false,status:withoutAccess,subscriptionStatus:withoutAccess};
  const status=access.trial?'trialing':existing.status||existing.subscriptionStatus;
  return{granted:true,trial:access.trial,status,subscriptionStatus:access.trial?status:existing.subscriptionStatus||status};
}
function pendingSubscription({existing={},plan,provider,now,billingCycle='monthly',discount=null,paymentMethodType='card',providerPlanId=null,billingPayerEmail=null}){
  const access=attemptAccess(existing,now,'pending');
  return{
    ...existing,
    status:access.status,
    subscriptionStatus:access.subscriptionStatus,
    planId:access.granted?(existing.planId||'trial'):plan.id,
    pendingPlanId:plan.id,
    pendingBillingCycle:billingCycle,
    pendingPaymentMethodType:paymentMethodType,
    pendingBillingPayerEmail:billingPayerEmail||null,
    ...(discount?{pendingDiscount:{...discount}}:{}),
    provider:'mercado_pago',
    updatedAt:now,
    mercadoPago:{...(existing.mercadoPago||{}),subscriptionId:providerPlanId?null:String(provider.id),preapprovalId:providerPlanId?null:String(provider.id),providerPlanId:providerPlanId?String(providerPlanId):String(existing.mercadoPago?.providerPlanId||''),customerId:existing.mercadoPago?.customerId||null,providerStatus:String(provider.status||'pending'),checkoutCreatedAt:now,lastWebhook:existing.mercadoPago?.lastWebhook||null}
  };
}
function sanitize(subscription={}){
  const copy=JSON.parse(JSON.stringify(subscription));
  if(copy.mercadoPago)delete copy.mercadoPago.checkoutUrl;
  return copy;
}

module.exports={ACTIVE_STATUSES,mapProviderStatus,isTrialActive,computeAccess,attemptAccess,providerPatch,pendingSubscription,sanitize,parseDate,normalizedStatus};
