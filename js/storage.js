/*
 * storage.js
 * Único módulo que lê e escreve no localStorage.
 * Valida tudo o que é carregado e nunca deixa uma falha de armazenamento
 * (dados corrompidos, navegação privada, cota cheia) derrubar a aplicação.
 *
 * Salva somente: configurações, preferência de som e histórico de atividades.
 * Sequências e estado do cronômetro NÃO são salvos (são derivados/temporários).
 */
(function (global) {
  'use strict';

  var Streak = global.Streak || (typeof require === 'function' ? require('./streak.js') : null);

  var KEY = 'hyroxTimer.v1';
  var BACKUP_KEY = KEY + '.corrompido';
  var VERSION = 1;

  // Regras de cada configuração: padrão, mínimo e máximo (em segundos ou unidades).
  var SETTING_RULES = {
    work: { def: 20, min: 1, max: 3600 },
    rest: { def: 10, min: 0, max: 3600 },
    rounds: { def: 4, min: 1, max: 99 },
    prepare: { def: 10, min: 0, max: 600 },
    sets: { def: 1, min: 1, max: 20 },
    restBetweenSets: { def: 60, min: 0, max: 3600 }
  };

  var SETTING_NAMES = Object.keys(SETTING_RULES);

  // `available` fica false se o armazenamento falhar em algum momento.
  var available = null;

  function defaultSettings() {
    var s = {};
    SETTING_NAMES.forEach(function (name) { s[name] = SETTING_RULES[name].def; });
    return s;
  }

  /**
   * Corrige um valor de configuração.
   * Vazio, não numérico, negativo ou abaixo do mínimo -> padrão.
   * Acima do máximo -> máximo. Decimais são arredondados.
   */
  function sanitizeSetting(name, value) {
    var rule = SETTING_RULES[name];
    if (!rule) return undefined;
    if (typeof value === 'string') {
      value = value.trim().replace(',', '.');
      if (value === '') return rule.def;
    } else if (typeof value !== 'number') {
      return rule.def;
    }
    var n = Number(value);
    if (!isFinite(n)) return rule.def;
    n = Math.round(n);
    if (n < rule.min) return rule.def;
    if (n > rule.max) return rule.max;
    return n;
  }

  function sanitizeSettings(raw) {
    var src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var s = {};
    SETTING_NAMES.forEach(function (name) { s[name] = sanitizeSetting(name, src[name]); });
    return s;
  }

  /** Retorna o localStorage se ele realmente funciona; senão null. */
  function getStore() {
    try {
      var ls = global.localStorage;
      if (!ls) return null;
      var probe = '__hyroxTimer_probe__';
      ls.setItem(probe, probe);
      ls.removeItem(probe);
      return ls;
    } catch (e) {
      return null;
    }
  }

  /**
   * Carrega os dados.
   * status: 'ok' | 'empty' | 'corrupted' | 'unavailable'
   */
  function load(now) {
    var today = Streak.todayKey(now);
    var result = {
      settings: defaultSettings(),
      soundEnabled: true,
      activities: [],
      status: 'ok',
      discarded: 0
    };

    var ls = getStore();
    if (!ls) {
      available = false;
      result.status = 'unavailable';
      return result;
    }
    available = true;

    var raw;
    try {
      raw = ls.getItem(KEY);
    } catch (e) {
      available = false;
      result.status = 'unavailable';
      return result;
    }
    if (raw === null) {
      result.status = 'empty';
      return result;
    }

    var data;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      data = null;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      // Guarda uma cópia do conteúdo estragado antes que seja sobrescrito.
      try { ls.setItem(BACKUP_KEY, raw); } catch (e) { /* sem espaço: ignora */ }
      result.status = 'corrupted';
      return result;
    }

    result.settings = sanitizeSettings(data.settings);
    result.soundEnabled = typeof data.soundEnabled === 'boolean' ? data.soundEnabled : true;
    var acts = Streak.sanitizeActivities(data.activities, today);
    result.activities = acts.activities;
    result.discarded = acts.discarded;
    return result;
  }

  /** Salva tudo de uma vez. Retorna true se conseguiu. */
  function save(state) {
    if (available === false) return false;
    var ls = getStore();
    if (!ls) {
      available = false;
      return false;
    }
    var data = {
      version: VERSION,
      settings: sanitizeSettings(state.settings),
      soundEnabled: state.soundEnabled !== false,
      activities: (state.activities || []).map(function (a) {
        return { id: a.id, date: a.date, type: a.type, note: a.note || '' };
      })
    };
    try {
      ls.setItem(KEY, JSON.stringify(data));
      return true;
    } catch (e) {
      // Cota excedida ou armazenamento bloqueado.
      return false;
    }
  }

  function isAvailable() {
    return available !== false;
  }

  var AppStorage = {
    KEY: KEY,
    VERSION: VERSION,
    SETTING_RULES: SETTING_RULES,
    SETTING_NAMES: SETTING_NAMES,
    defaultSettings: defaultSettings,
    sanitizeSetting: sanitizeSetting,
    sanitizeSettings: sanitizeSettings,
    load: load,
    save: save,
    isAvailable: isAvailable,
    _reset: function () { available = null; } // usado nos testes
  };

  global.AppStorage = AppStorage;
  if (typeof module !== 'undefined' && module.exports) module.exports = AppStorage;
})(typeof window !== 'undefined' ? window : globalThis);
