'use strict';

const {normalizePolicy, featureDecision}=require('./device-release-policy');
const rollout=require('./item-discount-rollout');

function deviceDiscountCapability(db,{now=Date.now,enabled=()=>process.env.VECONI_DEVICE_POLICIES_ENABLED==='true'}={}){
  let cached=null, expires=0, pending;
  async function policy(){
    if(cached&&expires>now())return cached;
    if(!pending){
      pending=db.doc('platformVersionPolicy/current').get().then(snapshot=>{
        cached=normalizePolicy(snapshot.exists?snapshot.data().policy:undefined,{strict:true});
        expires=now()+60_000;
        return cached;
      }).finally(()=>{pending=null;});
    }
    return pending;
  }
  async function decide({businessId,generation,operationAllowed,version,capabilities}){
    const existingAllowed=rollout.enabledFor(businessId,generation);
    if(!operationAllowed)return {allowed:false,reason:'permission_denied'};
    if(!existingAllowed)return {allowed:false,reason:'server_scope_required'};
    if(!enabled())return {allowed:true,reason:'enabled'};
    try {
      const settings=await policy();
      const compatibleCompany=settings.itemDiscount.scopes.includes(`${businessId}:${generation}`);
      return featureDecision(settings,{businessId,generation,operationAllowed,existingAllowed,version,capabilities,compatibleCompany,now:now()});
    } catch {
      return {allowed:false,reason:'policy_unavailable'};
    }
  }
  return {decide};
}

module.exports={deviceDiscountCapability};
