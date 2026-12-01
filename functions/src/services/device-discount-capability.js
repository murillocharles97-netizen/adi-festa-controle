'use strict';

const {normalizePolicy, featureDecision}=require('./device-release-policy');
const rollout=require('./item-discount-rollout');
const {supportsManagedDiscount,readCompanyGrant}=require('./item-discount-company-grants');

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
  async function decide({businessId,generation,operationAllowed,version,capabilities,companyGrant,policySnapshot,transaction}){
    const legacyAllowed=rollout.enabledFor(businessId,generation);
    if(!operationAllowed)return {allowed:false,reason:'permission_denied'};
    try {
      // Preserve the operational pilot and avoid a new cloud dependency for it in inherit mode.
      const grant=legacyAllowed ? null : companyGrant ?? await readCompanyGrant(db,businessId,generation,transaction);
      if(grant?.status==='paused')return {allowed:false,reason:'feature_disabled'};
      const existingAllowed=legacyAllowed || grant?.status==='enabled';
      if(!existingAllowed)return {allowed:false,reason:'server_scope_required'};
      if (!legacyAllowed && !supportsManagedDiscount(version,capabilities))
        return {allowed:false,reason:'compatibility_unconfirmed'};
      if(!enabled())return {allowed:true,reason:'enabled'};
      const snapshot=policySnapshot ?? (transaction ? await transaction.get(db.doc('platformVersionPolicy/current')) : null);
      const settings=snapshot ? normalizePolicy(snapshot.data()?.policy,{strict:true}) : await policy();
      const compatibleCompany=grant?.status==='enabled'||settings.itemDiscount.scopes.includes(`${businessId}:${generation}`);
      return featureDecision(settings,{businessId,generation,operationAllowed,existingAllowed,version,capabilities,compatibleCompany,now:now()});
    } catch {
      return {allowed:false,reason:'policy_unavailable'};
    }
  }
  return {decide};
}

module.exports={deviceDiscountCapability};
