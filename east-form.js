'use strict';
const $ = (s, root=document) => root.querySelector(s);
const all = (s, root=document) => Array.from(root.querySelectorAll(s));
const esc = s => String(s??'').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(data,token) {
  const response=await fetch('/.netlify/functions/east-registration',{
    method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(data),cache:'no-store',referrerPolicy:'no-referrer'
  });
  const out=await response.json().catch(()=>({error:'Registration is unavailable. Please contact George.'}));
  if(!response.ok||out.error) throw Error(out.error||'Please try again.');
  return out;
}
function field(name,label,value='',type='text',max=120,optional=false) {
  return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" maxlength="'+max+'"'+(optional?'':' required')+'></label>';
}
function selectField(name,label,choices,value) {
  return '<label>'+label+'<select name="'+name+'" required>'+choices.map(c=>'<option'+(value===c?' selected':'')+'>'+esc(c)+'</option>').join('')+'</select></label>';
}
let catalog;
const dollars=c=>'$'+(c/100).toFixed(c%100?2:0);
function mount(root,f={}){
  const {rates,tracks}=catalog;
  root.innerHTML='<div class="people"></div>'+
    '<button type="button" class="secondary add">+ Add spouse or attendee</button>'+
    '<section class="card extras"><div class="children" hidden>'+
    selectField('children','Children staying at the house without tickets',[0,1,2,3,4],f.children)+
    '<p class="muted">Include children in the headcount only. No names needed.</p></div>'+
    '<label>Roommate preferences, travel plans or questions (optional)<textarea name="notes" maxlength="800" rows="2">'+esc(f.notes)+'</textarea></label></section>';
  function refresh(){
    const cards=all('.person',root);
    cards.forEach((el,i)=>{
      $('h2',el).textContent=i?'Attendee '+(i+1):'Your registration';
      const room=$('[name=lodging]',el);
      room.options[1].disabled=cards.length<2;
      if(cards.length===1&&room.value==='King room')room.value='Shared room';
    });
    $('.children',root).hidden=cards.length<2||cards.every(c=>$('[name=lodging]',c).value==='Own lodging');
    $('.add',root).hidden=cards.length>=12;
  }
  function append(p={},first=false){
    const el=document.createElement('section');
    el.className='person card';
    el.innerHTML='<div class="row"><h2></h2>'+(first?'':'<button class="secondary remove" type="button">Remove</button>')+'</div>'+
      '<div class="grid">'+field('name','Full name',p.name)+field('attendeeEmail',first?'Your email':'Attendee email',p.email,'email',200)+
      (first?field('phone','Mobile number',f.phone,'tel',35)+field('church','Church or ministry',f.church):'')+
      '<label>Lodging for three nights<select name="lodging"><option value="Shared room">Shared room · '+dollars(rates.shared)+'</option>'+
      '<option value="King room">King room for two · '+dollars(rates.king/2)+' each</option><option value="Own lodging">Own lodging · $0</option></select></label>'+
      selectField('ride','Need an airport ride?',['Unsure','Yes','No'],p.ride)+'</div>'+
      '<p class="muted roomhint"></p>'+
      '<details class="workshops"><summary>Optional pre-conference · +'+dollars(rates.pre)+'</summary>'+
      '<p>Thursday, March 18 · 9–11:30 a.m. Choose one session. OBE will request it with your ticket, subject to availability.</p>'+
      '<a href="https://exponential.org/global-2027/" target="_blank" rel="noopener noreferrer">Official conference guide ↗</a><div class="tracks"></div></details>'+
      '<div class="choice"></div>';
    const room=$('[name=lodging]',el);
    if(p.lodging)room.value=p.lodging==='Room with spouse'?'King room':p.lodging;
    room.onchange=()=>{refresh();hint();};
    function hint(){$('.roomhint',el).textContent=room.value==='King room'?'Select this for both guests sharing one king bed. The room total is '+dollars(rates.king)+'.':room.value==='Shared room'?'A separate bed in a shared room. Add your roommate preferences below.':'You’ll arrange your own lodging.';}
    hint();
    const list=$('.tracks',el);
    const radio='choice'+crypto.randomUUID();
    const options=[['none','No pre-conference','No additional cost'],...tracks];
    for(const [id,title,desc] of options){
      const label=document.createElement('label');label.className='tick';
      label.innerHTML='<input type="radio" name="'+radio+'" value="'+esc(id)+'"><span>'+esc(title)+'<small>'+esc(desc)+'</small></span>';
      const input=$('input',label);
      input.checked=(p.pre||'none')===id;
      input.onchange=()=>{
        $('.choice',el).textContent=id==='none'?'':title+' · +'+dollars(rates.pre);
        if(input.matches(':focus-visible'))return;
        $('.workshops',el).open=false;
        $('summary',el).focus({preventScroll:true});$('summary',el).scrollIntoView({block:'nearest'});
      };
      if(input.checked&&id!=='none')$('.choice',el).textContent=title+' · +'+dollars(rates.pre);
      list.append(label);
    }
    if(!first)$('.remove',el).onclick=()=>{el.remove();refresh();$('.add',root).focus();};
    $('.people',root).append(el);return el;
  }
  (f.people||[{}]).forEach((p,i)=>append(p,!i));refresh();
  $('.add',root).onclick=()=>{const c=append();refresh();$('input',c).focus();};
  const get=(name,scope=root)=>$('[name="'+name+'"]',scope).value.trim();
  return {read(){
    return {church:get('church'),phone:get('phone'),notes:get('notes'),
      children:$('.children',root).hidden?0:Number(get('children')),
      people:all('.person',root).map(c=>({
        name:get('name',c),email:get('attendeeEmail',c),lodging:get('lodging',c),ride:get('ride',c),pre:$('input:checked',c)?.value||'none'
      }))};
  }};
}
function describe(f){
  return '<strong>'+esc(f.church)+'</strong> · '+esc(f.phone)+f.people.map(p=>'<div class="line"><strong>'+esc(p.name)+'</strong> · '+esc(p.email)+'<br>'+esc(p.lodging)+' · Airport ride — '+esc(p.ride)+'<br>Pre-conference — '+esc(p.track||p.pre)+'</div>').join('')+
    (f.children?'<p>Children in house — '+esc(f.children)+'</p>':'')+(f.notes?'<p>'+esc(f.notes)+'</p>':'');
}
