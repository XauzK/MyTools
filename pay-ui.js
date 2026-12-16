const $ = id => document.getElementById(id);
const money = n => '₹'+n.toLocaleString('en-IN');
const monthName = n => new Date(Math.floor(n/12),n%12,1).toLocaleDateString('en-GB',{month:'short',year:'numeric'});
const first = n => '1 '+monthName(n);
const option = (v,label) => new Option(label,v);
const levelOptions = start => levels.slice(start).map((l,i)=>option(i+start,'Level '+l));
let expanded = false, previousEvent;
$('old').replaceChildren(...levelOptions(0));

function populate(cell=0,preferred=Number($('target').value)) {
  const i = +$('old').value;
  $('target').replaceChildren(...levelOptions(i+1));
  if (preferred>i) $('target').value=preferred;
  $('basic').replaceChildren(...matrix[i].map((v,j)=>option(j,money(v)+' · Cell '+(j+1))));
  $('basic').value=cell;
}

function dates() {
  const [y,m,d] = $('date').value.split('-').map(Number);
  const month = y*12+m-1;
  return {month,d,annual:$('mode').value==='annual'};
}
function updateDni() {
  const {month,d} = dates();
  const start = Math.ceil((month+(d===1?0:1))/6)*6;
  $('dni').replaceChildren(...(Number.isFinite(start)?[start,start+6].map(v=>option(v,first(v))):[]));
  updateAfter();
}
function updateAfter(){
  const m = +$('dni').value;
  $('after').replaceChildren(...(m?[m+6,m+12].map(v=>option(v,first(v))):[]));
}

const line = (label,value)=>'<div class="row line"><span>'+label+'</span><b>'+value+'</b></div>';
function hero(title,value,detail){
  return `<div class="hero"><div class="kicker">${title}</div><div class="amount">${value}</div><small>${detail}</small>
  <svg viewBox="0 0 220 120" aria-hidden="true"><path d="M0 120V103H52V82H104V61H156V40H208V120" fill="#1e5658"/><path d="M0 103H52V82H104V61H156V40H208" stroke="#86efc4" stroke-width="2" fill="none"/><circle cx="156" cy="40" r="5" fill="#abffd5"/></svg></div>`;
}
function render(){
  const {month,d,annual} = dates();
  const macp = $('mode').value==='macp';
  const from=+$('old').value, to=annual?from:+$('target').value, cell=+$('basic').value;
  const dni=annual?month:+$('dni').value, after=+$('after').value;
  $('newLabel').hidden=annual;
  $('dni').parentElement.hidden=annual;
  $('eventLabel').textContent=annual?'Increment due date':macp?'MACP effective date':'Promotion date';
  $('comparison').hidden=true;
  const sameDay=month===dni && d===1;
  const showB=!annual && !sameDay && !macp;
  $('following').hidden=$('assumption').hidden=!showB;
  $('assumption').textContent='Option B assumes '+(after-dni)+' months to the next increment. Confirm this date against the applicable order.';
  const warnings=[];
  if(macp) warnings.push('Uses the immediate upgradation method only. Confirm MACP eligibility, sanctioned level and option rights separately.');
  if(sameDay && !annual) warnings.push('If an annual increment is also due today, confirm its treatment and the starting basic pay. Only immediate fixation is shown.');
  if(!annual && from===levels.length-1) warnings.push('No higher level in Annexure I.');
  let pay=fixPay(from,cell,to,$('date').value,dni,annual);
  if(!$('date').value || !$('date').validity.valid) pay={error:'Enter a valid date from 2016 to 9992.'};
  else if(annual && (month%6 || d!==1)) pay={error:'Choose 1 January or 1 July for an annual increment.'};
  const {basic,step,immediate,next,second,interim,deferred}=pay;
  $('print').disabled=!!pay.error;
  let html='';
  if(pay.error) html='<section><h2>Check pay details</h2><p>'+pay.error+'</p></section>';
  else {
    const position = v=>'Level '+levels[to]+' · Cell '+(matrix[to].indexOf(v)+1);
    const gain = money(immediate-basic);
    html=hero(annual?'Revised basic pay':showB?'Option A · Immediate fixation':'Immediate fixation',money(immediate),position(immediate)+' &nbsp; / &nbsp; +'+gain+' per month');
    html+='<div class="'+(showB?'pair cards':'')+'"><section><span class="tag">'+(showB?'A · From promotion':annual?'Annual increment':'From effective date')+'</span>'+
      line('Current basic',money(basic))+line('One step in level '+levels[from],money(step))+
      line('Fixed basic',money(immediate))+line('Next increment',first(next))+'</section>';
    if(showB){
      html+='<section class="b"><span class="tag">B · From existing DNI</span>';
      if(deferred){
        html+=line('Interim basic',money(interim))+line('Two steps in level '+levels[from],money(second))+
        line('On '+first(dni),money(deferred))+line('Next increment',first(after));
        comparison(pay,to,month+(d>1?1:0),dni,after);
      } else html+='<p class="notice">Two steps or the resulting pay fall outside the matrix. Review manually.</p>';
      html+='</section>';
    }
    html+='</div>';
  }
  $('results').innerHTML=html;
  $('warning').hidden=!warnings.length;
  $('warning').textContent=warnings.join(' ');
  drawGrid(from,to,cell,pay,showB);
}
function comparison(pay,to,start,dni,after){
  const count=+$('period').value;
  const rows=compareMonths(pay,to,start,dni,after,count);
  $('comparison').hidden=false;
  const end=rows.at(-1);
  const delta=end?.difference;
  $('benefit').textContent=rows.length<count?'Projection stops at the matrix limit. No full-period comparison available.':
    delta===0?'Equal cumulative basic pay':'Option '+(delta>0?'A':'B')+' pays '+money(Math.abs(delta))+' more over '+count+' months';
  $('range').textContent=(end?monthName(start)+' – '+monthName(end.month)+' · ':'')+'Full months only. Any partial first month is excluded.';
  $('months').innerHTML=rows.map(r=>'<tr><th>'+monthName(r.month)+'</th><td>'+money(r.a)+'</td><td>'+money(r.b)+'</td><td>'+money(r.difference)+'</td></tr>').join('');
}
function drawGrid(from,to,cell,pay,showB){
  const cols=matrix.map((_,i)=>i).filter(i=>expanded || i===from || (i===to && to>from));
  const rowCount=Math.max(...cols.map(i=>matrix[i].length));
  let out='<table><thead><tr><th>Cell</th>'+cols.map(i=>'<th>Level '+levels[i]+'</th>').join('')+'</tr></thead><tbody>';
  for(let j=0;j<rowCount;j++){
    out+='<tr><th>'+ (j+1)+'</th>';
    for(const i of cols){
      const v=matrix[i][j];
      const color=i===from && j===cell?'gold':(i===from && v===pay.step)||(i===to && v===pay.immediate)?'mint':
        showB && ((i===from && v===pay.second)||(i===to && v===pay.deferred))?'sky':'';
      out+=v?`<td class="${color}"><button data-i="${i}" data-j="${j}" aria-label="Level ${levels[i]}, cell ${j+1}, ${v}">${money(v)}</button></td>`:'<td>—</td>';
    }
    out+='</tr>';
  }
  const grid=$('grid');
  grid.innerHTML=out+'</tbody></table>';
  const selected=grid.querySelector('.gold');
  grid.scrollTop=selected.offsetTop-grid.querySelector('table').offsetTop-130;
  grid.scrollLeft=selected.offsetLeft-grid.querySelector('table').offsetLeft-120;
}
function init(example){
  previousEvent=null;
  $('mode').value='promotion';
  $('old').value=levels.indexOf('4');
  populate(example?5:0,levels.indexOf('5'));
  const now=new Date();
  $('date').value=example?'2026-03-15':new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  $('period').value=12;
  updateDni();
  render();
}
$('inputs').onchange=e=>{
  if(e.target.id==='mode' && previousEvent){
    $('date').value=previousEvent.date;
    updateDni();
    $('dni').value=previousEvent.dni;
    updateAfter();
    $('after').value=previousEvent.after;
    previousEvent=null;
  } else if(e.target.id==='mode' && $('mode').value==='annual' && $('dni').value){
    previousEvent={date:$('date').value,dni:$('dni').value,after:$('after').value};
    const m=+$('dni').value;
    $('date').value=Math.floor(m/12)+(m%12?'-07-01':'-01-01');
    updateDni();
  }
  if(e.target.id==='old') populate(0,0);
  if(e.target.id==='date') updateDni();
  if(e.target.id==='dni') updateAfter();
  render();
};
$('grid').onclick=e=>{
  const b=e.target.closest('button');
  if(!b)return;
  $('old').value=b.dataset.i;
  populate(+b.dataset.j);
  render();
  $('grid').querySelector('.gold button').focus({preventScroll:true});
};
$('expand').onclick=()=>{
  expanded=!expanded;
  $('expand').textContent=expanded?'Selected levels':'All 18 levels';
  render();
};
$('period').onchange=render;
$('example').onclick=()=>init(true);
$('reset').onclick=()=>init(false);
$('print').onclick=()=>window.print();
function setTheme(dark){
  document.body.classList.toggle('dark',dark);
  $('theme').textContent=dark?'Light mode':'Dark mode';
}
$('theme').onclick=()=>setTheme(!document.body.classList.contains('dark'));
setTheme(matchMedia('(prefers-color-scheme: dark)').matches);
init(true);
