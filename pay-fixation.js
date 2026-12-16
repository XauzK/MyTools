// Month numbers count January of year Y as 12 * Y.
function nextIncrement(date) {
  const [y,m,d] = date.split('-').map(Number);
  if (m === 1 && d === 1) return y*12+6;
  return (y+1)*12 + (m<7 || (m===7 && d===1) ? 0 : 6);
}

function fixPay(from, cell, to, date, dni, annual) {
  const old = matrix[from], target = matrix[to];
  const basic = old[cell];
  const step = old[cell+1];
  const error = 'Outside the published matrix. Check the service record and applicable orders.';
  if (!basic || !step) return {error};
  if (annual) return {basic,step,immediate:step,next:dni+12};
  if (to<=from) return {error:'Select a higher level.'};
  const immediate = target.find(v=>v>=step);
  if (!immediate) return {error};
  const interim = target.find(v=>v>basic);
  const second = old[cell+2];
  const deferred = target.find(v=>v>=second);
  return {basic,step,immediate,next:nextIncrement(date),second,interim,deferred};
}

function compareMonths(pay, level, start, dni, afterDni, count) {
  const column = matrix[level];
  const rows = [];
  let difference = 0;
  function rate(value, first, month) {
    const steps = month < first ? 0 : 1+Math.floor((month-first)/12);
    return column[column.indexOf(value)+steps];
  }
  for (let m=start; m<start+count; m++) {
    const a = rate(pay.immediate,pay.next,m);
    const b = m<dni ? pay.interim : rate(pay.deferred,afterDni,m);
    if (!a || !b) break;
    difference += a-b;
    rows.push({month:m,a,b,difference});
  }
  return rows;
}
