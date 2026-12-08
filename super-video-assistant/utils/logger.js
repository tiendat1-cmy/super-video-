/**
 * Super Video Assistant - Structured Logger Utility
 * Works in classic content scripts, popup context, and Node tests.
 */
(function initLogger(root) {
  'use strict';

  const MAX_HISTORY = 100;
  const LEVEL_PRIORITY = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40
  };

  let currentLevel = 'info';
  const history = [];

  function setLevel(level) {
    if (Object.prototype.hasOwnProperty.call(LEVEL_PRIORITY, level)) {
      currentLevel = level;
    }
  }

  function getLevel() {
    return currentLevel;
  }

  function formatEntry(level, scope, message, meta) {
    return {
      timestamp: new Date().toISOString(),
      level,
      scope: scope || 'SVA',
      message: String(message || ''),
      meta: meta !== undefined ? meta : null
    };
  }

  function record(entry) {
    history.push(entry);
    if (history.length > MAX_HISTORY) {
      history.shift();
    }
  }

  function log(level, scope, message, meta) {
    const priority = LEVEL_PRIORITY[level] ?? LEVEL_PRIORITY.info;
    const minPriority = LEVEL_PRIORITY[currentLevel] ?? LEVEL_PRIORITY.info;
    const entry = formatEntry(level, scope, message, meta);
    record(entry);

    if (priority < minPriority) {
      return entry;
    }

    const prefix = `[SVA][${entry.scope}]`;
    const consoleMethod = level === 'error'
      ? console.error
      : level === 'warn'
        ? console.warn
        : level === 'debug'
          ? console.debug
          : console.log;

    if (meta !== undefined && meta !== null) {
      consoleMethod(prefix, entry.message, meta);
    } else {
      consoleMethod(prefix, entry.message);
    }
    return entry;
  }

  function createScopedLogger(scope) {
    return {
      debug: (msg, meta) => log('debug', scope, msg, meta),
      info: (msg, meta) => log('info', scope, msg, meta),
      warn: (msg, meta) => log('warn', scope, msg, meta),
      error: (msg, meta) => log('error', scope, msg, meta)
    };
  }

  function getHistory() {
    return history.slice();
  }

  function clearHistory() {
    history.length = 0;
  }

  const Logger = {
    setLevel,
    getLevel,
    log,
    createScopedLogger,
    getHistory,
    clearHistory
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.Logger = Logger;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Logger;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
