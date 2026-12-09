/*
 * timer.js
 * Lógica do cronômetro intervalado e máquina de estados.
 *
 * Estados:  idle -> running <-> paused -> finished
 *           (restart/stop podem ser chamados de running ou paused)
 *
 * O treino é transformado em um "plano": uma lista de segmentos
 * (preparação, exercício, descanso, descanso entre séries). O tempo restante
 * é sempre CALCULADO a partir de um timestamp de referência (performance.now),
 * nunca decrementando um contador. As transições de fase e os sons são
 * agendados com setTimeout exatamente para o próximo evento, de forma
 * independente da frequência de atualização da tela.
 */
(function (global) {
  'use strict';

  var COUNTDOWN_PHASES = { prepare: true, rest: true, setRest: true };
  var COUNTDOWN_SECONDS = [3, 2, 1];

  function noop() {}

  /** Monta a sequência de segmentos do treino a partir das configurações. */
  function buildPlan(s) {
    var plan = [];
    if (s.prepare > 0) plan.push({ phase: 'prepare', duration: s.prepare, round: 1, set: 1 });
    for (var set = 1; set <= s.sets; set++) {
      for (var r = 1; r <= s.rounds; r++) {
        plan.push({ phase: 'work', duration: s.work, round: r, set: set });
        // Sem descanso depois da última rodada da série.
        if (r < s.rounds && s.rest > 0) {
          plan.push({ phase: 'rest', duration: s.rest, round: r, set: set });
        }
      }
      // Descanso entre séries apenas se houver outra série.
      if (set < s.sets && s.restBetweenSets > 0) {
        plan.push({ phase: 'setRest', duration: s.restBetweenSets, round: s.rounds, set: set });
      }
    }
    return plan;
  }

  function planTotalSeconds(plan) {
    return plan.reduce(function (sum, seg) { return sum + seg.duration; }, 0);
  }

  /** Sons tocados na passagem de um segmento para o próximo (null = fim). */
  function transitionSounds(from, to) {
    var names = [];
    if (from && from.phase === 'work') names.push('workEnd');
    if (!to) {
      names.push('finish');
    } else if (to.phase === 'work') {
      names.push('start');
    } else if (to.phase === 'rest' || to.phase === 'setRest') {
      names.push('rest');
    }
    return names;
  }

  /** Bipes de contagem que não cabem no segmento já nascem "disparados". */
  function initialTicks(seg) {
    var fired = {};
    COUNTDOWN_SECONDS.forEach(function (s) {
      if (!COUNTDOWN_PHASES[seg.phase] || s >= seg.duration) fired[s] = true;
    });
    return fired;
  }

  function IntervalTimer(opts) {
    opts = opts || {};
    this._now = opts.now || function () {
      return global.performance && global.performance.now ? global.performance.now() : Date.now();
    };
    this._setTimeout = opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); };
    this._clearTimeout = opts.clearTimeout || function (id) { clearTimeout(id); };
    this.onSound = opts.onSound || noop; // (names: string[])
    this.onChange = opts.onChange || noop; // (snapshot)
    // Sons de eventos que ficaram para trás por mais que isso não são tocados
    // (ex.: aba em segundo plano). Evita rajadas de bipes atrasados.
    this.staleSoundMs = opts.staleSoundMs || 1000;
    this._timeoutId = null;
    this._clear();
  }

  IntervalTimer.prototype._clear = function () {
    this._cancel();
    this.state = 'idle';
    this.plan = [];
    this.offsets = [];
    this.totalMs = 0;
    this.index = 0;
    this.segStart = 0;
    this.pausedElapsed = 0;
    this.ticksFired = {};
  };

  IntervalTimer.prototype._cancel = function () {
    if (this._timeoutId !== null) {
      this._clearTimeout(this._timeoutId);
      this._timeoutId = null;
    }
  };

  IntervalTimer.prototype._emitChange = function () {
    this.onChange(this.snapshot());
  };

  /** INICIAR: só a partir de idle ou finished. */
  IntervalTimer.prototype.start = function (settings) {
    if (this.state === 'running' || this.state === 'paused') return false;
    this._clear();
    this.plan = buildPlan(settings);
    if (this.plan.length === 0) return false;
    var acc = 0;
    this.offsets = this.plan.map(function (seg) {
      var o = acc;
      acc += seg.duration * 1000;
      return o;
    });
    this.totalMs = acc;
    this.state = 'running';
    this.index = 0;
    this.segStart = this._now();
    this.ticksFired = initialTicks(this.plan[0]);
    // Sem preparação: o exercício começa imediatamente.
    if (this.plan[0].phase === 'work') this.onSound(['start']);
    this._emitChange();
    this._process();
    return true;
  };

  IntervalTimer.prototype.pause = function () {
    if (this.state !== 'running') return false;
    this._process(); // aplica qualquer transição que já venceu
    if (this.state !== 'running') return false;
    this._cancel();
    this.pausedElapsed = this._now() - this.segStart;
    this.state = 'paused';
    this._emitChange();
    return true;
  };

  IntervalTimer.prototype.resume = function () {
    if (this.state !== 'paused') return false;
    this.segStart = this._now() - this.pausedElapsed;
    this.state = 'running';
    this._emitChange();
    this._process();
    return true;
  };

  IntervalTimer.prototype.togglePause = function () {
    if (this.state === 'running') return this.pause();
    if (this.state === 'paused') return this.resume();
    return false;
  };

  /** REINICIAR: volta ao início e começa de novo. */
  IntervalTimer.prototype.restart = function (settings) {
    if (this.state === 'idle') return false;
    this._clear();
    return this.start(settings);
  };

  /** ENCERRAR: interrompe e volta ao estado inicial. */
  IntervalTimer.prototype.stop = function () {
    if (this.state === 'idle') return false;
    this._clear();
    this._emitChange();
    return true;
  };

  /** Força uma verificação imediata (ex.: quando a aba volta a ficar visível). */
  IntervalTimer.prototype.sync = function () {
    this._process();
  };

  /**
   * Coração do cronômetro: compara o relógio com os timestamps de referência,
   * aplica todas as transições vencidas, dispara os sons devidos e agenda a
   * próxima verificação para o instante exato do próximo evento.
   */
  IntervalTimer.prototype._process = function () {
    if (this.state !== 'running') return;
    this._cancel();
    var now = this._now();
    var events = [];
    var changed = false;

    for (;;) {
      var seg = this.plan[this.index];
      var durMs = seg.duration * 1000;
      var elapsed = now - this.segStart;

      if (elapsed >= durMs) {
        var endAt = this.segStart + durMs;
        var next = this.plan[this.index + 1] || null;
        // Bipes de contagem ainda não tocados deste segmento ficam para trás.
        this._collectTicks(seg, 0, events);
        events.push({ names: transitionSounds(seg, next), at: endAt });
        changed = true;
        if (!next) {
          this.state = 'finished';
          this.index = this.plan.length - 1;
          this.pausedElapsed = durMs;
          break;
        }
        this.index++;
        this.segStart = endAt;
        this.ticksFired = initialTicks(next);
        continue;
      }

      this._collectTicks(seg, durMs - elapsed, events);
      break;
    }

    // Toca apenas o evento mais recente, e só se ele não estiver atrasado.
    if (events.length) {
      var last = events[events.length - 1];
      if (now - last.at <= this.staleSoundMs && last.names.length) this.onSound(last.names);
    }

    if (changed) this._emitChange();
    if (this.state === 'running') this._scheduleNext(now);
  };

  /** Marca (e enfileira) bipes de contagem cujo instante já chegou. */
  IntervalTimer.prototype._collectTicks = function (seg, remainingMs, events) {
    var segEnd = this.segStart + seg.duration * 1000;
    for (var i = 0; i < COUNTDOWN_SECONDS.length; i++) {
      var s = COUNTDOWN_SECONDS[i];
      if (!this.ticksFired[s] && remainingMs <= s * 1000) {
        this.ticksFired[s] = true;
        events.push({ names: ['tick'], at: segEnd - s * 1000 });
      }
    }
  };

  IntervalTimer.prototype._scheduleNext = function (now) {
    var seg = this.plan[this.index];
    var segEnd = this.segStart + seg.duration * 1000;
    var due = segEnd;
    for (var i = 0; i < COUNTDOWN_SECONDS.length; i++) {
      var s = COUNTDOWN_SECONDS[i];
      if (!this.ticksFired[s]) {
        due = Math.min(due, segEnd - s * 1000);
        break; // os segundos estão em ordem decrescente: o primeiro não disparado é o próximo
      }
    }
    var self = this;
    var delay = Math.max(0, due - now) + 2;
    this._timeoutId = this._setTimeout(function () {
      self._timeoutId = null;
      self._process();
    }, delay);
  };

  /** Fotografia do estado atual, calculada a partir dos timestamps. */
  IntervalTimer.prototype.snapshot = function () {
    var snap = {
      state: this.state,
      phase: 'idle',
      remainingMs: 0,
      durationMs: 0,
      round: 0,
      rounds: 0,
      set: 0,
      sets: 0,
      progress: 0,
      elapsedTotalMs: 0,
      totalMs: this.totalMs,
      next: null
    };
    if (this.state === 'idle' || !this.plan.length) return snap;

    var seg = this.plan[this.index];
    var durMs = seg.duration * 1000;
    var elapsed;
    if (this.state === 'running') elapsed = this._now() - this.segStart;
    else elapsed = this.pausedElapsed;
    elapsed = Math.min(Math.max(elapsed, 0), durMs);

    var lastWork = this.plan[this.plan.length - 1];
    snap.rounds = lastWork.round;
    snap.sets = lastWork.set;

    if (this.state === 'finished') {
      snap.phase = 'done';
      snap.round = snap.rounds;
      snap.set = snap.sets;
      snap.progress = 1;
      snap.elapsedTotalMs = this.totalMs;
      return snap;
    }

    snap.phase = seg.phase;
    snap.durationMs = durMs;
    snap.remainingMs = durMs - elapsed;
    snap.round = seg.round;
    snap.set = seg.set;
    snap.elapsedTotalMs = this.offsets[this.index] + elapsed;
    snap.progress = this.totalMs ? snap.elapsedTotalMs / this.totalMs : 0;
    snap.next = this.plan[this.index + 1] || null;
    return snap;
  };

  IntervalTimer.buildPlan = buildPlan;
  IntervalTimer.planTotalSeconds = planTotalSeconds;
  IntervalTimer.transitionSounds = transitionSounds;

  global.IntervalTimer = IntervalTimer;
  if (typeof module !== 'undefined' && module.exports) module.exports = IntervalTimer;
})(typeof window !== 'undefined' ? window : globalThis);
