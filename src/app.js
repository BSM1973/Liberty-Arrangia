/* ARRANGIA's reconstructed UI. The host/audio boundary is in model.js. */
(function (A) {
  'use strict';
  const e=A.escape, button=A.button, select=A.select, range=A.range;
  const t=(key,params)=>A.t(key,params), et=(key,params)=>e(t(key,params));
  const options=values=>A.i18n.options(values);
  const root=document.getElementById('arrangia');
  const dialogRoot=document.getElementById('dialog-root');
  // Each native instance restores its own DAW state, never another WebView's localStorage.
  const store=A.createStore(globalThis.__JUCE__?.backend?{storage:false}:{}); A.store=store;
  const ui={sidebarQuery:'',sidebarGenre:'all',sidebarTempo:'all',sidebarFavorites:false,styleQuery:'',styleGenre:'all',styleTempo:'all',styleMood:'all',styleFavorites:false,presetQuery:'',presetGroup:'All sessions',presetFavorites:false,repeatLength:2,chordDraft:null,toastTimer:null};
  const library=A.createMusicalBrowser(store,{onChange:()=>render(),beforeLoad:()=>{ui.chordDraft=null;},onLoaded:message=>toast(message),onError:message=>toast(message),onNavigate:tab=>set('activeTab',tab)});
  A.browser=library; library.bind(root);
  let suppressRender=false, lastFocus=null, dialogKind=null;
  let pluginView=null;
  let lastPluginError='';
  let previewStarting=false, previewRequest=0, playbackMarker=null;
  let lastTelemetry={left:0,right:0,playing:false,clip:false,activity:{},barIndex:0,step:0};
  const read=(object,path)=>path.split('.').reduce((value,key)=>value==null?undefined:value[key],object);
  const allStyles=()=>A.STYLES;
  const currentStyle=s=>allStyles().find(x=>x.id===s.styleId)||allStyles()[0];
  const favorite=(list,id)=>Array.isArray(list)&&list.includes(id);
  const num=(value,fallback=0)=>Number.isFinite(Number(value))?Number(value):fallback;
  const getPreset=(s,id)=>[...A.PRESETS,...(s.snapshots||[])].find(p=>p.id===id);
  const selectedPreset=s=>getPreset(s,s.previewPresetId)||getPreset(s,s.presetId)||{id:'first-session',name:s.sessionName,description:'Focused ensemble arrangement. An immediate C–Am–F–G session: clean backbeat, round bass and interlocking keys.',styleId:s.styleId};
  const genreOptions=()=>[{value:'all',label:'All genres'},...Array.from(new Set(allStyles().map(x=>x.genre))).map(v=>({value:v,label:v}))];
  const tempoOptions=[{value:'all',label:'Any tempo'},{value:'slow',label:'Slow · < 90'},{value:'medium',label:'Medium · 90–130'},{value:'fast',label:'Fast · > 130'}];
  function star(action,value,active,label){return '<button type="button" class="star-button" data-action="'+e(action)+'" data-value="'+e(value)+'" aria-label="'+e(label)+'" title="'+e(label)+'" aria-pressed="'+!!active+'">'+A.icon('star')+'</button>';}
  function renderTransport(s){
    return '<div class="transport-status" role="group" aria-label="'+et('Preview transport')+'">'+
      button(A.icon('play')+'<span>'+et('Play')+'</span>',{action:'preview-toggle',className:'preview-play',raw:true,attrs:'aria-label="'+et('Start audio preview')+'" aria-pressed="false"'})+
      button(A.icon('stop'),{action:'preview-stop',className:'preview-stop',raw:true,attrs:'aria-label="'+et('Stop audio preview')+'"',title:t('Stop preview and silence all notes')})+
      '<span class="transport-context"><i class="led" id="transport-led"></i><span id="transport-label">'+et('PREVIEW TRANSPORT')+'</span></span>'+
      '<label class="preview-compact-tempo">BPM<input type="number" min="20" max="300" step="1" data-bind="bpm" aria-label="'+et('Preview tempo in BPM')+'" value="'+e(s.bpm)+'"></label></div>';
  }
  function updatePreviewTransport(status){
    const host=store.isEngineConnected();
    status=status||(host?lastTelemetry:A.preview?.getStatus())||{playing:false};
    const daw=host&&!A.nativeHost?.standalone;
    const play=root.querySelector('[data-action="preview-toggle"]');
    if(play){
      play.disabled=daw||previewStarting;
      play.classList.toggle('active',!!status.playing);
      play.setAttribute('aria-pressed',String(!!status.playing));
      play.setAttribute('aria-label',t(daw?'Playback follows the connected DAW':status.playing?'Stop audio preview':'Start audio preview'));
      play.title=t(daw?'Use the connected DAW transport.':'Play the arrangement with the selected local instruments');
      play.innerHTML=A.icon(status.playing?'stop':'play')+'<span>'+et(daw?'DAW':previewStarting?'Starting':status.playing?'Playing':'Play')+'</span>';
    }
    const stop=root.querySelector('[data-action="preview-stop"]');
    if(stop)stop.disabled=daw;
    const label=document.getElementById('transport-label');
    if(label)label.textContent=daw?t('DAW TRANSPORT'):status.playing?t('BAR')+' '+String((Number(status.barIndex)||0)+1).padStart(2,'0')+' · '+String((Number(status.step)||0)+1).padStart(2,'0')+'/16':t('PREVIEW TRANSPORT');
    root.querySelectorAll('input[data-bind="bpm"]').forEach(input=>{
      input.readOnly=daw;
      input.title=t(daw?'Tempo follows the DAW.':'Preview tempo in quarter notes per minute');
      if(daw&&Number.isFinite(status.bpm)&&status.bpm>0)input.value=String(Math.round(status.bpm*100)/100);
    });
  }
  async function togglePreview(){
    if(A.nativeHost?.standalone){A.nativeHost.send(lastTelemetry.playing?'preview-stop':'preview-play');return;}
    if(store.isEngineConnected()){toast('Use the transport in your connected host.');return;}
    if(A.preview?.getStatus().playing||previewStarting){stopPreview();return;}
    if(!A.preview){toast('Audio preview is unavailable in this browser.');return;}
    const request=++previewRequest;
    previewStarting=true;updatePreviewTransport();
    try{
      const started=await A.preview.start();
      if(request===previewRequest&&started===false){
        toast(A.preview.getStatus().error||'Audio could not start. Press Play again to enable sound.');
      }
    }catch(error){toast(error.message||'Audio could not start in this browser.');}
    finally{if(request===previewRequest){previewStarting=false;updatePreviewTransport();}}
  }
  function stopPreview(){
    previewRequest++;previewStarting=false;
    A.preview?.stop();
    A.updateTelemetry?.({});updatePreviewTransport();
  }
  function stopTransport(){
    if(A.nativeHost?.standalone){A.nativeHost.send('preview-stop');return;}
    stopPreview();
  }
  function renderHeader(s){
    const sessions=[...A.PRESETS,...(s.snapshots||[])].map(p=>({value:p.id,label:p.name}));
    if(!sessions.some(p=>p.value===s.presetId))sessions.unshift({value:s.presetId||'current',label:s.sessionName});
    const chosen=sessions.find(p=>p.value===s.presetId); if(chosen)chosen.label=s.sessionName;
    return `<header class="topbar">
      <div class="brand"><svg class="brand-mark" viewBox="0 0 50 60" fill="none" aria-hidden="true"><path d="M25 1 49 15v30L25 59 1 45V15Z" stroke="currentColor" stroke-width="2.3"/><path d="m13 43 12-29 12 29M17 35h16M1 22h7M42 38h7" stroke="currentColor" stroke-width="2.3"/></svg><div class="brand-copy"><span class="brand-eyebrow">LIBERTY MUSIC SOFTWARE</span><strong class="brand-title">ARRANGIA</strong><span class="brand-subtitle">${et('INTELLIGENT VIRTUAL BAND')}</span></div></div>
      <div class="session-area"><div class="session-top">${select('presetId',sessions,s.presetId,{label:t('Session')})}${button(t('Save'),{action:'save-session',className:'session-save',title:t('Save the current session')})}</div><div class="session-controls"><span class="meter-label">${et('METER')}</span>${select('meter',['4/4','3/4','6/8','5/4','7/8'],s.meter,{attrs:'title="'+et('Time signature')+'"'})}${select('key',A.KEYS.map(value=>({value,label:value.replace('#','♯').replace('b','♭')})),s.key,{className:'key-field',attrs:'title="'+et('Musical key')+'"'})}${renderTransport(s)}</div></div>
      <div class="header-right"><div class="output-area"><div class="bpm-box"><label class="micro-label" for="preview-tempo">TEMPO / BPM</label><input id="preview-tempo" class="bpm-value" type="number" min="20" max="300" step="1" data-bind="bpm" aria-label="${et('Preview tempo in BPM')}" value="${e(s.bpm)}"></div><div class="header-master">${range('master.volume',t('Master'),s.master.volume,{min:-60,max:6,step:.1,format:'db',skew:3.214})}</div><div class="meter-display" aria-label="${et('Audio output meters')}"><span>L<b class="meter-track"><i id="meter-left"></i></b></span><span>R<b class="meter-track"><i id="meter-right"></i></b></span><i class="clip-led" id="clip-led"></i></div></div><div class="header-actions">${button('<i class="led '+(s.bandEnabled?'active':'')+'"></i>'+et('Band'),{action:'toggle',value:'bandEnabled',raw:true,className:'band-button '+(s.bandEnabled?'active':''),attrs:'aria-pressed="'+s.bandEnabled+'"'})}${button('✦ '+t('Generate'),{action:'generate',className:'primary generate-button'})}${button(A.icon('refresh')+' '+et('Variation'),{action:'variation',className:'variation-button',raw:true})}<span class="seed-label">${et('SEED')} ${e(s.seed)}</span></div></div></header>`;
  }
  function renderTabs(s){
    const language=A.i18n.getLanguage();
    return '<nav class="navigation" aria-label="'+et('Workspaces')+'"><div class="tabs" role="tablist" aria-label="'+et('ARRANGIA workspaces')+'">'+A.TABS.map(tab=>'<button type="button" role="tab" class="tab" id="tab-'+e(tab)+'" aria-selected="'+(s.activeTab===tab)+'" aria-controls="workspace-panel" tabindex="'+(s.activeTab===tab?0:-1)+'" data-action="tab" data-value="'+e(tab)+'">'+et(tab.toUpperCase())+'</button>').join('')+'</div><div class="navigation-tools">'+button(A.icon('plugin')+'<span>'+et('Load a plug-in…')+'</span>',{action:'plugin-dialog',value:s.selectedMusician,raw:true,className:'navigation-plugin-button',attrs:'id="open-instrument-browser" aria-label="'+et('Load an external instrument')+'"'})+'<span class="tagline">'+et('THE BAND THAT PLAYS WITH YOU.')+'</span><div class="language-switch" role="group" aria-label="'+et('Interface language')+'">'+['fr','en'].map(code=>button(code.toUpperCase(),{action:'set-language',value:code,className:language===code?'active':'',title:code==='fr'?'Français':'English',attrs:'aria-label="'+(code==='fr'?'Français':'English')+'" aria-pressed="'+(language===code)+'"'})).join('')+'</div></div></nav>';
  }
  function filterStyles(s,large){
    const prefix=large?'style':'sidebar'; const q=ui[prefix+'Query'].trim().toLowerCase();
    return allStyles().filter(style=>{
      const byName=!q||(style.name+' '+style.genre+' '+style.mood+' '+style.description).toLowerCase().includes(q);
      const genre=ui[prefix+'Genre']==='all'||style.genre===ui[prefix+'Genre'];
      const tempo=ui[prefix+'Tempo']==='all'||(ui[prefix+'Tempo']==='slow'?style.bpm<90:ui[prefix+'Tempo']==='fast'?style.bpm>130:style.bpm>=90&&style.bpm<=130);
      const mood=!large||ui.styleMood==='all'||style.mood===ui.styleMood;
      return byName&&genre&&tempo&&mood&&(!ui[prefix+'Favorites']||favorite(s.favoriteStyles,style.id));
    });
  }
  function renderStyleCards(s,large){return filterStyles(s,large).map(style=>'<article class="style-card '+(s.styleId===style.id?'selected':'')+'"><button type="button" class="style-card-main" data-action="select-style" data-value="'+e(style.id)+'" aria-label="Apply '+e(style.name)+'"><span class="style-genre">'+e(style.genre)+'</span><strong class="style-name">'+e(style.name)+'</strong><span class="style-meta">'+e(style.bpm)+' BPM · '+e(style.meter)+' · '+e(style.mood)+'</span>'+(large?'<span class="style-description">'+e(style.description)+'</span>':'')+'</button>'+star('favorite-style',style.id,favorite(s.favoriteStyles,style.id),'Favorite '+style.name)+'</article>').join('')||'<p class="empty-state">No matching styles.<br>Try a different search or filter.</p>';}
  function styleFooter(s){return '<footer class="style-footer"><div class="style-navigation">'+button(A.icon('chevronLeft'),{action:'style-prev',className:'icon-button',raw:true,attrs:'aria-label="Previous style"'})+'<span class="current-style">'+e(currentStyle(s).name)+'</span>'+button(A.icon('chevronRight'),{action:'style-next',className:'icon-button',raw:true,attrs:'aria-label="Next style"'})+'</div><p class="style-help">Selecting a style applies its groove to your chords. Tempo is a recommendation; playback uses the host or preview transport.</p></footer>';}
  function renderStyleBrowser(s,large=false){return large?library.renderPage(s,'styles'):library.renderSidebar(s);}
  function renderChords(s){return '<div class="chord-grid" data-scroll="chords">'+s.bars.map((bar,i)=>'<button type="button" class="chord-card '+(i===s.selectedBar?'selected':'')+'" data-action="select-bar" data-value="'+i+'" aria-label="'+et('Edit bar {number}: {chord}',{number:i+1,chord:bar.chord})+'" aria-pressed="'+(i===s.selectedBar)+'"><span class="chord-number">'+et('BAR')+' '+String(i+1).padStart(2,'0')+'</span><span class="chord-name">'+e(bar.chord)+'</span><span class="chord-section">'+et(bar.section)+'</span><span class="chord-energy" style="width:'+Math.round((bar.energy||.64)*100)+'%"></span></button>').join('')+'</div>';}
  function renderChordEditor(s){
    const bar=s.bars[s.selectedBar]||s.bars[0],draft=ui.chordDraft==null?bar.chord:ui.chordDraft;
    const beats=Number(s.meter.split('/')[0])||4;
    return `<section class="chord-editor" aria-label="${et('Chord editor')}"><div class="edit-bar-head"><strong class="section-kicker">${et('EDIT BAR {number}',{number:s.selectedBar+1})}</strong><span class="edit-bar-state">${et(bar.section)} · ${et('{count} beats',{count:beats})}</span></div><div class="chord-input-row"><input type="text" id="chord-input" aria-label="${et('Chord for selected bar')}" value="${e(draft)}" maxlength="24" spellcheck="false" autocomplete="off">${button(t('Apply chord'),{action:'apply-chord',className:'primary'})}</div><p class="chord-hint">${et('Triads, sevenths, suspended, 6 / 9 / 11 / 13, diminished and slash chords.')}</p><div class="chord-options">${select('bars.'+s.selectedBar+'.section',options(A.SECTIONS),bar.section,{label:t('Section')})}${select('ui.repeatLength',[1,2,4,8].map(n=>({value:n,label:t(n===1?'{count} bar':'{count} bars',{count:n})})),ui.repeatLength,{label:t('Duration')})}${button(t('Repeat'),{action:'repeat-bars',title:t('Repeat the selected chord for this duration')})}</div></section>`;
  }
  function renderCompose(s){
    return `<div class="compose-grid"><section class="panel main-panel compose-panel"><div class="panel-heading"><div class="heading-copy"><h2>${et('02 / SONG ARCHITECT')}</h2><p>${et('{count} bars · {key} tonic · {meter}',{count:s.bars.length,key:s.key,meter:s.meter})}</p></div><span class="ready-badge"><i class="led"></i>${et('READY')}</span></div>${renderChords(s)}${renderChordEditor(s)}<div class="progression-library">${select('ui.progression',[{value:'',label:t('Choose a musical starting point…')},...A.PROGRESSIONS.map(p=>({value:p.id,label:t(p.name)}))],'',{label:t('Progression library')})}</div></section><aside class="panel chemistry-panel"><div class="panel-heading"><div class="heading-copy"><h2>${et('03 / BAND CHEMISTRY')}</h2><p>${et('Six musicians. One musical intention.')}</p></div></div><div class="chemistry-controls">${range('chemistry.energy',t('Band energy'),s.chemistry.energy)}${range('chemistry.interaction',t('Band interaction'),s.chemistry.interaction)}${range('chemistry.density',t('Arrangement density'),s.chemistry.density)}<hr>${range('chemistry.humanize',t('Humanize'),s.chemistry.humanize)}${range('chemistry.complexity',t('Complexity'),s.chemistry.complexity)}${range('chemistry.swing',t('Swing'),s.chemistry.swing)}</div><p class="chemistry-note"><i class="led active"></i><span>${et('Shared accents · harmonic space')}<br>${et('Controlled, repeatable performance')}</span></p></aside></div>`;
  }
  function renderArrange(s){
    const bar=s.bars[s.selectedBar],count=A.MUSICIANS.filter(m=>bar.musicians[m.id]).length;
    const families=[{value:'inherit',label:t('Inherit current style')},...Array.from(new Set(allStyles().map(v=>v.genre))).map(g=>({value:g,label:t(g)}))];
    return `<section class="panel main-panel arrange-panel"><div class="panel-heading"><div class="heading-copy"><h2>${et('02 / SONG ARCHITECT / ARRANGE')}</h2><p>${et('Design the ensemble’s journey. Up to 64 bars.')}</p></div><div class="arrange-bar-count"><span>${et('Bars')}</span>${A.number('ui.barCount',s.bars.length,{min:1,max:64})}</div></div><div class="arrange-body"><div class="arrange-main" data-scroll="arrange-main">${renderChords(s)}${renderChordEditor(s)}</div><aside class="section-character" data-scroll="section-character"><h3>${et('SECTION CHARACTER')}</h3><p class="section-description">${et('Editing the selected bar. Copy to its section, then Generate to refresh rhythms.')}</p>${select('bars.'+s.selectedBar+'.family',families,bar.family,{label:t('Musical family')})}${range('bars.'+s.selectedBar+'.energy',t('Section energy'),bar.energy)}<h4>${et('MUSICIANS IN THIS BAR')}</h4><div class="section-musicians">${A.MUSICIANS.map(m=>button(t(m.name),{action:'toggle',value:'bars.'+s.selectedBar+'.musicians.'+m.id,className:bar.musicians[m.id]?'active':'',attrs:'aria-pressed="'+!!bar.musicians[m.id]+'"'})).join('')}</div>${button(t('Apply to this section'),{action:'apply-section',className:'primary'})}${button(t('Remove selected bar'),{action:'remove-bar'})}<div class="section-summary"><strong>${et(bar.section)}</strong><p>${et('{count} musicians · energy {energy}%',{count,energy:Math.round(bar.energy*100)})}</p></div></aside></div></section>`;
  }
  function presetCategory(p){return p.group||p.category||'My snapshots';}
  function filteredPresets(s){
    const presets=[...A.PRESETS,...(s.snapshots||[])]; const q=ui.presetQuery.toLowerCase().trim();
    return presets.filter(p=>(ui.presetGroup==='All sessions'||presetCategory(p)===ui.presetGroup||(ui.presetGroup==='My snapshots'&&(s.snapshots||[]).some(x=>x.id===p.id)))&&(!q||(p.name+' '+presetCategory(p)).toLowerCase().includes(q))&&(!ui.presetFavorites||favorite(s.favoritePresets,p.id)));
  }
  function renderPresets(s){return library.renderPage(s,'sessions');}
  function renderBandStrips(s){return `<section class="virtual-band" aria-label="${et('Virtual band mixer')}"><div class="band-row-heading"><div class="band-row-heading-left"><h2>${et('04 / VIRTUAL BAND')}</h2><p>${et('Internal synths · native plug-in instruments')}</p></div><span class="ensemble-count">${et('ENSEMBLE / 06')}</span></div><div class="musician-grid">`+A.MUSICIANS.map(m=>{
    const part=s.musicians[m.id],prefix='musicians.'+m.id+'.',name=t(m.name);
    const source=part.source==='external'?'MIDI':part.source==='both'?'MIDI+':A.pluginOccupied(m.id)?'PLUG':'INT';
    const sourceLabel=t(A.PLUGIN_SOURCES.find(item=>item.value===part.source)?.label||part.source);
    return `<article class="musician-card ${s.selectedMusician===m.id?'selected':''}" data-musician="${e(m.id)}"><div class="musician-head"><button type="button" class="musician-select" data-action="select-musician" data-value="${e(m.id)}" aria-label="${et('Select {musician}',{musician:name})}" aria-pressed="${s.selectedMusician===m.id}"><span class="musician-index">${e(m.number)}</span><span class="musician-role">${et(m.role)}</span></button><i class="led" data-musician-led="${e(m.id)}"></i><button type="button" class="source-badge ${part.source!=='internal'?'external':''}" data-action="edit-musician" data-value="${e(m.id)}" title="${et('Output route: {route}',{route:sourceLabel})}">${source}<i></i></button></div>${A.renderPluginStrip(m.id)}${A.internalSynthControl(m.id,select(prefix+'tone',options(m.tones),part.tone,{className:'musician-tone',attrs:'aria-label="'+et('{musician} internal instrument tone',{musician:name})+'"'}))}<div class="musician-buttons">${button('M',{action:'toggle',value:prefix+'mute',className:part.mute?'active':'',attrs:'aria-label="'+et('Mute {musician}',{musician:name})+'" aria-pressed="'+part.mute+'"'})}${button('S',{action:'toggle',value:prefix+'solo',className:part.solo?'active':'',attrs:'aria-label="'+et('Solo {musician}',{musician:name})+'" aria-pressed="'+part.solo+'"'})}${button(t('FREEZE'),{action:'toggle',value:prefix+'freeze',className:'freeze-button '+(part.freeze?'active':''),attrs:'aria-label="'+et('Freeze {musician}',{musician:name})+'" aria-pressed="'+part.freeze+'"'})}${button(A.icon('refresh'),{action:'regenerate',value:m.id,className:'regenerate-icon',raw:true,attrs:'aria-label="'+et('Regenerate {musician}',{musician:name})+'"'})}</div>${range(prefix+'level',t('Level'),part.level,{format:'level'})}${range(prefix+'pan',t('Pan'),part.pan,{min:-1,max:1,format:'pan'})}</article>`;
    }).join('')+'</div></section>';}
  function renderMain(s){switch(s.activeTab){case 'arrange':return renderArrange(s);case 'band':return A.renderBand(s);case 'performance':return A.renderPerformance(s);case 'styles':return renderStyleBrowser(s,true);case 'presets':return renderPresets(s);case 'mixer':return A.renderMixer(s);case 'settings':return A.renderSettings(s);default:return renderCompose(s);}}
  function rememberFocus(){const element=document.activeElement;if(!root.contains(element))return null;const item={};for(const attr of ['data-ui','data-bind','id','data-action','data-value'])if(element.hasAttribute(attr))item[attr]=element.getAttribute(attr);if(item['data-bind'])item.instance=[...root.querySelectorAll('[data-bind]')].filter(v=>v.dataset.bind===item['data-bind']).indexOf(element);item.browserSurface=element.closest('[data-browser-surface]')?.dataset.browserSurface;if('selectionStart'in element){try{item.start=element.selectionStart;item.end=element.selectionEnd;}catch{}}return item;}
  function restoreFocus(info){if(!info)return;const attr=info['data-ui']?'data-ui':info['data-bind']?'data-bind':info.id?'id':info['data-action']?'data-action':null;if(!attr)return;let elements=[...root.querySelectorAll('['+attr+']')];let matches=elements.filter(v=>v.getAttribute(attr)===info[attr]&&(!info['data-value']||v.getAttribute('data-value')===info['data-value'])&&(!info.browserSurface||v.closest('[data-browser-surface]')?.dataset.browserSurface===info.browserSurface));let el=matches[info.instance||0]||matches[0];if(el){el.focus({preventScroll:true});if(info.start!=null&&el.setSelectionRange){try{el.setSelectionRange(info.start,info.end);}catch{}}}}
  function render(options={}){
    const focus=options.focus===false?null:rememberFocus(); const scroll={};root.querySelectorAll('[data-scroll]').forEach(el=>{scroll[el.dataset.scroll]={top:el.scrollTop,left:el.scrollLeft};});
    const state=store.getState();root.innerHTML=renderHeader(state)+renderTabs(state)+'<div class="workspace"><div class="main-grid">'+renderStyleBrowser(state)+'<div id="workspace-panel" role="tabpanel" aria-labelledby="tab-'+e(state.activeTab)+'" tabindex="-1">'+renderMain(state)+'</div></div>'+renderBandStrips(state)+'</div>';
    root.querySelectorAll('[data-scroll]').forEach(el=>{const value=scroll[el.dataset.scroll];if(value){el.scrollTop=value.top;el.scrollLeft=value.left;}});restoreFocus(focus);
    playbackMarker=null;A.updateTelemetry?.(lastTelemetry);updatePreviewTransport();
  }
  function toast(message){const el=document.getElementById('toast');clearTimeout(ui.toastTimer);el.textContent=A.message(message);el.classList.add('visible');ui.toastTimer=setTimeout(()=>el.classList.remove('visible'),3200);}
  A.notify=toast;
  function updateRanges(path,value){root.querySelectorAll('input[type=range][data-bind]').forEach(input=>{if(input.dataset.bind===path){A.writeRange(input,value);const formatted=A.formatValue(value,input.dataset.format);input.setAttribute('aria-valuetext',formatted);const output=input.parentElement.querySelector('output');if(output)output.textContent=formatted;}});}
  function set(path,value){return store.set(path,value);}
  function setUI(name,value){ui[name]=value;render();}
  function batch(fn){suppressRender=true;try{return fn();}finally{suppressRender=false;render();}}
  function changeBarCount(value){const s=store.getState(),count=Math.max(1,Math.min(64,Math.round(num(value,s.bars.length))));const bars=structuredClone(s.bars);while(bars.length<count)bars.push(structuredClone(bars[bars.length-1]));bars.length=count;batch(()=>{set('bars',bars);set('selectedBar',Math.min(s.selectedBar,count-1));});ui.chordDraft=null;render();}
  function applyChord(){const input=document.getElementById('chord-input');if(!input)return;const chord=input.value.trim();let parsed;try{parsed=A.parseChord(chord);}catch{parsed=null;}if(!parsed||parsed.valid===false){input.setAttribute('aria-invalid','true');toast('Enter a valid chord, for example C, Am7, Dsus4 or G/B.');input.focus();return;}const s=store.getState();ui.chordDraft=null;set('bars.'+s.selectedBar+'.chord',chord);toast(t('Bar {number} · {chord}',{number:s.selectedBar+1,chord}));}
  function saveDialog(){lastFocus=document.activeElement;dialogKind='save';const s=store.getState();dialogRoot.innerHTML='<div class="dialog-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">'+et('Save musical session')+'</h2><p>'+et('Keep this arrangement, its musician settings and mixer balance as your own snapshot. Hosted plug-in states are saved in the native host project.')+'</p><label class="field" for="snapshot-name"><span class="field-label">'+et('Session name')+'</span><input type="text" id="snapshot-name" maxlength="100" value="'+e(s.sessionName)+'" autocomplete="off"></label><div class="dialog-actions">'+button(t('Cancel'),{action:'close-dialog'})+button(t('Save session'),{action:'confirm-save',className:'primary'})+'</div></section></div>';const input=document.getElementById('snapshot-name');input.focus();input.select();}
  function closeDialog(){const pluginMusician=pluginView?.musician;dialogRoot.innerHTML='';dialogKind=null;pluginView=null;if(lastFocus?.isConnected)lastFocus.focus({preventScroll:true});else if(pluginMusician)root.querySelector('[data-action="plugin-dialog"][data-value="'+pluginMusician+'"]')?.focus({preventScroll:true});else root.querySelector('[data-action="save-session"]')?.focus({preventScroll:true});}
  function paintPluginDialog(initialFocus=false){
    if(dialogKind!=='plugins'||!pluginView)return;
    const active=document.activeElement,within=dialogRoot.contains(active);
    const focus=within?{id:active.id,action:active.dataset.action,value:active.dataset.value,bind:active.dataset.bind}:null;
    if(within&&active.type==='search'){focus.start=active.selectionStart;focus.end=active.selectionEnd;}
    const scroll=dialogRoot.querySelector('.plugin-catalog-list')?.scrollTop||0;
    const bodyScroll=dialogRoot.querySelector('.plugin-dialog-body')?.scrollTop||0;
    dialogRoot.innerHTML=A.renderPluginDialog(store.getState(),pluginView);
    dialogRoot.querySelector('.plugin-catalog-list').scrollTop=scroll;
    dialogRoot.querySelector('.plugin-dialog-body').scrollTop=bodyScroll;
    let target;
    if(focus){target=[...dialogRoot.querySelectorAll('button,input,select')].find(el=>!el.disabled&&(focus.bind?el.dataset.bind===focus.bind:focus.id?el.id===focus.id:el.dataset.action===focus.action&&el.dataset.value===focus.value));}
    if(initialFocus)target=dialogRoot.querySelector('#plugin-search:not(:disabled)')||dialogRoot.querySelector('#plugin-close');
    if(!target&&within)target=dialogRoot.querySelector('#plugin-close');
    if(target){target.focus({preventScroll:true});if(focus?.start!=null&&target.setSelectionRange)target.setSelectionRange(focus.start,focus.end);}
  }
  function pluginDialog(id){
    if(!A.MUSICIANS.some(m=>m.id===id))return;
    lastFocus=document.activeElement;dialogKind='plugins';pluginView={musician:id,query:'',format:'all',manufacturer:'all',selectedId:'',diagnosticsOpen:false};
    paintPluginDialog(true);
    if(A.plugins.isAvailable())A.plugins.request('host-plugins-refresh');
  }
  function pluginCommand(action,payload){const result=A.plugins.request(action,payload);if(!result.sent)toast(result.message);}
  function exportPluginDiagnostics(){
    const bytes=new TextEncoder().encode(JSON.stringify(A.pluginDiagnosticReport(),null,2));
    const filename='ARRANGIA-plugin-diagnostic.json';
    if(A.nativeHost){A.nativeHost.exportFile(filename,bytes);return;}
    const url=URL.createObjectURL(new Blob([bytes],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=filename;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  function resetDialog(){lastFocus=document.activeElement;dialogKind='reset';dialogRoot.innerHTML='<div class="dialog-backdrop"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title"><h2 id="dialog-title">'+et('Reset the current session?')+'</h2><p>'+et('Return to the first arrangement. Save a snapshot first if you want to keep your current changes.')+'</p><div class="dialog-actions">'+button(t('Cancel'),{action:'close-dialog'})+button(t('Reset session'),{action:'confirm-reset',className:'primary'})+'</div></section></div>';dialogRoot.querySelector('button').focus();}
  function exportState(){if(A.nativeHost){A.nativeHost.exportFile('ARRANGIA-session.json',new TextEncoder().encode(store.serialize()));return;}const blob=new Blob([store.serialize()],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='ARRANGIA-session.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);toast('Session exported.');}
  function exportMIDI(){
    const bytes=A.exportMIDI(store.getState());
    if(A.nativeHost){A.nativeHost.exportFile('ARRANGIA-arrangement.mid',bytes);return;}
    const url=URL.createObjectURL(new Blob([bytes],{type:'audio/midi'}));
    const link=document.createElement('a');link.href=url;link.download='ARRANGIA-arrangement.mid';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),2000);
    toast('MIDI exported · six musician tracks, tempo and chord markers.');
  }
  function importState(){if(A.nativeHost){A.nativeHost.importSession();return;}const input=document.createElement('input');input.type='file';input.accept='.json,application/json';input.addEventListener('change',async()=>{const file=input.files?.[0];if(!file)return;if(file.size>8*1024*1024){toast('Choose an ARRANGIA session smaller than 8 MB.');return;}try{const result=store.restore(await file.text());if(result===false)throw new Error('Invalid session');ui.chordDraft=null;render();toast('Session restored.');}catch{toast('This file is not a valid ARRANGIA session.');}});input.click();}
  const actions={
    'set-language'(language){if(language==='fr'||language==='en')A.i18n.setLanguage(language);},
    'preview-toggle':togglePreview,
    'preview-stop':stopTransport,
    tab(value){if(A.TABS.includes(value)){ui.chordDraft=null;set('activeTab',value);}},
    'select-bar'(value){ui.chordDraft=null;set('selectedBar',Number(value));},
    'apply-chord':applyChord,
    'repeat-bars'(){const s=store.getState();const bar=s.bars[s.selectedBar];const count=Number(ui.repeatLength)||2;const bars=structuredClone(s.bars);for(let n=0;n<count&&s.selectedBar+n<64;n++)bars[s.selectedBar+n]=structuredClone(bar);set('bars',bars);toast(t('Chord repeated across {count} bars.',{count}));},
    'apply-section'(){const s=store.getState();const selected=s.bars[s.selectedBar];const bars=s.bars.map(b=>b.section===selected.section?{...b,energy:selected.energy,family:selected.family,musicians:structuredClone(selected.musicians)}:b);set('bars',bars);toast(t('Character applied to {section}.',{section:t(selected.section)}));},
    'remove-bar'(){const s=store.getState();if(s.bars.length<=1){toast('An arrangement needs at least one bar.');return;}const bars=s.bars.filter((_,i)=>i!==s.selectedBar);ui.chordDraft=null;batch(()=>{set('selectedBar',Math.min(s.selectedBar,bars.length-1));set('bars',bars);});},
    toggle(path){set(path,!read(store.getState(),path));},
    generate(){store.generate();toast(t('Arrangement pattern generated · seed {seed}',{seed:store.getState().seed}));},
    variation(){store.generate({variation:true});toast(t('New variation · seed {seed}',{seed:store.getState().seed}));},
    regenerate(value){const s=store.getState(),id=value||s.selectedMusician;if(s.musicians[id]?.freeze){toast('Unfreeze this musician before regenerating its part.');return;}store.generate({variation:true,musician:id});toast(t('{musician} pattern regenerated.',{musician:t(A.MUSICIANS.find(x=>x.id===id)?.name||'Musician')}));},
    'select-musician'(id){set('selectedMusician',id);},
    'edit-musician'(id){batch(()=>{set('selectedMusician',id);set('activeTab','band');});},
    'plugin-dialog':pluginDialog,
    'plugin-select'(id){if(!pluginView)return;pluginView.selectedId=id;paintPluginDialog();},
    'plugin-refresh'(){pluginCommand('host-plugins-refresh');},
    'plugin-scan'(){pluginCommand('host-plugins-scan');},
    'plugin-cancel-scan'(){pluginCommand('host-plugins-cancel');},
    'plugin-toggle-diagnostics'(){if(pluginView){pluginView.diagnosticsOpen=!pluginView.diagnosticsOpen;paintPluginDialog();}},
    'plugin-export-diagnostics':exportPluginDiagnostics,
    'plugin-browse'(id){pluginCommand('host-plugin-browse',{musician:id});},
    'plugin-load'(id){if(pluginView)pluginCommand('host-plugin-load',{musician:id,pluginId:pluginView.selectedId});},
    'plugin-editor'(id){pluginCommand('host-plugin-editor',{musician:id});},
    'plugin-remove'(id){pluginCommand('host-plugin-remove',{musician:id});},
    'plugin-bypass'(id){pluginCommand('host-plugin-bypass',{musician:id,bypassed:!A.plugins.getSlot(id).bypassed});},
    'select-style'(id){store.applyStyle(id);toast(t('{name} selected.',{name:currentStyle(store.getState()).name}));},
    'favorite-style'(id){const list=store.getState().favoriteStyles||[];set('favoriteStyles',favorite(list,id)?list.filter(x=>x!==id):[...list,id]);},
    'filter-favorite-styles'(prefix){setUI(prefix+'Favorites',!ui[prefix+'Favorites']);},
    'style-prev'(){cycleStyle(-1);},'style-next'(){cycleStyle(1);},
    'preset-group'(group){setUI('presetGroup',group);},
    'preview-preset'(id){set('previewPresetId',id);},
    'load-preset'(id){ui.chordDraft=null;store.loadPreset(id);toast('Session loaded.');},
    'favorite-preset'(id){const list=store.getState().favoritePresets||[];set('favoritePresets',favorite(list,id)?list.filter(x=>x!==id):[...list,id]);},
    'filter-favorite-presets'(){setUI('presetFavorites',!ui.presetFavorites);},
    'preset-prev'(){cyclePreset(-1);},'preset-next'(){cyclePreset(1);},
    'preset-random'(){const s=store.getState(),list=filteredPresets(s);if(list.length)set('previewPresetId',list[Math.floor(Math.random()*list.length)].id);},
    'save-session':saveDialog,
    'confirm-save'(){const name=document.getElementById('snapshot-name')?.value.trim();if(!name){document.getElementById('snapshot-name')?.focus();return;}try{store.saveSnapshot(name);closeDialog();toast(t('Session saved: {name}',{name}));}catch(error){toast(error.message||'Unable to save session.');}},
    'close-dialog':closeDialog,
    'reset-session':resetDialog,
    'confirm-reset'(){stopTransport();ui.chordDraft=null;store.reset();closeDialog();toast('First session restored.');},
    'export-state':exportState,'import-state':importState,'export-midi':exportMIDI,
    'reset-midi'(id){store.dispatch('reset-midi',{musician:id||store.getState().selectedMusician});toast(store.isEngineConnected()?'MIDI reset sent to engine.':'MIDI reset requested. Connect the host engine to send notes-off.');},
    step(value){const [lane,indexText]=value.split(':');const index=Number(indexText);const s=store.getState();if(!s.patterns[lane]||index<0||index>=16)return;set('patterns.'+lane+'.'+index,s.patterns[lane][index]>0?0:96);}
  };
  function cycleStyle(delta){const s=store.getState(),list=filterStyles(s,s.activeTab==='styles');if(!list.length)return;const i=list.findIndex(v=>v.id===s.styleId);const n=i<0?(delta>0?0:list.length-1):(i+delta+list.length)%list.length;store.applyStyle(list[n].id);}
  function cyclePreset(delta){const s=store.getState(),list=filteredPresets(s);if(!list.length)return;const i=list.findIndex(v=>v.id===s.previewPresetId);const n=i<0?0:(i+delta+list.length)%list.length;set('previewPresetId',list[n].id);}
  document.addEventListener('click',event=>{const target=event.target.closest('[data-action]');if(!target||(!root.contains(target)&&!dialogRoot.contains(target)))return;const handler=actions[target.dataset.action];if(handler){try{const result=handler(target.dataset.value||'',target,event);if(result&&typeof result.catch==='function')result.catch(error=>toast(error.message||'This action could not be completed.'));}catch(error){console.error(error);toast(error.message||'This action could not be completed.');}}});
  root.addEventListener('input',event=>{
    const input=event.target;
    if(input.id==='chord-input'){ui.chordDraft=input.value;input.removeAttribute('aria-invalid');return;}
    if(input.dataset.ui){ui[input.dataset.ui]=input.value;render();return;}
    if(input.type==='range'&&input.dataset.bind){suppressRender=true;try{set(input.dataset.bind,A.readRange(input));}finally{suppressRender=false;}updateRanges(input.dataset.bind,read(store.getState(),input.dataset.bind));}
  });
  root.addEventListener('change',event=>{
    const input=event.target; const path=input.dataset.bind;if(!path)return;
    try{
      if(path.startsWith('ui.')){const name=path.slice(3);if(name==='barCount'){changeBarCount(input.value);return;}if(name==='progression'){const progression=A.PROGRESSIONS.find(v=>v.id===input.value);if(progression){const s=store.getState();const base=s.bars[0];batch(()=>{set('selectedBar',0);set('bars',progression.chords.map((chord,i)=>({...structuredClone(base),chord,section:i<2?'VERSE':'CHORUS'})));});ui.chordDraft=null;render();toast(progression.name);}return;}setUI(name,name==='repeatLength'?Number(input.value):input.value);return;}
      if(path==='presetId'){ui.chordDraft=null;store.loadPreset(input.value);return;}
      if(input.type==='range'){render();return;}
      set(path,input.type==='number'?num(input.value):input.value);
    }catch(error){toast(error.message||'Unable to change this value.');render();}
  });
  dialogRoot.addEventListener('input',event=>{if(dialogKind==='plugins'&&event.target.id==='plugin-search'){pluginView.query=event.target.value;paintPluginDialog();}});
  dialogRoot.addEventListener('change',event=>{
    if(dialogKind!=='plugins')return;
    const input=event.target;
    if(input.id==='plugin-format'||input.id==='plugin-manufacturer'){pluginView[input.id==='plugin-format'?'format':'manufacturer']=input.value;paintPluginDialog();}
    if(input.id==='plugin-musician'&&A.MUSICIANS.some(m=>m.id===input.value)){pluginView.musician=input.value;paintPluginDialog();}
    if(input.dataset.pluginRoute===pluginView.musician){
      set('musicians.'+pluginView.musician+'.source',input.value);
    }
  });
  document.addEventListener('keydown',event=>{
    if(dialogKind){
      const item=event.target.closest('[data-action="plugin-select"]');
      if(dialogKind==='plugins'&&item){
        if(event.key==='Enter'){event.preventDefault();pluginView.selectedId=item.dataset.value;actions['plugin-load'](pluginView.musician);return;}
        const keys=['ArrowDown','ArrowUp','Home','End'];
        if(keys.includes(event.key)){
          event.preventDefault();const items=[...dialogRoot.querySelectorAll('[data-action="plugin-select"]')];
          const index=items.indexOf(item), next=event.key==='Home'?0:event.key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,index+(event.key==='ArrowDown'?1:-1)));
          const id=items[next]?.dataset.value;if(id){pluginView.selectedId=id;paintPluginDialog();const target=[...dialogRoot.querySelectorAll('[data-action="plugin-select"]')].find(el=>el.dataset.value===id);target?.focus({preventScroll:true});target?.scrollIntoView({block:'nearest'});}return;
        }
      }
      if(event.key==='Escape'){event.preventDefault();closeDialog();return;}if(event.key==='Enter'&&dialogKind==='save'&&event.target.id==='snapshot-name'){event.preventDefault();actions['confirm-save']();return;}if(event.key==='Tab'){const elements=[...dialogRoot.querySelectorAll('button,input,select,[tabindex="0"]')].filter(el=>!el.matches(':disabled'));const first=elements[0],last=elements[elements.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}return;}
    if(event.target.id==='chord-input'&&event.key==='Enter'){event.preventDefault();applyChord();return;}
    if(event.target.getAttribute('role')==='tab'){
      const i=A.TABS.indexOf(event.target.dataset.value);let n;
      if(event.key==='ArrowRight')n=(i+1)%A.TABS.length;else if(event.key==='ArrowLeft')n=(i+A.TABS.length-1)%A.TABS.length;else if(event.key==='Home')n=0;else if(event.key==='End')n=A.TABS.length-1;
      if(n!==undefined){event.preventDefault();actions.tab(A.TABS[n]);root.querySelector('#tab-'+A.TABS[n])?.focus({preventScroll:true});}
    }
    if(event.target.matches('input[type=range][data-skew]')&&['ArrowUp','ArrowDown','ArrowRight','ArrowLeft','Home','End'].includes(event.key)){event.preventDefault();const input=event.target,min=Number(input.dataset.paramMin),max=Number(input.dataset.paramMax),increment=Number(input.dataset.paramStep);let value=Number(read(store.getState(),input.dataset.bind));if(event.key==='Home')value=min;else if(event.key==='End')value=max;else value+=['ArrowUp','ArrowRight'].includes(event.key)?increment:-increment;set(input.dataset.bind,Number(Math.max(min,Math.min(max,value)).toFixed(6)));return;}
    const step=event.target.closest('[data-action="step"]');if(step&&['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();const[lane,index]=step.dataset.value.split(':');const value=store.getState().patterns[lane][Number(index)];set('patterns.'+lane+'.'+index,Math.max(0,Math.min(127,value+(event.key==='ArrowUp'?8:-8))));}
  });
  store.subscribe(()=>{if(!suppressRender){render();paintPluginDialog();}});
  let pluginSlotsKey='';
  A.plugins.subscribe(snapshot=>{
    if(snapshot.error&&snapshot.error!==lastPluginError)toast(snapshot.error);
    lastPluginError=snapshot.error;
    const key=JSON.stringify(snapshot.slots);
    if(key!==pluginSlotsKey){pluginSlotsKey=key;render();}
    paintPluginDialog();
  });
  // The host and the preview use the same display path; meters measure audio.
  A.updateTelemetry=(values={})=>{
    const {left=0,right=0,playing=false,clip=false,activity={},barIndex=0,step=0}=values;
    lastTelemetry={left,right,playing,clip,activity,barIndex,step,bpm:values.bpm};
    [['meter-left',left],['meter-right',right]].forEach(([id,value])=>{const el=document.getElementById(id);if(el)el.style.height=Math.max(0,Math.min(1,Number(value)||0))*100+'%';});
    const led=document.getElementById('transport-led');if(led)led.classList.toggle('active',!!playing);
    const clipLed=document.getElementById('clip-led');if(clipLed)clipLed.style.background=clip?'#d56a64':'';
    root.querySelectorAll('[data-musician-led]').forEach(el=>{el.style.background=activity[el.dataset.musicianLed]?'#48bf9a':'';});
    const marker=playing?barIndex+':'+step:'stopped';
    if(marker!==playbackMarker){
      playbackMarker=marker;
      root.querySelectorAll('[data-action="select-bar"]').forEach(el=>el.classList.toggle('is-playing',!!playing&&Number(el.dataset.value)===barIndex));
      root.querySelectorAll('[data-step-index]').forEach(el=>el.classList.toggle('is-playing',!!playing&&Number(el.dataset.stepIndex)===step));
      updatePreviewTransport(lastTelemetry);
    }
    if(store.isEngineConnected())updatePreviewTransport(lastTelemetry);
  };
  A.preview=typeof A.createAudioPreview==='function'?A.createAudioPreview(store,{
    onTelemetry:values=>A.updateTelemetry(values),
    onStatus:status=>{updatePreviewTransport(status);if(status.error)toast(status.error);}
  }):null;
  window.addEventListener('arrangia:engine-connection',event=>{
    if(event.detail?.connected)stopPreview();
    updatePreviewTransport();
  });
  window.addEventListener('pagehide',stopPreview);
  window.addEventListener('arrangia:language',()=>{
    root.setAttribute('aria-label',t('ARRANGIA music arranger'));
    render();paintPluginDialog();
  });
  root.setAttribute('aria-label',t('ARRANGIA music arranger'));
  A.render=render;
  A.ui=ui;
  render();
})(globalThis.Arrangia = globalThis.Arrangia || {});
