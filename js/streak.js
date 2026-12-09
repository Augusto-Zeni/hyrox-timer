/*
 * streak.js
 * Registro de atividades, datas locais e cálculo de sequências.
 * Funções puras: nada aqui acessa o DOM ou o localStorage.
 *
 * Todas as datas são "chaves" no formato AAAA-MM-DD montadas a partir da
 * data LOCAL do dispositivo (getFullYear/getMonth/getDate). Nunca usamos
 * toISOString(), que trabalha em UTC.
 */
(function (global) {
  'use strict';

  var ACTIVITY_TYPES = {
    timer: 'Treino no cronômetro',
    futebol: 'Futebol',
    academia: 'Academia',
    hyrox: 'HYROX',
    corrida: 'Corrida',
    caminhada: 'Caminhada',
    bicicleta: 'Bicicleta',
    natacao: 'Natação',
    outro: 'Outro'
  };

  var ACTIVITY_ICONS = {
    timer: '⏱️',
    futebol: '⚽',
    academia: '🏋️',
    hyrox: '🏁',
    corrida: '🏃',
    caminhada: '🚶',
    bicicleta: '🚴',
    natacao: '🏊',
    outro: '✨'
  };

  // Tipos que o usuário pode escolher no formulário "Adicionar atividade".
  var FORM_TYPES = ['futebol', 'academia', 'hyrox', 'corrida', 'caminhada', 'bicicleta', 'natacao', 'outro'];

  var NOTE_MAX = 60;
  var WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  /* ---------------------------------------------------------------- datas */

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** Date -> 'AAAA-MM-DD' usando o fuso LOCAL. */
  function toDateKey(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  /** Data local de hoje. `now` é opcional (útil para testes). */
  function todayKey(now) {
    return toDateKey(now instanceof Date ? now : new Date());
  }

  /**
   * 'AAAA-MM-DD' -> Date local ao meio-dia (ou null se inválida).
   * Usar o meio-dia evita qualquer efeito de horário de verão.
   */
  function parseDateKey(key) {
    if (typeof key !== 'string') return null;
    var m = DATE_RE.exec(key);
    if (!m) return null;
    var y = Number(m[1]);
    var mo = Number(m[2]);
    var d = Number(m[3]);
    if (y < 1970 || y > 9999) return null;
    var date = new Date(y, mo - 1, d, 12, 0, 0, 0);
    if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) {
      return null; // ex.: 2026-02-30
    }
    return date;
  }

  function isValidDateKey(key) {
    return parseDateKey(key) !== null;
  }

  /**
   * Soma (ou subtrai) dias de calendário. Não usa milissegundos de 24h,
   * então funciona em viradas de mês/ano e em mudanças de horário de verão.
   */
  function addDays(key, n) {
    var date = parseDateKey(key);
    if (!date) return null;
    date.setDate(date.getDate() + n);
    return toDateKey(date);
  }

  function isFuture(key, today) {
    return key > today; // comparação lexicográfica funciona com AAAA-MM-DD
  }

  /** 'Hoje', 'Ontem' ou 'seg, 07/12/2026'. */
  function formatDateLabel(key, today) {
    if (key === today) return 'Hoje';
    if (key === addDays(today, -1)) return 'Ontem';
    var d = parseDateKey(key);
    if (!d) return key;
    return WEEKDAYS[d.getDay()] + ', ' + pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  function formatShortDate(key) {
    var d = parseDateKey(key);
    if (!d) return key;
    return WEEKDAYS[d.getDay()] + ', ' + pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1);
  }

  /* ----------------------------------------------------------- atividades */

  function isKnownType(type) {
    return typeof type === 'string' && Object.prototype.hasOwnProperty.call(ACTIVITY_TYPES, type);
  }

  function normalizeNote(note) {
    if (typeof note !== 'string') return '';
    return note.replace(/\s+/g, ' ').trim();
  }

  function generateId(existing) {
    var used = {};
    (existing || []).forEach(function (a) { used[a.id] = true; });
    var id;
    do {
      id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    } while (used[id]);
    return id;
  }

  /**
   * Valida um registro carregado do armazenamento.
   * Retorna a atividade normalizada ou null se ela deve ser descartada.
   */
  function sanitizeActivity(raw, today) {
    if (!raw || typeof raw !== 'object') return null;
    if (!isValidDateKey(raw.date)) return null;
    if (isFuture(raw.date, today)) return null;
    if (!isKnownType(raw.type)) return null;
    var id = typeof raw.id === 'string' && raw.id.length > 0 && raw.id.length <= 40 ? raw.id : null;
    return {
      id: id,
      date: raw.date,
      type: raw.type,
      note: normalizeNote(raw.note).slice(0, NOTE_MAX)
    };
  }

  /** Valida uma lista inteira; corrige ids ausentes/duplicados. */
  function sanitizeActivities(list, today) {
    var result = { activities: [], discarded: 0 };
    if (!Array.isArray(list)) return result;
    var seen = {};
    list.forEach(function (raw) {
      var a = sanitizeActivity(raw, today);
      if (!a) {
        result.discarded++;
        return;
      }
      if (!a.id || seen[a.id]) a.id = generateId(result.activities.concat(list.filter(Boolean)));
      seen[a.id] = true;
      result.activities.push(a);
    });
    return result;
  }

  /**
   * Cria uma nova atividade a partir dos dados do formulário.
   * Retorna { ok: true, activity } ou { ok: false, error, field }.
   */
  function createActivity(input, existing, today) {
    input = input || {};
    var type = input.type;
    if (!isKnownType(type)) {
      return { ok: false, field: 'type', error: 'Escolha o tipo de atividade.' };
    }
    var note = normalizeNote(input.note);
    if (note.length > NOTE_MAX) {
      return { ok: false, field: 'note', error: 'A descrição pode ter no máximo ' + NOTE_MAX + ' caracteres.' };
    }
    if (type === 'outro' && note.length === 0) {
      return { ok: false, field: 'note', error: 'Descreva a atividade quando o tipo for "Outro".' };
    }
    var date = input.date === undefined || input.date === '' ? today : input.date;
    if (!isValidDateKey(date)) {
      return { ok: false, field: 'date', error: 'Informe uma data válida.' };
    }
    if (isFuture(date, today)) {
      return { ok: false, field: 'date', error: 'Não é possível registrar uma data futura.' };
    }
    return {
      ok: true,
      activity: { id: generateId(existing), date: date, type: type, note: note }
    };
  }

  function addActivity(activities, activity) {
    return activities.concat([activity]);
  }

  function removeActivity(activities, id) {
    return activities.filter(function (a) { return a.id !== id; });
  }

  function hasTimerActivity(activities, day) {
    return activities.some(function (a) { return a.type === 'timer' && a.date === day; });
  }

  /** Marca o treino do cronômetro no dia. Nunca duplica. */
  function markTimerDay(activities, day) {
    if (hasTimerActivity(activities, day)) return { activities: activities, added: false };
    var activity = { id: generateId(activities), date: day, type: 'timer', note: '' };
    return { activities: addActivity(activities, activity), added: true, activity: activity };
  }

  function unmarkTimerDay(activities, day) {
    return activities.filter(function (a) { return !(a.type === 'timer' && a.date === day); });
  }

  /** Mais recentes primeiro (data desc; no mesmo dia, a última adicionada primeiro). */
  function sortActivities(activities) {
    return activities
      .map(function (a, i) { return { a: a, i: i }; })
      .sort(function (x, y) {
        if (x.a.date !== y.a.date) return x.a.date < y.a.date ? 1 : -1;
        return y.i - x.i;
      })
      .map(function (x) { return x.a; });
  }

  /* ------------------------------------------------------------ sequências */

  /** Conjunto (objeto) de dias com pelo menos uma atividade. */
  function activeDaySet(activities) {
    var set = {};
    activities.forEach(function (a) {
      if (isValidDateKey(a.date)) set[a.date] = (set[a.date] || 0) + 1;
    });
    return set;
  }

  function activeDays(activities) {
    return Object.keys(activeDaySet(activities)).sort();
  }

  /**
   * Sequência atual, contando para trás a partir de hoje.
   * - Hoje ativo: conta a partir de hoje.
   * - Hoje sem registro mas ontem ativo: conta até ontem e sinaliza `pending`
   *   (o dia de hoje ainda está em andamento).
   * - Nem hoje nem ontem: 0.
   */
  function currentStreak(activities, today) {
    var set = activeDaySet(activities);
    var todayActive = !!set[today];
    var day = todayActive ? today : addDays(today, -1);
    var count = 0;
    while (set[day]) {
      count++;
      day = addDays(day, -1);
    }
    return {
      count: count,
      todayActive: todayActive,
      pending: !todayActive && count > 0
    };
  }

  function longestStreak(activities) {
    var days = activeDays(activities);
    var best = 0;
    var run = 0;
    var prev = null;
    days.forEach(function (day) {
      run = prev !== null && addDays(prev, 1) === day ? run + 1 : 1;
      if (run > best) best = run;
      prev = day;
    });
    return best;
  }

  function totalActiveDays(activities) {
    return activeDays(activities).length;
  }

  /** Últimos `n` dias terminando em hoje, do mais antigo para o mais novo. */
  function lastNDays(activities, today, n) {
    var set = activeDaySet(activities);
    var out = [];
    for (var i = n - 1; i >= 0; i--) {
      var key = addDays(today, -i);
      out.push({
        date: key,
        day: parseDateKey(key).getDate(),
        weekday: parseDateKey(key).getDay(),
        count: set[key] || 0,
        active: !!set[key],
        isToday: key === today
      });
    }
    return out;
  }

  /** Resumo usado pela interface. */
  function summary(activities, today) {
    var current = currentStreak(activities, today);
    return {
      current: current.count,
      todayActive: current.todayActive,
      pending: current.pending,
      longest: longestStreak(activities),
      totalDays: totalActiveDays(activities),
      timerToday: hasTimerActivity(activities, today)
    };
  }

  var Streak = {
    ACTIVITY_TYPES: ACTIVITY_TYPES,
    ACTIVITY_ICONS: ACTIVITY_ICONS,
    FORM_TYPES: FORM_TYPES,
    NOTE_MAX: NOTE_MAX,
    toDateKey: toDateKey,
    todayKey: todayKey,
    parseDateKey: parseDateKey,
    isValidDateKey: isValidDateKey,
    addDays: addDays,
    isFuture: isFuture,
    formatDateLabel: formatDateLabel,
    formatShortDate: formatShortDate,
    isKnownType: isKnownType,
    generateId: generateId,
    sanitizeActivity: sanitizeActivity,
    sanitizeActivities: sanitizeActivities,
    createActivity: createActivity,
    addActivity: addActivity,
    removeActivity: removeActivity,
    hasTimerActivity: hasTimerActivity,
    markTimerDay: markTimerDay,
    unmarkTimerDay: unmarkTimerDay,
    sortActivities: sortActivities,
    activeDaySet: activeDaySet,
    currentStreak: currentStreak,
    longestStreak: longestStreak,
    totalActiveDays: totalActiveDays,
    lastNDays: lastNDays,
    summary: summary
  };

  global.Streak = Streak;
  if (typeof module !== 'undefined' && module.exports) module.exports = Streak;
})(typeof window !== 'undefined' ? window : globalThis);
