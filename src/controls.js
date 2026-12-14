/* Shared, accessible controls. No framework and no network dependency. */
(function (A) {
  'use strict';
  let serial = 0;
  A.escape = value => String(value == null ? '' : value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const e = A.escape;
  const paths = {
    star: '<path d="m12 2.5 2.8 6.1 6.7.7-5 4.5 1.4 6.6-5.9-3.3-5.9 3.3 1.4-6.6-5-4.5 6.7-.7Z"/>',
    refresh: '<path d="M18.5 8A7.5 7.5 0 1 0 20 13"/><path d="m15 3 4 5-5 3"/>',
    chevronLeft:'<path d="m14 5-6 7 6 7"/>',
    chevronRight:'<path d="m10 5 6 7-6 7"/>',
    chevronDown:'<path d="m8 10 4 4 4-4"/>',
    chevrons:'<path d="m7 9 5-5 5 5m-10 6 5 5 5-5"/>',
    close:'<path d="m6 6 12 12M6 18 18 6"/>',
    check:'<path d="m5 12 4 4L19 6"/>',
    save:'<path d="M5 3h12l4 4v14H3V3Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/>',
    arrowRight:'<path d="M4 12h16m-6-6 6 6-6 6"/>',
    play:'<path d="m8 4 12 8-12 8Z"/>',
    stop:'<path d="M5 5h14v14H5Z"/>',
    download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
    upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',
    plugin:'<path d="M8 3v5m8-5v5M6 8h12v5a6 6 0 0 1-12 0V8Zm6 11v3"/>'
  };
  A.icon = (name, className = '') => '<svg class="icon '+e(className)+'" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(paths[name] || paths.chevronDown)+'</svg>';
  A.button = (label, options = {}) => {
    const {action='',value='',className='',title='',attrs='',raw=false} = options;
    return '<button type="button" class="button '+e(className)+'"'+(action?' data-action="'+e(action)+'"':'')+(value!==''?' data-value="'+e(value)+'"':'')+(title?' title="'+e(title)+'"':'')+' '+attrs+'>'+(raw?label:e(label))+'</button>';
  };
  A.select = (path, options, value, settings = {}) => {
    const {label='',className='',attrs=''} = settings;
    const id = 'control-'+(++serial);
    return '<label class="field '+e(className)+'" for="'+id+'">'+(label?'<span class="field-label">'+e(label)+'</span>':'')+'<span class="select-wrap"><select id="'+id+'" data-bind="'+e(path)+'"'+(/aria-label=/.test(attrs)?'':' aria-label="'+e(label || path)+'"')+' '+attrs+'>'+options.map(option=>{const v=typeof option==='object'?option.value:option; const l=typeof option==='object'?option.label:option;return '<option value="'+e(v)+'"'+(String(v)===String(value)?' selected':'')+'>'+e(l)+'</option>';}).join('')+'</select>'+A.icon('chevrons')+'</span></label>';
  };
  A.number = (path, value, options={}) => {
    const {label='',min,max,step=1,className=''}=options;
    const id='control-'+(++serial);
    return '<label class="field '+e(className)+'" for="'+id+'">'+(label?'<span class="field-label">'+e(label)+'</span>':'')+'<input id="'+id+'" type="number" data-bind="'+e(path)+'" aria-label="'+e(label||path)+'" value="'+e(value)+'" step="'+e(step)+'"'+(min!=null?' min="'+e(min)+'"':'')+(max!=null?' max="'+e(max)+'"':'')+'></label>';
  };
  A.formatValue=(value,format='percent')=>{
    const n=Number(value)||0;
    if(format==='percent')return Math.round(n*100)+'%';
    if(format==='db')return (n<0?'−':'')+Math.abs(n).toFixed(Number.isInteger(n)?0:1)+' dB';
    if(format==='seconds')return n.toFixed(3)+' s';
    if(format==='decay')return n.toFixed(2)+' s';
    if(format==='semitones')return (n<0?'−':'')+Math.abs(n)+' st';
    if(format==='pan')return n===0?'0':(n<0?'−':'')+Math.abs(n).toFixed(2);
    if(format==='level')return n.toFixed(2);
    return String(n);
  };
  A.range = (path, label, value, options={}) => {
    const {min=0,max=1,step=.01,format='percent',className='',skew=1}=options;
    const id='control-'+(++serial); const fraction=Math.max(0,Math.min(1,(Number(value)-min)/(max-min)));const position=Math.pow(fraction,skew);const amount=position*100;
    const scale=skew!==1?' data-skew="'+skew+'" data-param-min="'+min+'" data-param-max="'+max+'" data-param-step="'+step+'"':'';
    return '<div class="range-control '+e(className)+'"><div class="range-label"><label for="'+id+'">'+e(label)+'</label><output for="'+id+'" data-output="'+e(path)+'">'+e(A.formatValue(value,format))+'</output></div><input id="'+id+'" type="range" data-bind="'+e(path)+'" aria-label="'+e(label)+'" aria-valuetext="'+e(A.formatValue(value,format))+'" data-format="'+e(format)+'"'+scale+' min="'+(skew!==1?0:min)+'" max="'+(skew!==1?1:max)+'" step="'+(skew!==1?.0001:step)+'" value="'+e(skew!==1?position:value)+'" style="--range-fill:'+amount+'%"></div>';
  };
  A.readRange=input=>{if(!input.dataset.skew)return Number(input.value);const min=Number(input.dataset.paramMin),max=Number(input.dataset.paramMax),step=Number(input.dataset.paramStep);const n=min+Math.pow(Number(input.value),1/Number(input.dataset.skew))*(max-min);return Number((Math.round(n/step)*step).toFixed(6));};
  A.writeRange=(input,value)=>{const min=Number(input.dataset.paramMin??input.min),max=Number(input.dataset.paramMax??input.max),skew=Number(input.dataset.skew)||1;const fraction=Math.max(0,Math.min(1,(value-min)/(max-min)));const position=Math.pow(fraction,skew);input.value=skew!==1?position:value;input.style.setProperty('--range-fill',(position*100)+'%');};
})(globalThis.Arrangia = globalThis.Arrangia || {});
