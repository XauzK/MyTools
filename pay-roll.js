// Payroll stays in this page's memory. Never insert workbook text as markup.
(() => {
  let people = [], request = 0, skipped = 0;
  const value = cell => {
    const v = cell.value;
    if (v && typeof v === 'object') return v.result ?? (v.richText ? cell.text : '');
    return v ?? '';
  };
  const clean = v => String(v).trim().replace(/\s+/g,' ');
  function parse(sheet) {
    let columns;
    sheet.eachRow((row,n) => {
      if (!columns) {
        const labels = Array.from({length:Math.min(100,row.cellCount)},(_,i)=>
          clean(value(row.getCell(i+1))).toLowerCase().replace(/[^a-z]/g,''));
        const indices = [/^(slno|serialno|srno|sno|serialnumber)$/, /^(nameofincumbent|employeename|nameofemployee|name)$/, /^(designation|desig)$/, /^basic(pay|salary)?$/]
          .map(re=>labels.findIndex(s=>re.test(s))+1);
        if (indices.every(Boolean)) columns=indices;
        return;
      }
      const [serial,name,job,amount]=columns.map(i=>clean(value(row.getCell(i))));
      if (!/^\d+\.?$/.test(serial) || !name || /^(grand total|total|vacant|sub total)$/i.test(name)) return;
      const pay = Number(amount.replace(/[₹, ]/g,''));
      const matches = levels.map((_,i)=>i).filter(i=>matrix[i].includes(pay));
      people.push({sheet:sheet.name,n,name,job,pay,matches,level:matches.length===1?matches[0]:null,due:''});
    });
    if (!columns) skipped++;
  }
  function revised(p) {
    const next = i=>matrix[i][matrix[i].indexOf(p.pay)+1];
    if (p.level!==null) return next(p.level);
    const possibilities = new Set(p.matches.map(next));
    if (possibilities.size===1) return next(p.matches[0]);
  }
  const validYear = () => $('year').value && $('year').validity.valid;
  const ready = p=>Boolean(validYear() && p.due && p.level!==null && revised(p));
  function matchesFilter(p) {
    const state=$('state').value;
    return (!$('unit').value || p.sheet===$('unit').value) &&
      (p.name+' '+p.job).toLowerCase().includes($('lookup').value.toLowerCase().trim()) &&
      (!state || (state==='ready' && ready(p)) || (state==='open' && !ready(p)) ||
        (state==='level' && p.matches.length>1 && p.level===null) ||
        (state==='blocked' && (!p.matches.length || (p.level!==null && !revised(p)))));
  }
  function cell(tr,text=''){
    const td=tr.insertCell();
    td.textContent=text;
    return td;
  }
  function dropdown(td,label,options,current,onChange){
    const select=document.createElement('select');
    select.setAttribute('aria-label',label);
    select.replaceChildren(...options);
    select.value=current;
    select.onchange=()=>{onChange(select.value);draw();};
    td.append(select);
  }
  function openEmployee(p){
    $('mode').value='annual';
    $('mode').dispatchEvent(new Event('change',{bubbles:true}));
    $('old').value=p.level;
    populate(matrix[p.level].indexOf(p.pay),0);
    $('date').value=$('year').value+'-'+p.due+'-01';
    updateDni();
    render();
    $('employee').textContent=p.name+' · '+p.job+' · '+p.sheet+' / '+p.n;
    $('employee').hidden=false;
    $('inputs').scrollIntoView({block:'start'});
  }
  function draw(){
    const rows=people.filter(matchesFilter);
    const fragment=document.createDocumentFragment();
    let total=0,count=0;
    for (const p of rows){
      const tr=document.createElement('tr');
      fragment.append(tr);
      const id=p.sheet+' / '+p.n;
      cell(tr,id);
      const who=cell(tr,p.name);
      const sub=document.createElement('small');
      sub.textContent=p.job;
      who.append(sub);
      cell(tr,p.pay>0 && Number.isFinite(p.pay)?money(p.pay):'Check pay');
      const level=cell(tr);
      if (!p.matches.length) level.textContent='No match';
      else if (p.matches.length===1) level.textContent=levels[p.level];
      else dropdown(level,'Level '+id,[option('','Choose'),...p.matches.map(i=>option(i,levels[i]))],p.level??'',v=>p.level=v===''?null:Number(v));
      const due=cell(tr);
      if(p.matches.length) dropdown(due,'Due '+id,[option('','Verify'),option('01','1 Jan'),option('07','1 Jul')],p.due,v=>p.due=v);
      const next=revised(p);
      const prefix=p.level===null?'Est. ':'';
      cell(tr,next?prefix+money(next-p.pay):'—');
      const basic=cell(tr,next?prefix+money(next):!p.matches.length?'Review':p.level===null?'Select level':'At limit');
      const actions=cell(tr);
      actions.className='controls';
      if(ready(p)){
        total+=next-p.pay;
        count++;
        basic.className='ready';
        const open=document.createElement('button');
        open.textContent='Calculate';
        open.onclick=()=>openEmployee(p);
        actions.append(open);
      }
    }
    $('people').replaceChildren(fragment);
    $('rollTotals').textContent=validYear()?
      'Annual increments · '+$('year').value+' · '+rows.length+' shown · '+count+' included · '+money(total)+' combined monthly increase once all included increments take effect.':
      'Enter a valid increment year between 2016 and 9992.';
    $('printRoll').disabled=!validYear() || !rows.length;
  }
  function clear(){
    forgetEmployee();
    request++;
    people=[];
    skipped=0;
    $('people').replaceChildren();
    $('unit').replaceChildren(option('','All sheets'));
    $('lookup').value=$('state').value=$('payFile').value='';
    $('roster').hidden=true;
    $('rollStatus').textContent='';
    $('rollTotals').textContent='';
  }
  function forgetEmployee(){
    $('employee').hidden=true;
    $('employee').textContent='';
  }
  for(const id of ['reset','example','grid']) $(id).addEventListener('click',forgetEmployee);
  for(const id of ['inputs','people','year']) $(id).addEventListener('change',forgetEmployee,true);
  $('payFile').onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    clear();
    const ticket=request;
    $('rollStatus').textContent='Reading workbook…';
    try{
      if(!/\.xlsx$/i.test(file.name)) throw Error();
      const workbook=new ExcelJS.Workbook();
      await workbook.xlsx.load(await file.arrayBuffer());
      if(ticket!==request)return;
      workbook.eachSheet(parse);
      if(!people.length){
        $('rollStatus').textContent='No payroll rows found. Check the four column headings and numbered employee rows.';
        return;
      }
      const sheets=new Set(people.map(p=>p.sheet));
      for(const name of sheets) $('unit').add(option(name,name));
      const period=file.name.match(/(?:dec(?:ember)?)[ _.-]*(20\d\d)/i);
      $('year').value=period?Number(period[1])+1:new Date().getFullYear();
      $('rollStatus').textContent=people.length+' rows · '+sheets.size+' sheets · '+people.filter(p=>p.matches.length>1).length+' with multiple levels · '+people.filter(p=>!p.matches.length).length+' without a match'+(skipped?' · '+skipped+' sheets skipped (unrecognized headings)':'');
      $('roster').hidden=false;
      draw();
    }catch{
      if(ticket!==request)return;
      clear();
      $('rollStatus').textContent='Unable to read this file. Choose an unprotected .xlsx payroll workbook.';
    }
  };
  for(const id of ['lookup','year','state','unit']) $(id).oninput=draw;
  $('clearRoll').onclick=clear;
  $('printRoll').onclick=()=>{
    document.body.classList.add('roster');
    window.print();
  };
  window.addEventListener('afterprint',()=>document.body.classList.remove('roster'));
  clear();
})();
