/* One musical library shared by the sidebar and the full Styles / Sessions pages. */
(function (A) {
  'use strict';

  const words = {
    fr: {
      'browser.tags': 'Tags', 'browser.anyTag': 'Tous les tags', 'browser.title': 'NAVIGATEUR PRO', 'browser.library': 'BIBLIOTHÈQUE',
      'browser.styles': 'Styles', 'browser.sessions': 'Sessions', 'browser.all': 'Tout',
      'browser.favorites': 'Favoris', 'browser.snapshots': 'Mes sessions',
      'browser.families': 'FAMILLES MUSICALES', 'browser.allFamilies': 'Toutes les familles',
      'browser.searchStyles': 'Rechercher un style…', 'browser.searchSessions': 'Rechercher une session…',
      'browser.searchLabel': 'Rechercher dans les {kind}', 'browser.clearSearch': 'Effacer la recherche',
      'browser.tempo': 'Tempo', 'browser.anyTempo': 'Tous les tempos',
      'browser.slow': 'Lent · < 90', 'browser.medium': 'Modéré · 90–130', 'browser.fast': 'Rapide · > 130',
      'browser.meter': 'Métrique', 'browser.anyMeter': 'Toutes les métriques',
      'browser.mood': 'Ambiance', 'browser.anyMood': 'Toutes les ambiances',
      'browser.sort': 'Trier', 'browser.recommended': 'Ordre de la bibliothèque',
      'browser.nameAsc': 'Nom · A → Z', 'browser.tempoAsc': 'Tempo · croissant',
      'browser.tempoDesc': 'Tempo · décroissant', 'browser.familySort': 'Famille musicale',
      'browser.reset': 'Réinitialiser', 'browser.resetLabel': 'Réinitialiser tous les filtres et le tri',
      'browser.result': '{count} résultat', 'browser.results': '{count} résultats',
      'browser.totalStyles': '{count} styles · {families} familles',
      'browser.totalSessions': '{count} sessions · usine et personnelles',
      'browser.filteredCount': '{count} sur {total}', 'browser.filterCount': '{count} filtres actifs',
      'browser.noResults': 'Aucun résultat', 'browser.emptyHelp': 'Élargissez votre recherche ou réinitialisez les filtres.',
      'browser.noFavorites': 'Votre sélection personnelle', 'browser.favoriteHelp': 'Ajoutez une étoile aux styles ou aux sessions que vous souhaitez retrouver ici.',
      'browser.noSnapshots': 'Vos sessions, au même endroit', 'browser.snapshotHelp': 'Enregistrez votre arrangement pour retrouver ses accords, ses musiciens et son mixage ici.',
      'browser.preview': 'SÉLECTION', 'browser.loaded': 'Chargé', 'browser.current': 'ACTUELLEMENT CHARGÉ',
      'browser.loadStyle': 'Charger ce style', 'browser.loadSession': 'Charger cette session',
      'browser.addFavorite': 'Ajouter {name} aux favoris', 'browser.removeFavorite': 'Retirer {name} des favoris',
      'browser.favoriteAction': 'Ajouter aux favoris', 'browser.unfavoriteAction': 'Retirer des favoris',
      'browser.open': 'Ouvrir le navigateur', 'browser.openFilters': 'Tous les filtres',
      'browser.previous': 'Sélection précédente', 'browser.next': 'Sélection suivante',
      'browser.select': 'Sélectionner {name}', 'browser.resultsLabel': 'Résultats : {kind}',
      'browser.keyboard': '↑ ↓ parcourir · Entrée charger', 'browser.styleHint': 'Applique le groove et la métrique. Vos accords sont conservés.',
      'browser.sessionHint': 'Charge les accords, les réglages des musiciens et le mixage.',
      'browser.transportHint': 'Le transport hôte garde la main sur le tempo de lecture.',
      'browser.style': 'Style', 'browser.progression': 'GRILLE D’ACCORDS', 'browser.bars': '{count} mesures',
      'browser.moreBars': '+ {count}', 'browser.savedSession': 'Arrangement, musiciens et mixage enregistrés.',
      'browser.personal': 'Personnel', 'browser.factory': 'Usine', 'browser.save': 'Enregistrer sous…',
      'browser.styleLoaded': 'Style chargé : {name}', 'browser.sessionLoaded': 'Session chargée : {name}',
      'browser.failure': 'Le chargement a échoué.', 'browser.clearFamily': 'Retirer le filtre de famille',
      'browser.selectedNotLoaded': 'Sélectionnez puis chargez pour modifier l’arrangement.'
    },
    en: {
      'browser.tags': 'Tags', 'browser.anyTag': 'All tags', 'browser.title': 'PRO BROWSER', 'browser.library': 'LIBRARY',
      'browser.styles': 'Styles', 'browser.sessions': 'Sessions', 'browser.all': 'All',
      'browser.favorites': 'Favorites', 'browser.snapshots': 'My sessions',
      'browser.families': 'MUSICAL FAMILIES', 'browser.allFamilies': 'All families',
      'browser.searchStyles': 'Search styles…', 'browser.searchSessions': 'Search sessions…',
      'browser.searchLabel': 'Search {kind}', 'browser.clearSearch': 'Clear search',
      'browser.tempo': 'Tempo', 'browser.anyTempo': 'Any tempo',
      'browser.slow': 'Slow · < 90', 'browser.medium': 'Medium · 90–130', 'browser.fast': 'Fast · > 130',
      'browser.meter': 'Meter', 'browser.anyMeter': 'Any meter',
      'browser.mood': 'Mood', 'browser.anyMood': 'Every mood',
      'browser.sort': 'Sort', 'browser.recommended': 'Library order',
      'browser.nameAsc': 'Name · A → Z', 'browser.tempoAsc': 'Tempo · low to high',
      'browser.tempoDesc': 'Tempo · high to low', 'browser.familySort': 'Musical family',
      'browser.reset': 'Reset', 'browser.resetLabel': 'Reset all filters and sorting',
      'browser.result': '{count} result', 'browser.results': '{count} results',
      'browser.totalStyles': '{count} styles · {families} families',
      'browser.totalSessions': '{count} sessions · factory and personal',
      'browser.filteredCount': '{count} of {total}', 'browser.filterCount': '{count} active filters',
      'browser.noResults': 'No matching results', 'browser.emptyHelp': 'Broaden your search or reset the filters.',
      'browser.noFavorites': 'Your personal collection', 'browser.favoriteHelp': 'Star the styles or sessions you want to find here.',
      'browser.noSnapshots': 'Your sessions, in one place', 'browser.snapshotHelp': 'Save your arrangement to keep its chords, musicians and mixer settings here.',
      'browser.preview': 'SELECTION', 'browser.loaded': 'Loaded', 'browser.current': 'CURRENTLY LOADED',
      'browser.loadStyle': 'Load this style', 'browser.loadSession': 'Load this session',
      'browser.addFavorite': 'Add {name} to favorites', 'browser.removeFavorite': 'Remove {name} from favorites',
      'browser.favoriteAction': 'Add to favorites', 'browser.unfavoriteAction': 'Remove from favorites',
      'browser.open': 'Open musical browser', 'browser.openFilters': 'All filters',
      'browser.previous': 'Previous selection', 'browser.next': 'Next selection',
      'browser.select': 'Select {name}', 'browser.resultsLabel': '{kind} results',
      'browser.keyboard': '↑ ↓ browse · Enter load', 'browser.styleHint': 'Applies the groove and meter. Your chords are preserved.',
      'browser.sessionHint': 'Loads the chords, musician settings and mixer balance.',
      'browser.transportHint': 'The host transport controls the playback tempo.',
      'browser.style': 'Style', 'browser.progression': 'CHORD PROGRESSION', 'browser.bars': '{count} bars',
      'browser.moreBars': '+ {count}', 'browser.savedSession': 'Your saved arrangement, musician settings and mixer balance.',
      'browser.personal': 'Personal', 'browser.factory': 'Factory', 'browser.save': 'Save as…',
      'browser.styleLoaded': 'Style loaded: {name}', 'browser.sessionLoaded': 'Session loaded: {name}',
      'browser.failure': 'This item could not be loaded.', 'browser.clearFamily': 'Clear family filter',
      'browser.selectedNotLoaded': 'Select an item, then load it to change the arrangement.'
    }
  };
  A.i18n?.register(words);
  const t = (key, values = {}) => A.t ? A.t('browser.' + key, values, words.en['browser.' + key])
    : words.en['browser.' + key].replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
  const esc = value => A.escape(value);
  const dataLabel = (value, category) => A.i18n?.dataLabel(value, category) || String(value || '');
  const icon = name => A.icon(name);
  const modes = ['styles', 'sessions'];
  const sorts = ['recommended', 'name', 'tempo-asc', 'tempo-desc', 'family'];
  const families = () => [...new Set(A.STYLES.map(style => style.genre))];
  const blankFilters = () => ({ query: '', genre: 'all', tempo: 'all', meter: 'all', mood: 'all', tag: 'all', collection: 'all', sort: 'recommended', selectedId: null });
  const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[’‘]/g, "'").trim();
  const favoriteIds = (state, mode) => mode === 'styles' ? state.favoriteStyles || [] : state.favoritePresets || [];

  function entriesFor(state, mode) {
    const styles = new Map(A.STYLES.map(style => [style.id, style]));
    const source = mode === 'styles' ? A.STYLES : [...A.PRESETS, ...(state.snapshots || [])];
    const favorites = new Set(favoriteIds(state, mode));
    return source.map((item, index) => {
      const personal = mode === 'sessions' && Boolean(item.state);
      const style = mode === 'styles' ? item : styles.get(personal ? item.state.styleId : item.styleId);
      const description = personal ? t('savedSession')
        : A.i18n?.description(item, mode === 'styles' ? 'style' : 'preset') || item.description || '';
      const chords = mode === 'sessions' ? (personal ? item.state.bars.map(bar => bar.chord) : item.chords || []) : [];
      const entry = {
        id: item.id, name: item.name, genre: style?.genre || '', mood: style?.mood || '',
        bpm: personal ? item.state.bpm : style?.bpm || 0, meter: personal ? item.state.meter : style?.meter || '',
        group: personal ? t('snapshots') : item.group || item.category || '', styleName: style?.name || '',
        description, chords, personal, favorite: favorites.has(item.id), index,
        loaded: item.id === (mode === 'styles' ? state.styleId : state.presetId), item
      };
      entry.tags = [...new Set([entry.genre, entry.mood, entry.group, entry.meter, ...(Array.isArray(item.tags) ? item.tags : [])].filter(value => typeof value === 'string' && value.trim()))];
      entry.search = fold([entry.name, entry.genre, dataLabel(entry.genre, 'genres'), entry.mood,
        dataLabel(entry.mood, 'moods'), entry.group, dataLabel(entry.group, 'factorygroups'),
        entry.description, item.description, entry.styleName, entry.bpm, entry.meter, entry.tags.join(' '), chords.join(' ')].join(' '));
      return entry;
    });
  }

  function matches(entry, filters, omit = '') {
    if (omit !== 'query' && filters.query && !fold(filters.query).split(/\s+/).every(word => entry.search.includes(word))) return false;
    if (omit !== 'genre' && filters.genre !== 'all' && filters.genre !== entry.genre) return false;
    if (omit !== 'tempo' && filters.tempo !== 'all') {
      if (filters.tempo === 'slow' && entry.bpm >= 90) return false;
      if (filters.tempo === 'medium' && (entry.bpm < 90 || entry.bpm > 130)) return false;
      if (filters.tempo === 'fast' && entry.bpm <= 130) return false;
    }
    if (omit !== 'meter' && filters.meter !== 'all' && filters.meter !== entry.meter) return false;
    if (omit !== 'mood' && filters.mood !== 'all' && filters.mood !== entry.mood) return false;
    if (omit !== 'tag' && filters.tag && filters.tag !== 'all' && !entry.tags.includes(filters.tag)) return false;
    if (omit !== 'collection' && filters.collection === 'favorites' && !entry.favorite) return false;
    if (omit !== 'collection' && filters.collection === 'snapshots' && !entry.personal) return false;
    return true;
  }

  function sortEntries(entries, order) {
    const language = A.i18n?.getLanguage() || 'en';
    const compareNames = (a, b) => a.name.localeCompare(b.name, language, { sensitivity: 'base', numeric: true }) || a.index - b.index;
    return entries.slice().sort((a, b) => {
      if (order === 'name') return compareNames(a, b);
      if (order === 'tempo-asc') return a.bpm - b.bpm || compareNames(a, b);
      if (order === 'tempo-desc') return b.bpm - a.bpm || compareNames(a, b);
      if (order === 'family') return dataLabel(a.genre, 'genres').localeCompare(dataLabel(b.genre, 'genres'), language, { sensitivity: 'base' }) || compareNames(a, b);
      return a.index - b.index;
    });
  }

  const filterCount = filters => ['query', 'genre', 'tempo', 'meter', 'mood', 'tag', 'collection'].filter(key => key === 'query' ? Boolean(filters.query.trim()) : filters[key] !== 'all').length;

  A.createMusicalBrowser = function createMusicalBrowser(store, options = {}) {
    if (!store?.getState || !store?.applyStyle || !store?.loadPreset) throw new TypeError('A session store is required.');
    const ui = { mode: 'styles', styles: blankFilters(), sessions: blankFilters() };
    let boundRoot = null, unbind = null;
    const changed = () => options.onChange?.();
    const modeFor = state => state.activeTab === 'styles' ? 'styles' : state.activeTab === 'presets' ? 'sessions' : ui.mode;
    const validMode = mode => modes.includes(mode) ? mode : ui.mode;

    function view(mode = modeFor(store.getState()), state = store.getState()) {
      mode = validMode(mode);
      const filters = ui[mode], all = entriesFor(state, mode);
      const entries = sortEntries(all.filter(entry => matches(entry, filters)), filters.sort);
      const requested = filters.selectedId || (mode === 'styles' ? state.styleId : state.previewPresetId || state.presetId);
      const selected = entries.find(entry => entry.id === requested) || entries.find(entry => entry.loaded) || entries[0] || null;
      const familyMatches = all.filter(entry => matches(entry, filters, 'genre'));
      return {
        mode, filters: { ...filters }, entries, selected, total: all.length,
        counts: { all: all.length, favorites: all.filter(entry => entry.favorite).length, snapshots: all.filter(entry => entry.personal).length },
        families: [{ id: 'all', name: t('allFamilies'), count: familyMatches.length },
          ...families().map(genre => ({ id: genre, name: dataLabel(genre, 'genres'), count: familyMatches.filter(entry => entry.genre === genre).length }))],
        activeFilters: filterCount(filters), changed: filterCount(filters) > 0 || filters.sort !== 'recommended'
      };
    }

    function setFilter(mode, key, value) {
      mode = validMode(mode);
      const allowed = {
        genre: ['all', ...families()], tempo: ['all', 'slow', 'medium', 'fast'],
        meter: ['all', ...new Set(A.STYLES.map(style => style.meter)), ...new Set((store.getState().snapshots || []).map(item => item.state.meter))],
        mood: ['all', ...new Set(A.STYLES.map(style => style.mood))],
        tag: ['all', ...new Set(entriesFor(store.getState(), mode).flatMap(entry => entry.tags))],
        collection: mode === 'styles' ? ['all', 'favorites'] : ['all', 'favorites', 'snapshots'], sort: sorts
      };
      if (key === 'query') value = String(value).slice(0, 200);
      else if (!Array.isArray(allowed[key]) || !allowed[key].includes(value)) return false;
      if (ui[mode][key] === value) return true;
      ui[mode][key] = value;
      changed();
      return true;
    }

    function selectEntry(mode, id) {
      mode = validMode(mode);
      if (!view(mode).entries.some(entry => entry.id === id)) return false;
      ui[mode].selectedId = id;
      changed();
      return true;
    }

    function move(mode, amount) {
      const current = view(mode), list = current.entries;
      if (!list.length) return null;
      const index = Math.max(0, list.findIndex(entry => entry.id === current.selected?.id));
      const next = amount === 'first' ? 0 : amount === 'last' ? list.length - 1 : Math.max(0, Math.min(list.length - 1, index + amount));
      selectEntry(current.mode, list[next].id);
      return list[next].id;
    }

    function load(mode, id) {
      const current = view(mode), entry = current.entries.find(item => item.id === (id || current.selected?.id));
      if (!entry) return false;
      ui[current.mode].selectedId = entry.id;
      options.beforeLoad?.(current.mode, entry);
      if (current.mode === 'styles') store.applyStyle(entry.id);
      else store.loadPreset(entry.id);
      options.onLoaded?.(t(current.mode === 'styles' ? 'styleLoaded' : 'sessionLoaded', { name: entry.name }), current.mode, entry);
      return true;
    }

    function toggleFavorite(mode, id) {
      mode = validMode(mode);
      if (!entriesFor(store.getState(), mode).some(entry => entry.id === id)) return false;
      const state = store.getState(), list = favoriteIds(state, mode);
      store.set(mode === 'styles' ? 'favoriteStyles' : 'favoritePresets', list.includes(id) ? list.filter(value => value !== id) : [...list, id]);
      return true;
    }

    function reset(mode) {
      mode = validMode(mode);
      const selectedId = ui[mode].selectedId;
      ui[mode] = { ...blankFilters(), selectedId };
      changed();
    }

    function setMode(mode) {
      if (!modes.includes(mode)) return false;
      ui.mode = mode;
      const state = store.getState();
      if (['styles', 'presets'].includes(state.activeTab)) navigate(mode);
      else changed();
      return true;
    }

    function navigate(mode) {
      mode = validMode(mode);
      ui.mode = mode;
      const tab = mode === 'styles' ? 'styles' : 'presets';
      if (options.onNavigate) options.onNavigate(tab);
      else store.set('activeTab', tab);
    }

    const attrs = (mode, action, value = '') => ' data-action="browser-' + action + '" data-browser-mode="' + mode + '" data-value="' + esc(value) + '"';
    function action(mode, name, value, label, className = '', extra = '') {
      return '<button type="button" class="button ' + className + '"' + attrs(mode, name, value) + extra + '>' + label + '</button>';
    }
    function selectFilter(mode, surface, key, label, items, value, className = '') {
      const id = 'browser-' + surface + '-' + mode + '-' + key;
      return '<label class="field browser-field ' + className + '" for="' + id + '"><span class="field-label">' + esc(label) + '</span><span class="select-wrap"><select id="' + id + '" data-browser-filter="' + key + '" data-browser-mode="' + mode + '" aria-label="' + esc(label) + '">' + items.map(item => '<option value="' + esc(item.value) + '"' + (item.value === value ? ' selected' : '') + '>' + esc(item.label) + '</option>').join('') + '</select>' + icon('chevrons') + '</span></label>';
    }
    function modeButtons(mode) {
      return '<div class="browser-modes" role="group" aria-label="' + esc(t('library')) + '">' + modes.map(item => action(item, 'mode', item, esc(t(item)), item === mode ? 'active' : '', ' aria-pressed="' + (item === mode) + '"')).join('') + '</div>';
    }
    function search(current, surface) {
      const mode = current.mode;
      return '<div class="browser-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg><input type="search" id="browser-' + surface + '-' + mode + '-query" data-browser-filter="query" data-browser-mode="' + mode + '" placeholder="' + esc(t(mode === 'styles' ? 'searchStyles' : 'searchSessions')) + '" aria-label="' + esc(t('searchLabel', { kind: t(mode).toLocaleLowerCase() })) + '" value="' + esc(current.filters.query) + '" autocomplete="off" spellcheck="false">' + (current.filters.query ? action(mode, 'clear-query', '', icon('close'), 'browser-clear', ' aria-label="' + esc(t('clearSearch')) + '"') : '') + '</div>';
    }
    function collections(current, className = '') {
      const names = ['all', 'favorites', ...(current.mode === 'sessions' ? ['snapshots'] : [])];
      return '<div class="browser-collections ' + className + '" role="group" aria-label="' + esc(t('library')) + '">' + names.map(name => action(current.mode, 'collection', name, '<span>' + (name === 'favorites' ? icon('star') : '') + esc(t(name)) + '</span><small>' + current.counts[name] + '</small>', current.filters.collection === name ? 'active' : '', ' aria-pressed="' + (current.filters.collection === name) + '"')).join('') + '</div>';
    }
    function favoriteButton(current, entry, full = false, focusable = true) {
      const label = t(entry.favorite ? 'removeFavorite' : 'addFavorite', { name: entry.name });
      return action(current.mode, 'favorite', entry.id, icon('star') + (full ? '<span>' + esc(t(entry.favorite ? 'unfavoriteAction' : 'favoriteAction')) + '</span>' : ''), 'browser-favorite ' + (entry.favorite ? 'is-favorite' : '') + (full ? ' browser-favorite-full' : ''), ' aria-pressed="' + entry.favorite + '" aria-label="' + esc(label) + '" title="' + esc(label) + '"' + (!focusable ? ' tabindex="-1"' : ''));
    }
    function resultList(current, surface) {
      const compact = surface === 'sidebar';
      let html = current.entries.map(entry => {
        const selected = current.selected?.id === entry.id;
        return '<article class="browser-result ' + (selected ? 'selected ' : '') + (entry.loaded ? 'is-loaded' : '') + '" role="listitem">'
          + '<button type="button" class="browser-result-select" id="browser-' + surface + '-' + current.mode + '-item-' + esc(entry.id) + '"' + attrs(current.mode, 'select', entry.id) + ' data-browser-result="' + esc(entry.id) + '" aria-pressed="' + selected + '" aria-label="' + esc(t('select', { name: entry.name })) + '" tabindex="' + (selected ? '0' : '-1') + '">'
          + '<span class="browser-result-top"><span class="browser-family-name">' + esc(dataLabel(entry.genre, 'genres')) + '</span>'
          + (entry.loaded ? '<span class="browser-loaded"><i class="led active"></i>' + esc(t('loaded')) + '</span>' : entry.personal ? '<span class="browser-personal">' + esc(t('personal')) + '</span>' : '') + '</span>'
          + '<strong class="browser-result-name">' + esc(entry.name) + '</strong>'
          + '<span class="browser-result-meta"><span>' + entry.bpm + ' BPM</span><span>' + esc(entry.meter) + '</span><span>' + esc(dataLabel(entry.mood, 'moods')) + '</span>' + (!compact && current.mode === 'sessions' ? '<span>' + esc(t('bars', { count: entry.chords.length })) + '</span>' : '') + '</span>'
          + (!compact && current.mode === 'styles' ? '<span class="browser-result-description">' + esc(entry.description) + '</span>' : '')
          + '</button>' + favoriteButton(current, entry, false, selected) + '</article>';
      }).join('');
      if (!html) {
        const collection = current.filters.collection;
        const emptyCollection = collection !== 'all' && current.counts[collection] === 0;
        const title = emptyCollection ? (collection === 'favorites' ? 'noFavorites' : 'noSnapshots') : 'noResults';
        const help = emptyCollection ? (collection === 'favorites' ? 'favoriteHelp' : 'snapshotHelp') : 'emptyHelp';
        html = '<div class="browser-empty"><span class="browser-empty-icon">' + icon(collection === 'favorites' ? 'star' : 'refresh') + '</span><strong>' + esc(t(title)) + '</strong><p>' + esc(t(help)) + '</p>' + action(current.mode, 'reset', '', esc(t('reset')), 'browser-empty-reset') + '</div>';
      }
      return '<div class="browser-results" role="list" aria-label="' + esc(t('resultsLabel', { kind: t(current.mode) })) + '" data-scroll="browser-' + surface + '-' + current.mode + '-results">' + html + '</div>';
    }
    function familySelect(current, surface, className = '') {
      return selectFilter(current.mode, surface, 'genre', t('families'), current.families.map(item => ({ value: item.id, label: item.name + ' · ' + item.count })), current.filters.genre, className);
    }
    function inspector(current) {
      const entry = current.selected;
      if (!entry) return '<aside class="browser-inspector browser-inspector-empty"><p>' + esc(t('selectedNotLoaded')) + '</p></aside>';
      const isStyle = current.mode === 'styles';
      return '<aside class="browser-inspector" data-scroll="browser-page-' + current.mode + '-inspector" aria-label="' + esc(t('preview')) + '">'
        + '<p class="browser-kicker">' + esc(t(entry.loaded ? 'current' : 'preview')) + '</p>'
        + '<h3 class="browser-detail-title">' + esc(entry.name) + '</h3>'
        + '<p class="browser-detail-family">' + esc(dataLabel(entry.genre, 'genres')) + ' · ' + esc(dataLabel(entry.mood, 'moods')) + '</p>'
        + '<div class="browser-facts"><div><strong>' + entry.bpm + '</strong><small>BPM</small></div><div><strong>' + esc(entry.meter) + '</strong><small>' + esc(t('meter')) + '</small></div>' + (!isStyle ? '<div><strong>' + entry.chords.length + '</strong><small>' + esc(t('bars', { count: '' }).trim()) + '</small></div>' : '') + '</div>'
        + '<div class="browser-tags">' + entry.tags.map(tag => action(current.mode, 'tag', tag, esc(dataLabel(tag, 'moods')), 'browser-tag' + (current.filters.tag === tag ? ' active' : ''), ' aria-pressed="' + (current.filters.tag === tag) + '"')).join('') + '</div>'
        + '<p class="browser-detail-description">' + esc(entry.description) + '</p>'
        + (!isStyle ? '<div class="browser-chords"><p class="browser-kicker">' + esc(t('progression')) + '</p><div>' + entry.chords.slice(0, 8).map(chord => '<span>' + esc(chord) + '</span>').join('') + (entry.chords.length > 8 ? '<span class="browser-more-chords">' + esc(t('moreBars', { count: entry.chords.length - 8 })) + '</span>' : '') + '</div><p class="browser-style-link">' + esc(t('style')) + '<strong>' + esc(entry.styleName) + '</strong></p>' : '')
        + '<div class="browser-load-actions">' + action(current.mode, 'load', entry.id, esc(t(isStyle ? 'loadStyle' : 'loadSession')), 'primary browser-load')
        + favoriteButton(current, entry, true) + '<p class="browser-load-hint">' + esc(t(isStyle ? 'styleHint' : 'sessionHint')) + (isStyle ? ' ' + esc(t('transportHint')) : '') + '</p></div></aside>';
    }
    function navigation(current, surface) {
      return '<div class="browser-selection-navigation">' + action(current.mode, 'previous', '', icon('chevronLeft'), 'icon-button', ' aria-label="' + esc(t('previous')) + '"' + (!current.entries.length ? ' disabled' : ''))
        + '<span>' + esc(current.selected?.name || t('noResults')) + '</span>'
        + action(current.mode, 'next', '', icon('chevronRight'), 'icon-button', ' aria-label="' + esc(t('next')) + '"' + (!current.entries.length ? ' disabled' : '')) + '</div>';
    }

    function renderSidebar(state = store.getState()) {
      const mode = modeFor(state); ui.mode = mode;
      const current = view(mode, state);
      return '<section class="panel style-sidebar music-sidebar" data-browser-surface="sidebar" data-browser-mode="' + mode + '" aria-label="' + esc(t('library')) + '">'
        + '<div class="panel-heading"><div class="heading-copy"><h2>01 / ' + esc(t('library')) + '</h2><p>' + esc(t(mode === 'styles' ? 'totalStyles' : 'totalSessions', { count: current.total, families: families().length })) + '</p></div>'
        + action(mode, 'open', '', icon('arrowRight'), 'browser-open', ' aria-label="' + esc(t('open')) + '" title="' + esc(t('open')) + '"') + '</div>'
        + modeButtons(mode) + search(current, 'sidebar') + familySelect(current, 'sidebar', 'browser-sidebar-family')
        + collections(current, 'browser-sidebar-collections')
        + '<div class="browser-sidebar-count"><span aria-live="polite">' + esc(t('filteredCount', { count: current.entries.length, total: current.total })) + '</span>'
        + action(mode, 'open', '', esc(t('openFilters')) + (current.activeFilters ? ' <b>' + current.activeFilters + '</b>' : ''), 'browser-text-button') + '</div>'
        + resultList(current, 'sidebar')
        + '<footer class="browser-sidebar-footer">' + navigation(current, 'sidebar')
        + action(mode, 'load', current.selected?.id || '', esc(t(mode === 'styles' ? 'loadStyle' : 'loadSession')), 'primary browser-load', !current.selected ? ' disabled' : '') + '</footer></section>';
    }

    function renderPage(state = store.getState(), mode = modeFor(state)) {
      mode = validMode(mode); ui.mode = mode;
      const current = view(mode, state), f = current.filters;
      const labelOptions = values => values.map(value => ({ value, label: dataLabel(value, 'moods') }));
      return '<section class="panel main-panel music-browser ' + (mode === 'styles' ? 'styles-panel' : 'presets-panel') + '" data-browser-surface="page" data-browser-mode="' + mode + '">'
        + '<div class="panel-heading"><div class="heading-copy"><h2>' + (mode === 'styles' ? '01' : '06') + ' / ' + esc(t('title')) + '</h2><p>' + esc(t(mode === 'styles' ? 'totalStyles' : 'totalSessions', { count: current.total, families: families().length })) + '</p></div><div class="browser-page-heading-actions">' + modeButtons(mode)
        + (mode === 'sessions' ? A.button(t('save'), { action: 'save-session', className: 'browser-save' }) : '') + '</div></div>'
        + '<div class="browser-layout"><aside class="browser-categories" data-scroll="browser-page-' + mode + '-categories">'
        + collections(current) + '<h3>' + esc(t('families')) + '</h3><div class="browser-families">'
        + current.families.map(family => action(mode, 'genre', family.id, '<span>' + esc(family.name) + '</span><small>' + family.count + '</small>', 'browser-family ' + (f.genre === family.id ? 'active' : ''), ' aria-pressed="' + (f.genre === family.id) + '"')).join('') + '</div></aside>'
        + '<div class="browser-content">' + search(current, 'page')
        + '<div class="browser-compact-navigation">' + collections(current) + familySelect(current, 'page') + '</div>'
        + '<div class="browser-filters">'
        + selectFilter(mode, 'page', 'tempo', t('tempo'), [{ value: 'all', label: t('anyTempo') }, { value: 'slow', label: t('slow') }, { value: 'medium', label: t('medium') }, { value: 'fast', label: t('fast') }], f.tempo)
        + selectFilter(mode, 'page', 'meter', t('meter'), [{ value: 'all', label: t('anyMeter') }, ...[...new Set(entriesFor(state, mode).map(entry => entry.meter))].map(value => ({ value, label: value }))], f.meter)
        + selectFilter(mode, 'page', 'mood', t('mood'), [{ value: 'all', label: t('anyMood') }, ...labelOptions([...new Set(A.STYLES.map(style => style.mood))])], f.mood)
        + '</div>' + selectFilter(mode, 'page', 'tag', t('tags'), [{ value: 'all', label: t('anyTag') }, ...[...new Set(entriesFor(state, mode).flatMap(entry => entry.tags))].sort().map(value => ({ value, label: dataLabel(value, 'moods') }))], f.tag)
        + '<div class="browser-results-toolbar"><span class="browser-result-count" aria-live="polite">' + esc(t(current.entries.length === 1 ? 'result' : 'results', { count: current.entries.length })) + '</span>'
        + selectFilter(mode, 'page', 'sort', t('sort'), ['recommended', 'nameAsc', 'tempoAsc', 'tempoDesc', 'familySort'].map((key, index) => ({ value: sorts[index], label: t(key) })), f.sort, 'browser-sort')
        + action(mode, 'reset', '', icon('refresh') + '<span>' + esc(t('reset')) + '</span>', 'browser-reset', ' title="' + esc(t('resetLabel')) + '" aria-label="' + esc(t('resetLabel')) + '"' + (!current.changed ? ' disabled' : '')) + '</div>'
        + resultList(current, 'page') + '<p class="browser-keyboard-hint">' + esc(t('keyboard')) + '</p></div>' + inspector(current) + '</div></section>';
    }

    function focusResult(mode, surface, id) {
      if (!boundRoot || !id) return;
      const target = [...boundRoot.querySelectorAll('[data-browser-surface="' + surface + '"] [data-browser-result]')].find(element => element.dataset.browserMode === mode && element.dataset.browserResult === id);
      if (target) { target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    }

    function bind(element) {
      unbind?.(); boundRoot = element;
      const onClick = event => {
        const target = event.target.closest('[data-action^="browser-"]');
        if (!target || !element.contains(target)) return;
        const mode = target.dataset.browserMode, value = target.dataset.value, actionName = target.dataset.action.slice(8);
        try {
          if (actionName === 'mode') setMode(value);
          else if (actionName === 'open') navigate(mode);
          else if (actionName === 'select') selectEntry(mode, value);
          else if (actionName === 'load') load(mode, value);
          else if (actionName === 'favorite') toggleFavorite(mode, value);
          else if (actionName === 'tag') setFilter(mode, 'tag', ui[mode].tag === value ? 'all' : value);
          else if (actionName === 'collection' || actionName === 'genre') setFilter(mode, actionName, value);
          else if (actionName === 'reset') reset(mode);
          else if (actionName === 'clear-query') setFilter(mode, 'query', '');
          else if (actionName === 'previous' || actionName === 'next') {
            const surface = target.closest('[data-browser-surface]').dataset.browserSurface;
            const id = move(mode, actionName === 'previous' ? -1 : 1);
            const result = [...element.querySelectorAll('[data-browser-surface="' + surface + '"] [data-browser-result]')].find(item => item.dataset.browserResult === id);
            result?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          }
        } catch (error) { options.onError?.(error.message || t('failure')); }
      };
      const onInput = event => {
        const target = event.target;
        if (target.dataset.browserFilter === 'query') setFilter(target.dataset.browserMode, 'query', target.value);
      };
      const onChange = event => {
        const target = event.target;
        if (target.matches('select[data-browser-filter]')) setFilter(target.dataset.browserMode, target.dataset.browserFilter, target.value);
      };
      const onKey = event => {
        const target = event.target, surface = target.closest('[data-browser-surface]');
        if (!surface) return;
        const mode = surface.dataset.browserMode;
        const isResult = target.hasAttribute('data-browser-result');
        if (isResult && ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'].includes(event.key)) {
          event.preventDefault();
          const amount = { ArrowDown: 1, ArrowUp: -1, Home: 'first', End: 'last', PageDown: 5, PageUp: -5 }[event.key];
          focusResult(mode, surface.dataset.browserSurface, move(mode, amount));
        } else if (isResult && event.key === 'Enter') {
          event.preventDefault();
          try { load(mode, target.dataset.browserResult); } catch (error) { options.onError?.(error.message || t('failure')); }
        } else if (target.dataset.browserFilter === 'query' && event.key === 'ArrowDown') {
          event.preventDefault(); focusResult(mode, surface.dataset.browserSurface, view(mode).selected?.id);
        } else if (target.dataset.browserFilter === 'query' && event.key === 'Escape' && target.value) {
          event.preventDefault(); setFilter(mode, 'query', '');
        }
      };
      element.addEventListener('click', onClick);
      element.addEventListener('input', onInput);
      element.addEventListener('change', onChange);
      element.addEventListener('keydown', onKey);
      unbind = () => {
        element.removeEventListener('click', onClick); element.removeEventListener('input', onInput);
        element.removeEventListener('change', onChange); element.removeEventListener('keydown', onKey);
        boundRoot = null; unbind = null;
      };
      return unbind;
    }

    return { getView: view, setFilter, setMode, select: selectEntry, move, load, toggleFavorite, reset, navigate,
      renderSidebar, renderPage, bind, dispose() { unbind?.(); } };
  };
})(globalThis.Arrangia = globalThis.Arrangia || {});
