/*
 * RoMa Viajes · Pestaña Itinerario (solo lectura) + clima
 * Uso:  mountItinerario(document.getElementById('tab-itinerario'));
 * Datos: Apps Script (URL /exec + token, se configuran una vez en la propia pestaña).
 * Clima: Open-Meteo, modelo JMA (Agencia Meteorológica de Japón) + respaldo best_match.
 * Todo queda guardado en el teléfono para verlo sin señal.
 */
(function (global) {
  'use strict';

  var LS = { cfg: 'itn_cfg', data: 'itn_data', wx: 'itn_wx' };
  var DATA_TTL = 30 * 60 * 1000;   // revisar planilla cada 30 min
  var WX_TTL = 60 * 60 * 1000;     // clima cada 1 h

  var CITIES = {
    'Tokio':        { lat: 35.6895, lon: 139.6917, jp: true },
    'Hakone':       { lat: 35.2324, lon: 139.1069, jp: true },
    'Takayama':     { lat: 36.1461, lon: 137.2522, jp: true },
    'Shirakawa-Go': { lat: 36.2578, lon: 136.9061, jp: true },
    'Kanazawa':     { lat: 36.5780, lon: 136.6480, jp: true },
    'Kioto':        { lat: 35.0116, lon: 135.7681, jp: true },
    'Nagasaki':     { lat: 32.7503, lon: 129.8777, jp: true },
    'Fukuoka':      { lat: 33.5902, lon: 130.4017, jp: true },
    'Nikko':        { lat: 36.7480, lon: 139.6040, jp: true },
    'Santiago':     { lat: -33.393, lon: -70.786 },
    'Toronto':      { lat: 43.678, lon: -79.625 },
    'Vancouver':    { lat: 49.197, lon: -123.182 }
  };
  var JP_CITIES = Object.keys(CITIES).filter(function (c) { return CITIES[c].jp; });

  var WMO = {
    0: ['☀️', 'Despejado'], 1: ['🌤️', 'Mayormente despejado'], 2: ['⛅', 'Parcial'], 3: ['☁️', 'Nublado'],
    45: ['🌫️', 'Niebla'], 48: ['🌫️', 'Niebla'],
    51: ['🌦️', 'Llovizna'], 53: ['🌦️', 'Llovizna'], 55: ['🌧️', 'Llovizna'],
    56: ['🌧️', 'Llovizna helada'], 57: ['🌧️', 'Llovizna helada'],
    61: ['🌧️', 'Lluvia débil'], 63: ['🌧️', 'Lluvia'], 65: ['🌧️', 'Lluvia fuerte'],
    66: ['🌧️', 'Lluvia helada'], 67: ['🌧️', 'Lluvia helada'],
    71: ['🌨️', 'Nieve débil'], 73: ['🌨️', 'Nieve'], 75: ['❄️', 'Nieve fuerte'], 77: ['🌨️', 'Granizo fino'],
    80: ['🌦️', 'Chubascos'], 81: ['🌧️', 'Chubascos'], 82: ['⛈️', 'Chubascos fuertes'],
    85: ['🌨️', 'Chubascos de nieve'], 86: ['❄️', 'Chubascos de nieve'],
    95: ['⛈️', 'Tormenta'], 96: ['⛈️', 'Tormenta con granizo'], 99: ['⛈️', 'Tormenta con granizo']
  };

  /* ---------------- utilidades ---------------- */
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin espacio */ } }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function linkify(s) {
    return esc(s).replace(/(https?:\/\/[^\s<]+)/g, function (u) {
      var corto = u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 38);
      return '<a href="' + u + '" target="_blank" rel="noopener">' + corto + (u.length > 45 ? '…' : '') + '</a>';
    }).replace(/\n/g, '<br>');
  }
  function fmtNum(v, d) {
    if (v == null || isNaN(v)) return '–';
    var t = Number(v).toFixed(d || 0);
    return /^-0(\.0+)?$/.test(t) ? t.slice(1) : t;
  }
  function tzNow(tz) {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
    var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
    return { date: o.year + '-' + o.month + '-' + o.day, time: (o.hour === '24' ? '00' : o.hour) + ':' + o.minute };
  }
  function haceTxt(ts) {
    if (!ts) return 'nunca';
    var m = Math.round((Date.now() - ts) / 60000);
    if (m < 1) return 'recién';
    if (m < 60) return 'hace ' + m + ' min';
    var h = Math.round(m / 60);
    return h < 24 ? 'hace ' + h + ' h' : 'hace ' + Math.round(h / 24) + ' d';
  }
  function windyUrl(c) {
    var lat = c.lat.toFixed(3), lon = c.lon.toFixed(3);
    return 'https://www.windy.com/' + lat + '/' + lon + '?' + lat + ',' + lon + ',9';
  }

  /* ---------------- ciudad de cada actividad ---------------- */
  function cityFor(day, idx) {
    var it = day.items[idx];
    if (/nikk[oō]|t[oō]sh[oō]g[uū]|rinnoji|taiyuinbyo|shinkyo/i.test(it.title + ' ' + it.place)) return 'Nikko';
    if (CITIES[it.city]) return it.city;
    for (var j = idx + 1; j < day.items.length; j++) if (CITIES[day.items[j].city]) return day.items[j].city;
    for (var k = idx - 1; k >= 0; k--) if (CITIES[day.items[k].city]) return day.items[k].city;
    return null;
  }
  function dayCities(day) {
    var out = [];
    day.items.forEach(function (it, i) {
      var c = cityFor(day, i);
      if (c && out.indexOf(c) < 0) out.push(c);
    });
    return out;
  }
  function sleepCity(day) {
    var cs = dayCities(day).filter(function (c) { return CITIES[c].jp; });
    return cs.length ? cs[cs.length - 1] : null;
  }

  /* ---------------- datos ---------------- */
  function fetchData(cfg) {
    var url = cfg.url + (cfg.url.indexOf('?') >= 0 ? '&' : '?') + 'k=' + encodeURIComponent(cfg.token);
    return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || 'respuesta inválida');
      var d = { ts: Date.now(), days: j.days };
      lsSet(LS.data, d);
      return d;
    });
  }

  function omUrl(cities, best) {
    var lat = cities.map(function (c) { return CITIES[c].lat; }).join(',');
    var lon = cities.map(function (c) { return CITIES[c].lon; }).join(',');
    var hourly = best ? 'temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m'
                      : 'temperature_2m,precipitation,weather_code,wind_speed_10m';
    var daily = best
      ? 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,snowfall_sum,wind_speed_10m_max,sunrise,sunset'
      : 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max';
    return 'https://api.open-meteo.com/v1/forecast?latitude=' + lat + '&longitude=' + lon +
      '&hourly=' + hourly + '&daily=' + daily + '&timezone=Asia%2FTokyo&forecast_days=16' +
      (best ? '' : '&models=jma_seamless');
  }

  function fetchWeather() {
    var cities = JP_CITIES;
    function get(u) {
      return fetch(u).then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.error) throw new Error(j.reason || 'Open-Meteo');
        return Array.isArray(j) ? j : [j];
      });
    }
    var pBest = get(omUrl(cities, true));
    var pJma = get(omUrl(cities, false)).catch(function () { return null; });
    return Promise.all([pBest, pJma]).then(function (res) {
      var best = res[0], jma = res[1];
      var out = { ts: Date.now(), cities: {} };
      cities.forEach(function (c, i) {
        out.cities[c] = merge(best[i], jma ? jma[i] : null);
      });
      lsSet(LS.wx, out);
      return out;
    });
  }

  // Combina: JMA cuando hay dato; best_match para el resto y para probabilidad de lluvia.
  function merge(b, j) {
    var o = { hourly: {}, daily: {} };
    ['hourly', 'daily'].forEach(function (sec) {
      var times = b[sec].time;
      var jIdx = {};
      if (j && j[sec]) j[sec].time.forEach(function (t, k) { jIdx[t] = k; });
      times.forEach(function (t, k) {
        var row = {};
        Object.keys(b[sec]).forEach(function (v) {
          if (v === 'time') return;
          var val = b[sec][v][k];
          var src = 'gm';
          if (j && j[sec] && j[sec][v] && jIdx[t] != null) {
            var jv = j[sec][v][jIdx[t]];
            if (jv != null) { val = jv; src = 'jma'; }
          }
          row[v] = val;
          if (v === 'temperature_2m' || v === 'temperature_2m_max') row._src = src;
        });
        o[sec][t] = row;
      });
    });
    return o;
  }

  /* ---------------- render ---------------- */
  function mountItinerario(root, opts) {
    opts = opts || {};
    var state = {
      cfg: lsGet(LS.cfg) || (opts.url && opts.token ? { url: opts.url, token: opts.token } : null),
      data: lsGet(LS.data),
      wx: lsGet(LS.wx),
      sel: null,
      open: {},
      busy: false,
      err: ''
    };
    if (opts.data) state.data = opts.data;     // modo prueba
    if (opts.weather) state.wx = opts.weather; // modo prueba

    root.classList.add('itn');

    function pickToday() {
      if (!state.data || !state.data.days.length) return 0;
      var hoy = tzNow('Asia/Tokyo').date, days = state.data.days;
      if (hoy < days[0].date) return 0;
      for (var i = 0; i < days.length; i++) if (days[i].date === hoy) return i;
      return days.length - 1;
    }

    function refresh(force) {
      if (!state.cfg || state.busy || opts.data) { draw(); return; }
      var jobs = [];
      if (force || !state.data || Date.now() - state.data.ts > DATA_TTL) {
        jobs.push(fetchData(state.cfg).then(function (d) { state.data = d; }));
      }
      if (force || !state.wx || Date.now() - state.wx.ts > WX_TTL) {
        jobs.push(fetchWeather().then(function (w) { state.wx = w; }));
      }
      if (!jobs.length) { draw(); return; }
      state.busy = true; state.err = ''; draw();
      Promise.all(jobs.map(function (p) {
        return p.catch(function (e) { state.err = navigator.onLine === false ? 'Sin conexión: mostrando lo guardado.' : 'No se pudo actualizar (' + e.message + ').'; });
      })).then(function () {
        state.busy = false;
        if (state.sel == null) state.sel = pickToday();
        draw();
      });
    }

    function drawSetup() {
      state.setup = true;
      root.innerHTML =
        '<div class="itn-setup">' +
        '<h2>Itinerario</h2>' +
        '<p>Pega la URL de la aplicación web de Apps Script y el token. Se hace una sola vez: queda guardado para los dos teléfonos.</p>' +
        '<label>URL /exec<input id="itn-url" type="url" placeholder="https://script.google.com/macros/s/…/exec" value="' + esc(state.cfg ? state.cfg.url : '') + '"></label>' +
        '<label>Token<input id="itn-tok" type="text" autocapitalize="off" autocomplete="off" value="' + esc(state.cfg ? state.cfg.token : '') + '"></label>' +
        '<button class="itn-btn" id="itn-save">Guardar</button>' +
        (state.cfg ? ' <button class="itn-btn ghost" id="itn-cancel">Cancelar</button>' : '') +
        (state.err ? '<p class="itn-err">' + esc(state.err) + '</p>' : '') +
        '</div>';
      var cancel = root.querySelector('#itn-cancel');
      if (cancel) cancel.onclick = function () { state.setup = false; draw(); };
      root.querySelector('#itn-save').onclick = function () {
        var url = root.querySelector('#itn-url').value.trim(), tok = root.querySelector('#itn-tok').value.trim();
        if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url) || !tok) { state.err = 'Revisa la URL y el token.'; drawSetup(); return; }
        state.cfg = { url: url, token: tok }; lsSet(LS.cfg, state.cfg); state.err = ''; state.setup = false;
        if (opts.saveConfig) { try { opts.saveConfig(state.cfg); } catch (e) { /* queda guardado en este teléfono */ } }
        refresh(true);
      };
    }

    function wxCity(c) { return state.wx && state.wx.cities ? state.wx.cities[c] : null; }

    function hourWx(city, date, start) {
      var w = wxCity(city); if (!w || !start) return null;
      return w.hourly[date + 'T' + start.slice(0, 2) + ':00'] || null;
    }

    function dayWxHtml(day) {
      var main = sleepCity(day);
      if (!main) return '';
      var cities = dayCities(day).filter(function (c) { return CITIES[c].jp; });
      var w = wxCity(main), d = w ? w.daily[day.date] : null;
      var hasVal = d && d.temperature_2m_max != null;
      var sun = day.sun || (d && d.sunrise ? { rise: d.sunrise.slice(11), set: d.sunset.slice(11) } : null);
      var html = '<div class="itn-wx">';
      if (hasVal) {
        var ic = WMO[d.weather_code] || ['🌡️', ''];
        html += '<div class="itn-wx-main"><span class="itn-wx-ic">' + ic[0] + '</span>' +
          '<div><div class="itn-wx-t">' + fmtNum(d.temperature_2m_max) + '° <span>/ ' + fmtNum(d.temperature_2m_min) + '°</span></div>' +
          '<div class="itn-wx-d">' + esc(ic[1]) + ' · ' + esc(main) + '</div></div></div>' +
          '<div class="itn-wx-grid">' +
          '<div><b>' + fmtNum(d.precipitation_probability_max) + '%</b><small>prob. lluvia</small></div>' +
          '<div><b>' + fmtNum(d.precipitation_sum, 1) + ' mm</b><small>precipitación</small></div>' +
          (d.snowfall_sum ? '<div><b>' + fmtNum(d.snowfall_sum, 1) + ' cm</b><small>nieve</small></div>' : '') +
          '<div><b>' + fmtNum(d.wind_speed_10m_max) + ' km/h</b><small>viento máx.</small></div>' +
          '</div>';
      } else {
        html += '<div class="itn-wx-none">🌡️ Pronóstico para ' + esc(main) + ' disponible ~16 días antes.</div>';
      }
      var extra = cities.filter(function (c) { return c !== main; }).map(function (c) {
        var dd = wxCity(c) && wxCity(c).daily[day.date];
        if (!dd || dd.temperature_2m_max == null) return '';
        var ic2 = WMO[dd.weather_code] || ['🌡️'];
        return '<span class="itn-chip">' + ic2[0] + ' ' + esc(c) + ' ' + fmtNum(dd.temperature_2m_max) + '°/' + fmtNum(dd.temperature_2m_min) + '°</span>';
      }).join('');
      html += '<div class="itn-wx-foot">' +
        (sun ? '<span>🌅 ' + esc(sun.rise) + '</span><span>🌇 ' + esc(sun.set) + '</span>' : '') +
        extra +
        '<a class="itn-windy" href="' + windyUrl(CITIES[main]) + '" target="_blank" rel="noopener">Ver en Windy ↗</a>' +
        '</div>';
      if (hasVal) html += '<div class="itn-src">' + (d._src === 'jma' ? 'Modelo JMA (Agencia Meteorológica de Japón)' : 'Modelo global (Open-Meteo)') + '</div>';
      return html + '</div>';
    }

    function statusCls(s) {
      var u = (s || '').toUpperCase();
      if (u === 'RESERVADO') return 'res';
      if (u === 'CONFIRMADO') return 'ok';
      if (u === 'IDEA' || u === 'IDEAL') return 'idea';
      return 'other';
    }

    function itemHtml(day, it, i, nowT) {
      var key = day.date + '#' + i;
      var hasMore = it.notes || it.luggage || it.cost;
      var c = cityFor(day, i);
      var hw = c && CITIES[c].jp ? hourWx(c, day.date, it.start) : null;
      var wx = '';
      if (hw && hw.temperature_2m != null) {
        var ic = (WMO[hw.weather_code] || ['🌡️'])[0];
        wx = '<span class="itn-hwx">' + ic + ' ' + fmtNum(hw.temperature_2m) + '°' +
          (hw.precipitation_probability != null && hw.precipitation_probability >= 20 ? ' · 💧' + fmtNum(hw.precipitation_probability) + '%' : '') +
          '</span>';
      }
      var now = nowT && it.start && it.start <= nowT ? ' itn-past' : '';
      var hora = it.hora && it.hora !== '-' ? it.hora : '';
      return '<li class="itn-item' + now + (state.open[key] ? ' open' : '') + '" data-k="' + esc(key) + '">' +
        '<div class="itn-time">' + esc(hora) + '</div>' +
        '<div class="itn-body">' +
          '<div class="itn-row1"><div class="itn-title">' + esc(it.title) + '</div>' + wx + '</div>' +
          '<div class="itn-meta">' +
            (it.status ? '<span class="itn-st ' + statusCls(it.status) + '">' + esc(it.status) + '</span>' : '') +
            (it.place ? '<span class="itn-place">📍 ' + esc(it.place) + '</span>' : '') +
            (it.cost ? '<span class="itn-cost">' + esc(it.cost) + '</span>' : '') +
          '</div>' +
          (hasMore ? '<div class="itn-more">' +
            (it.notes ? '<div class="itn-notes">' + linkify(it.notes) + '</div>' : '') +
            (it.luggage ? '<div class="itn-lug">🧳 ' + linkify(it.luggage) + '</div>' : '') +
          '</div>' : '') +
          '<div class="itn-actions">' +
            (it.maps ? '<a class="itn-btn sm" href="' + esc(it.maps) + '" target="_blank" rel="noopener">Mapa</a>' : '') +
            (hasMore ? '<button class="itn-btn sm ghost itn-tg">' + (state.open[key] ? 'Ocultar' : 'Detalles') + '</button>' : '') +
          '</div>' +
        '</div></li>';
    }

    function draw() {
      if (state.setup) return;
      if (!state.cfg && !opts.data) { drawSetup(); return; }
      var days = state.data ? state.data.days : [];
      if (!days.length) {
        root.innerHTML = '<div class="itn-empty">' + (state.busy ? 'Cargando itinerario…' : esc(state.err || 'Sin datos todavía.')) +
          '<br><button class="itn-btn" id="itn-cfg2">Configurar</button></div>';
        var b = root.querySelector('#itn-cfg2'); if (b) b.onclick = function () { drawSetup(); };
        return;
      }
      if (state.sel == null || state.sel >= days.length) state.sel = pickToday();
      var day = days[state.sel];
      var jp = tzNow('Asia/Tokyo'), cl = tzNow('America/Santiago');
      var nowT = jp.date === day.date ? jp.time : (jp.date > day.date ? '99:99' : null);
      var hoyIdx = pickToday();

      var chips = days.map(function (d, i) {
        var c = sleepCity(d) || (d.items[0] && d.items[0].city) || '';
        return '<button class="itn-day' + (i === state.sel ? ' sel' : '') + (i === hoyIdx && jp.date === d.date ? ' hoy' : '') + '" data-i="' + i + '">' +
          '<small>' + esc(d.weekday) + '</small><b>' + esc(d.day) + '</b><small>' + esc(c) + '</small></button>';
      }).join('');

      var ruta = dayCities(day).join(' → ');

      root.innerHTML =
        '<div class="itn-top">' +
          '<div class="itn-clock">🇯🇵 ' + jp.time + ' · 🇨🇱 ' + cl.time + '</div>' +
          '<div class="itn-tools">' +
            (opts.sheetUrl ? '<a class="itn-sheet" href="' + esc(opts.sheetUrl) + '">📄 Planilla</a>' : '') +
            '<button class="itn-ref" title="Actualizar">' + (state.busy ? '⏳' : '↻') + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="itn-days">' + chips + '</div>' +
        '<div class="itn-head"><h2>' + esc(day.weekday) + ' ' + esc(day.day) + ' de diciembre' + (day.train ? ' 🚄' : '') + '</h2>' +
          (ruta ? '<div class="itn-route">' + esc(ruta) + '</div>' : '') + '</div>' +
        dayWxHtml(day) +
        '<ul class="itn-list">' + day.items.map(function (it, i) { return itemHtml(day, it, i, nowT); }).join('') + '</ul>' +
        '<div class="itn-foot">Planilla: ' + haceTxt(state.data && state.data.ts) + ' · Clima: ' + haceTxt(state.wx && state.wx.ts) +
          (state.err ? '<br><span class="itn-err">' + esc(state.err) + '</span>' : '') +
          (opts.data ? '' : ' · <a href="#" class="itn-cfg">Configurar</a>') + '</div>';

      var bar = root.querySelector('.itn-days'), sc = root.querySelector('.itn-day.sel');
      if (bar && sc) bar.scrollLeft = sc.offsetLeft - bar.clientWidth / 2 + sc.offsetWidth / 2;
    }

    root.addEventListener('click', function (ev) {
      var t = ev.target;
      var dayBtn = t.closest('.itn-day');
      if (dayBtn) { state.sel = +dayBtn.getAttribute('data-i'); draw(); root.scrollTop = 0; return; }
      if (t.closest('.itn-ref')) { refresh(true); return; }
      if (t.closest('.itn-sheet')) {
        // Abre la planilla en la app Google Drive; si no está instalada, en el navegador.
        ev.preventDefault();
        var url = opts.sheetUrl, salio = false;
        var oculto = function () { if (document.visibilityState === 'hidden') salio = true; };
        document.addEventListener('visibilitychange', oculto);
        location.href = 'googledrive://' + url;
        setTimeout(function () {
          document.removeEventListener('visibilitychange', oculto);
          if (!salio) global.open(url, '_blank');
        }, 1500);
        return;
      }
      if (t.closest('.itn-cfg')) { ev.preventDefault(); drawSetup(); return; }
      var tg = t.closest('.itn-tg') || (t.closest('.itn-title') && t.closest('.itn-item'));
      if (tg) {
        var li = t.closest('.itn-item'); var k = li.getAttribute('data-k');
        if (!li.querySelector('.itn-more')) return;
        state.open[k] = !state.open[k]; li.classList.toggle('open', state.open[k]);
        var b = li.querySelector('.itn-tg'); if (b) b.textContent = state.open[k] ? 'Ocultar' : 'Detalles';
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refresh(false);
    });
    setInterval(function () { if (document.visibilityState === 'visible') draw(); }, 60000);

    state.sel = pickToday();
    draw();
    refresh(false);
    function setConfig(cfg) {
      if (!cfg || !cfg.url || !cfg.token) return;
      if (state.cfg && state.cfg.url === cfg.url && state.cfg.token === cfg.token) return;
      state.cfg = { url: cfg.url, token: cfg.token }; lsSet(LS.cfg, state.cfg);
      state.setup = false; state.err = '';
      refresh(true);
    }

    return { refresh: refresh, setConfig: setConfig };
  }

  global.mountItinerario = mountItinerario;
  global.__itn = { merge: merge, cityFor: cityFor, CITIES: CITIES };
})(typeof window !== 'undefined' ? window : this);
