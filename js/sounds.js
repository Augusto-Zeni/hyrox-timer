/*
 * sounds.js
 * Sinais sonoros gerados na hora com a Web Audio API (sem arquivos de áudio).
 *
 *   start   -> início do exercício: bipe curto e agudo
 *   workEnd -> final do exercício: bipe grave
 *   rest    -> início do descanso: dois bipes curtos
 *   tick    -> últimos 3 segundos: um bipe por segundo
 *   finish  -> treino concluído: sequência de três bipes
 */
(function (global) {
  'use strict';

  // Cada nota: [frequência Hz, início (s), duração (s), forma de onda, volume]
  var PATTERNS = {
    tick: [[880, 0, 0.12, 'sine', 0.55]],
    start: [[1568, 0, 0.32, 'square', 0.22]],
    workEnd: [[220, 0, 0.6, 'triangle', 0.8]],
    rest: [
      [660, 0, 0.11, 'sine', 0.6],
      [660, 0.2, 0.11, 'sine', 0.6]
    ],
    finish: [
      [784, 0, 0.18, 'square', 0.2],
      [988, 0.28, 0.18, 'square', 0.2],
      [1319, 0.56, 0.5, 'square', 0.2]
    ]
  };

  var GAP = 0.12; // pausa entre sons tocados em sequência

  var ctx = null;
  var enabled = true;
  var lastPlayed = { name: null, at: 0 };

  function getContext() {
    if (ctx) return ctx;
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    try {
      ctx = new AC();
    } catch (e) {
      ctx = null;
    }
    return ctx;
  }

  /**
   * Deve ser chamado dentro de um clique do usuário (ex.: INICIAR):
   * navegadores só liberam o áudio após interação.
   */
  function unlock() {
    var c = getContext();
    if (!c) return;
    if (c.state === 'suspended' && c.resume) {
      c.resume().catch(function () {});
    }
    // Um buffer silencioso termina de liberar o áudio no iOS/Safari.
    try {
      var buffer = c.createBuffer(1, 1, 22050);
      var src = c.createBufferSource();
      src.buffer = buffer;
      src.connect(c.destination);
      src.start(0);
    } catch (e) { /* ignora */ }
  }

  function patternLength(name) {
    var notes = PATTERNS[name] || [];
    var end = 0;
    notes.forEach(function (n) { end = Math.max(end, n[1] + n[2]); });
    return end;
  }

  function scheduleNote(c, note, t0) {
    var freq = note[0];
    var start = t0 + note[1];
    var dur = note[2];
    var osc = c.createOscillator();
    var gain = c.createGain();
    osc.type = note[3];
    osc.frequency.setValueAtTime(freq, start);
    // Envelope curto para evitar estalos.
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(note[4], start + 0.012);
    gain.gain.setValueAtTime(note[4], Math.max(start + 0.012, start + dur - 0.04));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  /** Toca um som. `delay` em segundos. Retorna true se tocou. */
  function play(name, delay) {
    if (!enabled || !PATTERNS[name]) return false;
    var c = getContext();
    if (!c) return false;
    if (c.state === 'suspended' && c.resume) c.resume().catch(function () {});

    // Proteção extra contra disparos duplicados do mesmo som.
    var nowMs = Date.now();
    if (!delay && lastPlayed.name === name && nowMs - lastPlayed.at < 250) return false;
    lastPlayed = { name: name, at: nowMs };

    var t0 = c.currentTime + 0.02 + (delay || 0);
    PATTERNS[name].forEach(function (note) { scheduleNote(c, note, t0); });
    return true;
  }

  /** Toca vários sons um após o outro, sem sobreposição. */
  function playSequence(names) {
    var offset = 0;
    (names || []).forEach(function (name, i) {
      if (i === 0) play(name, 0);
      else play(name, offset);
      offset += patternLength(name) + GAP;
    });
  }

  function setEnabled(value) {
    enabled = !!value;
  }

  function isEnabled() {
    return enabled;
  }

  function isSupported() {
    return !!(global.AudioContext || global.webkitAudioContext);
  }

  global.Sounds = {
    PATTERNS: PATTERNS,
    unlock: unlock,
    play: play,
    playSequence: playSequence,
    setEnabled: setEnabled,
    isEnabled: isEnabled,
    isSupported: isSupported
  };
})(typeof window !== 'undefined' ? window : globalThis);
