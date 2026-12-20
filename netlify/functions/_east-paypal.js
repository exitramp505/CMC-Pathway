'use strict';
// No card data comes through Pathway. Never trust the amount or capture state from the browser.
function config(){
  const client=process.env.PAYPAL_CLIENT_ID,secret=process.env.PAYPAL_CLIENT_SECRET;
  const sandbox=process.env.PAYPAL_ENV==='sandbox';
  const enabled=Boolean(client && secret && (sandbox || process.env.EAST_CHECKOUT_ENABLED!=='false'));
  return {client:enabled?client:null,sandbox,enabled};
}
async function paypal(){
  const {client,sandbox,enabled}=config();
  if(!enabled) throw Error('Payment configuration missing');
  const url=sandbox?'https://api-m.sandbox.paypal.com':'https://api-m.paypal.com';
  const token=await fetch(url+'/v1/oauth2/token',{method:'POST',signal:AbortSignal.timeout(7000),
    headers:{'Content-Type':'application/x-www-form-urlencoded',Authorization:'Basic '+Buffer.from(client+':'+process.env.PAYPAL_CLIENT_SECRET).toString('base64')},
    body:'grant_type=client_credentials'});
  if(!token.ok)throw Error('PayPal authentication unavailable');
  const {access_token}=await token.json();
  async function send(path,body,key,base='/v2/checkout/orders'){
    const response=await fetch(url+base+path,{
      method:body?'POST':'GET',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json',Prefer:'return=representation',
        ...(key?{'PayPal-Request-Id':key}:{})},body:body?JSON.stringify(body):undefined});
    if(!response.ok)throw Error('PayPal operation unavailable');
    return response.json();
  }
  return {
    refund:(row,p)=>send('/captures/'+encodeURIComponent(row.capture_id)+'/refund',{amount:{currency_code:'USD',value:(p.amount/100).toFixed(2)}},p.key,'/v2/payments'),
    getRefund:id=>send('/refunds/'+encodeURIComponent(id),undefined,undefined,'/v2/payments'),
    create:(row,origin,mode)=>{
      if(!['card','applepay'].includes(mode))throw Error('Unsupported payment method');
      const experience={return_url:origin+'/east-registration.html?paypal=approved',cancel_url:origin+'/east-registration.html?paypal=cancelled'};
      const paypalExperience={...experience,shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW',brand_name:'Open Bible East'};
      const source=mode==='card'?{payment_source:{card:{attributes:{verification:{method:'SCA_WHEN_REQUIRED'}},experience_context:experience}}}:
        {application_context:paypalExperience};
      return send('',{intent:'CAPTURE',purchase_units:[{
        reference_id:row.id,custom_id:row.id,invoice_id:'OBE27-'+row.id,
        description:'Open Bible East | Exponential 2027',
        amount:{currency_code:'USD',value:(row.total_cents/100).toFixed(2)}
      }],...source},row.id);
    },
    get:id=>send('/'+encodeURIComponent(id)+'?fields=payment_source'),
    capture:row=>send('/'+encodeURIComponent(row.order_id)+'/capture',{},'c-'+row.id.replaceAll('-',''))
  };
}
// PayPal can serialize equivalent USD amounts with different decimal precision.
function matchesUSD(amount,cents){
  if(amount?.currency_code!=='USD'||typeof amount.value!=='string'||!Number.isSafeInteger(cents)||cents<=0)return false;
  const match=/^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(amount.value);
  return !!match && Number(match[1])*100+Number((match[2]||'').padEnd(2,'0'))===cents;
}
function verified(row,order){
  const unit=order?.purchase_units?.[0],payments=unit?.payments?.captures;
  const cap=payments?.[0];
  if(order?.id!==row.order_id||order.status!=='COMPLETED'||order.purchase_units.length!==1||
     unit?.reference_id!==row.id||payments?.length!==1||!cap?.id||cap.status!=='COMPLETED'||
     !matchesUSD(cap.amount,row.total_cents))return null;
  return cap.id;
}
function cardAuthenticationAllowed(order){
  const result=order?.payment_source?.card?.authentication_result;
  if(!result)return true; // No challenge required; PayPal must still report APPROVED.
  if(result.liability_shift==='POSSIBLE')return true;
  return result.liability_shift==='NO' && ['N','U','B'].includes(result.three_d_secure?.enrollment_status) && !result.three_d_secure?.authentication_status;
}
module.exports={config,paypal,matchesUSD,verified,cardAuthenticationAllowed};
