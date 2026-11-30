'use strict';

const {normalizePolicy, featureDecision, compareVersions}=require('./device-release-policy');
const rollout=require('./item-discount-rollout');
const {MIN_MANAGED_VERSION,readCompanyGrant}=require('./item-discount-company-grants');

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
  async function decide({businessId,generation,operationAllowed,version,capabilities,companyGrant}){
    const legacyAllowed=rollout.enabledFor(businessId,generation);
    if(!operationAllowed)return {allowed:false,reason:'permission_denied'};
    try {
      // Preserve the operational pilot and avoid a new cloud dependency for it in inherit mode.
      const grant=legacyAllowed ? null : companyGrant ?? await readCompanyGrant(db,businessId,generation);
      if(grant?.status==='paused')return {allowed:false,reason:'feature_disabled'};
      const existingAllowed=legacyAllowed || grant?.status==='enabled';
      if(!existingAllowed)return {allowed:false,reason:'server_scope_required'};
      if (!legacyAllowed && (capabilities?.item_discount!==true || (compareVersions(version,MIN_MANAGED_VERSION)??-1)<0))
        return {allowed:false,reason:'compatibility_unconfirmed'};
      if(!enabled())return {allowed:true,reason:'enabled'};
      const settings=await policy();
      const compatibleCompany=grant?.status==='enabled'||settings.itemDiscount.scopes.includes(`${businessId}:${generation}`);
      return featureDecision(settings,{businessId,generation,operationAllowed,existingAllowed,version,capabilities,compatibleCompany,now:now()});
    } catch {
      return {allowed:false,reason:'policy_unavailable'};
    }
  }
  return {decide};
}

module.exports={deviceDiscountCapability};
