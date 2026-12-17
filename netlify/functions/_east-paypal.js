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
  async function send(path,body,key){
    const response=await fetch(url+'/v2/checkout/orders'+path,{
      method:body?'POST':'GET',signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+access_token,'Content-Type':'application/json',Prefer:'return=representation',
        ...(key?{'PayPal-Request-Id':key}:{})},body:body?JSON.stringify(body):undefined});
    if(!response.ok)throw Error('PayPal operation unavailable');
    return response.json();
  }
  return {
    create:(row,origin)=>send('',{intent:'CAPTURE',purchase_units:[{
      reference_id:row.id,custom_id:row.id,invoice_id:'OBE27-'+row.id,
      description:'Open Bible East | Exponential 2027',
      amount:{currency_code:'USD',value:(row.total_cents/100).toFixed(2)}
    }],payment_source:{paypal:{experience_context:{shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW',brand_name:'Open Bible East',return_url:origin+'/east-registration.html?paypal=approved',cancel_url:origin+'/east-registration.html?paypal=cancelled'}}}},row.id),
    get:id=>send('/'+encodeURIComponent(id)),
    capture:row=>send('/'+encodeURIComponent(row.order_id)+'/capture',{},'c-'+row.id.replaceAll('-',''))
  };
}
function verified(row,order){
  const unit=order?.purchase_units?.[0],payments=unit?.payments?.captures;
  const cap=payments?.[0];
  if(order?.id!==row.order_id||order.status!=='COMPLETED'||order.purchase_units.length!==1||
     unit?.reference_id!==row.id||payments?.length!==1||!cap?.id||cap.status!=='COMPLETED'||
     cap.amount?.currency_code!=='USD'||cap.amount.value!==(row.total_cents/100).toFixed(2))return null;
  return cap.id;
}
module.exports={config,paypal,verified};
