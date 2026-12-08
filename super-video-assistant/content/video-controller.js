/**
 * Super Video Assistant - HTML5 Video Speed Controller
 * Detects HTML5 <video> elements (including Shadow DOM & dynamic SPAs),
 * adjusts playbackRate safely, verifies actual playbackRate, and reports platform limits honestly.
 */
(function initVideoController(root) {
  'use strict';

  const SPEED_PRESETS = [0.5, 1, 1.5, 2, 5, 10, 20, 50];
  const MIN_SPEED = 0.25;
  const MAX_SPEED = 50;

  function clampSpeed(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 1;
    return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(num * 100) / 100));
  }

  function queryVideosDeep(rootNode) {
    const found = [];
    const seenVideos = new Set();
    const seenRoots = new Set();

    function walk(node) {
      if (!node || seenRoots.has(node) || typeof node.querySelectorAll !== 'function') return;
      seenRoots.add(node);

      const directVideos = node.querySelectorAll('video');
      for (const v of directVideos) {
        if (!seenVideos.has(v)) {
          seenVideos.add(v);
          found.push(v);
        }
      }

      const allElements = node.querySelectorAll('*');
      for (const el of allElements) {
        if (el.shadowRoot) {
          walk(el.shadowRoot);
        }
        if ((el.tagName || '').toUpperCase() === 'IFRAME') {
          try {
            if (el.contentDocument) {
              walk(el.contentDocument);
            }
          } catch (_crossOriginErr) {
            // Cross-origin iframe is handled via all_frames / service-worker frameIds
          }
        }
      }
    }

    walk(rootNode);
    return found;
  }

  function inspectUnavailablePlayers(doc) {
    const diagnostics = {
      crossOriginPlayerIframes: [],
      sandboxedIframes: [],
      customCanvasPlayers: 0,
      legacyEmbeds: 0
    };
    if (!doc || typeof doc.querySelectorAll !== 'function') {
      return diagnostics;
    }

    const iframes = doc.querySelectorAll('iframe');
    for (const frame of iframes) {
      let accessible = false;
      try {
        accessible = Boolean(frame.contentDocument);
      } catch (_e) {
        accessible = false;
      }
      if (!accessible) {
        const src = (frame.getAttribute && frame.getAttribute('src')) || frame.src || '';
        const sandbox = frame.getAttribute ? frame.getAttribute('sandbox') : null;
        let host = '';
        try {
          host = src ? new URL(src, doc.URL || 'https://localhost').hostname : '';
        } catch (_e) {
          host = '';
        }
        const isLikelyPlayer = /youtube|vimeo|dailymotion|jwplayer|wistia|vidyard|bunny|stream|player|embed|video/i.test(src) ||
          Boolean(frame.getAttribute && frame.getAttribute('allowfullscreen') !== null);

        if (sandbox !== null && !String(sandbox).includes('allow-same-origin')) {
          diagnostics.sandboxedIframes.push(host || src || 'sandboxed-iframe');
        } else if (isLikelyPlayer || src) {
          diagnostics.crossOriginPlayerIframes.push(host || src || 'cross-origin-iframe');
        }
      }
    }

    const canvases = doc.querySelectorAll('canvas');
    for (const c of canvases) {
      const parentCls = c.parentNode && c.parentNode.className ? String(c.parentNode.className) : '';
      const cls = String(c.className || '');
      if (/player|video|stream|jw-|vjs-/i.test(`${cls} ${parentCls}`)) {
        diagnostics.customCanvasPlayers += 1;
      }
    }

    const embeds = doc.querySelectorAll('object, embed');
    diagnostics.legacyEmbeds = embeds ? embeds.length : 0;

    return diagnostics;
  }

  function createVideoController(options = {}) {
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    const win = options.window || (typeof window !== 'undefined' ? window : null);
    const logger = options.logger || (root.__SVA__ && root.__SVA__.Logger
      ? root.__SVA__.Logger.createScopedLogger('VideoController')
      : console);

    let defaultSpeed = clampSpeed(options.defaultSpeed ?? 1);
    let autoApplySpeed = options.autoApplySpeed !== undefined ? Boolean(options.autoApplySpeed) : true;
    let seekEnabled = Boolean(options.seekEnabled); // Disabled by default to avoid triggering site seek blocks
    let showHud = options.showHud !== undefined ? Boolean(options.showHud) : true;

    const videoIdMap = new WeakMap();
    const attachedVideos = new WeakSet();
    let idCounter = 0;
    let lastRequestedSpeed = defaultSpeed;
    let lastWarning = '';
    let observer = null;
    let hudTimer = null;
    let onStateChangeCallback = null;

    function getVideoId(video) {
      if (!videoIdMap.has(video)) {
        idCounter += 1;
        videoIdMap.set(video, `v_${idCounter}`);
      }
      return videoIdMap.get(video);
    }

    function getVideos() {
      if (!doc) return [];
      const videos = queryVideosDeep(doc);
      videos.forEach((v) => attachVideoListeners(v));
      return videos;
    }

    function attachVideoListeners(video) {
      if (!video || attachedVideos.has(video)) return;
      attachedVideos.add(video);

      const handleVideoSwitch = () => {
        if (!autoApplySpeed) return;
        const target = lastRequestedSpeed || defaultSpeed;
        if (target && Math.abs((video.playbackRate || 1) - target) > 0.01) {
          applySpeedToElement(video, target, { silent: true });
        }
      };

      if (typeof video.addEventListener === 'function') {
        video.addEventListener('loadedmetadata', handleVideoSwitch);
        video.addEventListener('durationchange', handleVideoSwitch);
        video.addEventListener('play', handleVideoSwitch);
        video.addEventListener('emptied', () => {
          lastWarning = '';
        });
      }

      if (autoApplySpeed && defaultSpeed !== 1) {
        applySpeedToElement(video, defaultSpeed, { silent: true });
      }
    }

    function applySpeedToElement(video, targetSpeed, opts = {}) {
      const requested = clampSpeed(targetSpeed);
      let warning = '';
      let errorThrown = false;

      try {
        video.playbackRate = requested;
      } catch (err) {
        errorThrown = true;
        const actualNow = Number(video.playbackRate || 1);
        warning = `Trình duyệt từ chối tốc độ ${requested}x (vượt giới hạn playbackRate được hỗ trợ, thường tối đa 16x trên Chromium). Tốc độ thực tế vẫn là ${actualNow}x.`;
        logger.warn('playbackRate assignment threw', { requested, error: err ? err.message : '' });
      }

      const actualImmediate = Number(video.playbackRate || 1);
      if (!errorThrown && Math.abs(actualImmediate - requested) <= 0.05) {
        try {
          video.defaultPlaybackRate = requested;
        } catch (_e) {
          // Ignore if defaultPlaybackRate assignment is restricted
        }
      }
      if (!errorThrown && Math.abs(actualImmediate - requested) > 0.05) {
        warning = `Trình duyệt/trình phát giới hạn tốc độ thực tế ở ${actualImmediate}x thay vì ${requested}x.`;
      } else if (!errorThrown && requested >= 16) {
        warning = `Tốc độ thực tế đang là ${actualImmediate}x (mức >= 16x có thể bị trình duyệt tự tắt tiếng hoặc giới hạn tùy codec).`;
      }

      // Verify after short delay in case custom player scripts reset playbackRate on ratechange
      if (!opts.skipDeferredCheck && win && typeof win.setTimeout === 'function') {
        win.setTimeout(() => {
          const actualDelayed = Number(video.playbackRate || 1);
          if (Math.abs(actualDelayed - requested) > 0.05) {
            lastWarning = `Website hoặc trình phát đã đặt lại tốc độ thực tế về ${actualDelayed}x (không hỗ trợ ${requested}x).`;
            logger.info('Player reverted playbackRate', { requested, actualDelayed });
            if (typeof onStateChangeCallback === 'function') {
              onStateChangeCallback(getStatus(), { rateReverted: true });
            }
          }
        }, 180);
      }

      lastWarning = warning;
      return {
        videoId: getVideoId(video),
        requestedRate: requested,
        actualRate: actualImmediate,
        matched: !errorThrown && Math.abs(actualImmediate - requested) <= 0.05,
        warning
      };
    }

    function setSpeed(targetSpeed, targetVideoId = null) {
      const requested = clampSpeed(targetSpeed);
      lastRequestedSpeed = requested;
      const videos = getVideos();

      if (videos.length === 0) {
        return {
          ok: false,
          noVideoInFrame: true,
          videoCount: 0,
          requestedRate: requested,
          actualRate: null,
          results: [],
          warning: 'Không tìm thấy video HTML5 nào trên khung hình hiện tại.'
        };
      }

      const targets = targetVideoId
        ? videos.filter((v) => getVideoId(v) === targetVideoId)
        : videos;

      if (targets.length === 0) {
        return {
          ok: false,
          videoCount: videos.length,
          requestedRate: requested,
          actualRate: null,
          results: [],
          warning: 'Không tìm thấy video được chọn.'
        };
      }

      const results = targets.map((video) => applySpeedToElement(video, requested));
      const primary = results[0];
      const anyWarning = results.find((r) => r.warning)?.warning || '';
      lastWarning = anyWarning;

      if (showHud) {
        showSpeedHudToast(`${primary.actualRate}x${primary.matched ? '' : ` (giới hạn từ ${requested}x)`}`);
      }

      return {
        ok: results.some((r) => r.matched),
        videoCount: videos.length,
        requestedRate: requested,
        actualRate: primary.actualRate,
        results,
        warning: anyWarning
      };
    }

    function stepSpeed(direction, targetVideoId = null) {
      const videos = getVideos();
      const target = targetVideoId
        ? videos.find((v) => getVideoId(v) === targetVideoId)
        : videos[0];
      const current = target ? Number(target.playbackRate || 1) : lastRequestedSpeed;

      let next;
      if (direction > 0) {
        const higherPreset = SPEED_PRESETS.find((p) => p > current + 0.01);
        next = higherPreset !== undefined ? higherPreset : MAX_SPEED;
      } else {
        const lowerPresets = SPEED_PRESETS.filter((p) => p < current - 0.01);
        next = lowerPresets.length > 0 ? lowerPresets[lowerPresets.length - 1] : MIN_SPEED;
      }
      return setSpeed(next, targetVideoId);
    }

    function seekVideo(deltaSeconds, targetVideoId = null) {
      if (!seekEnabled) {
        return {
          ok: false,
          seekDisabled: true,
          warning: 'Chức năng tua video đang tắt mặc định để tránh kích hoạt thông báo "Không thể tua video" của website.'
        };
      }
      const videos = getVideos();
      if (videos.length === 0) {
        return { ok: false, noVideoInFrame: true, warning: 'Không tìm thấy video HTML5.' };
      }
      const target = targetVideoId
        ? videos.find((v) => getVideoId(v) === targetVideoId)
        : (videos.find((v) => !v.paused) || videos[0]);

      if (!target) {
        return { ok: false, warning: 'Không tìm thấy video mục tiêu.' };
      }

      try {
        const delta = Number(deltaSeconds) || 0;
        const duration = Number.isFinite(target.duration) ? target.duration : Infinity;
        target.currentTime = Math.max(0, Math.min(duration, (target.currentTime || 0) + delta));
        return { ok: true, status: getStatus() };
      } catch (err) {
        logger.warn('Video seek failed', { deltaSeconds, err: err ? err.message : '' });
        return { ok: false, warning: 'Website hoặc trình phát không cho phép tua video.' };
      }
    }

    function controlPlayback(action, value = 0, targetVideoId = null) {
      if (action === 'seekBy') {
        return seekVideo(value, targetVideoId);
      }

      const videos = getVideos();
      if (videos.length === 0) {
        return { ok: false, noVideoInFrame: true, warning: 'Không tìm thấy video HTML5.' };
      }
      const target = targetVideoId
        ? videos.find((v) => getVideoId(v) === targetVideoId)
        : (videos.find((v) => !v.paused) || videos[0]);

      if (!target) {
        return { ok: false, warning: 'Không tìm thấy video mục tiêu.' };
      }

      try {
        if (action === 'togglePlay') {
          if (target.paused) {
            const p = target.play();
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } else {
            target.pause();
          }
        } else if (action === 'toggleMute') {
          target.muted = !target.muted;
        }
        return { ok: true, status: getStatus() };
      } catch (err) {
        logger.warn('Playback control failed', { action, err: err ? err.message : '' });
        return { ok: false, warning: 'Không thể điều khiển trình phát trên trang này.' };
      }
    }

    function showSpeedHudToast(text) {
      if (!doc || !doc.body) return;
      let hud = doc.getElementById('sva-speed-hud');
      if (!hud) {
        hud = doc.createElement('div');
        hud.id = 'sva-speed-hud';
        Object.assign(hud.style, {
          position: 'fixed',
          top: '18px',
          right: '18px',
          zIndex: '2147483647',
          padding: '8px 14px',
          borderRadius: '10px',
          background: 'rgba(13, 14, 24, 0.88)',
          color: '#f8fafc',
          border: '1px solid rgba(124, 58, 237, 0.6)',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          fontSize: '13px',
          fontWeight: '600',
          pointerEvents: 'none',
          transition: 'opacity 0.2s ease'
        });
        doc.body.appendChild(hud);
      }
      hud.textContent = `SVA Tốc độ: ${text}`;
      hud.style.opacity = '1';

      if (hudTimer && win && typeof win.clearTimeout === 'function') {
        win.clearTimeout(hudTimer);
      }
      if (win && typeof win.setTimeout === 'function') {
        hudTimer = win.setTimeout(() => {
          if (hud) hud.style.opacity = '0';
        }, 1400);
      }
    }

    function getStatus() {
      const videos = getVideos();
      const items = videos.map((v, idx) => ({
        videoId: getVideoId(v),
        index: idx + 1,
        playbackRate: Number(v.playbackRate || 1),
        defaultPlaybackRate: Number(v.defaultPlaybackRate || 1),
        paused: Boolean(v.paused),
        muted: Boolean(v.muted),
        currentTime: Number.isFinite(v.currentTime) ? Math.round(v.currentTime) : 0,
        duration: Number.isFinite(v.duration) ? Math.round(v.duration) : 0,
        width: v.videoWidth || v.clientWidth || 0,
        height: v.videoHeight || v.clientHeight || 0,
        src: v.currentSrc || v.src || ''
      }));

      return {
        videoCount: items.length,
        videos: items,
        activeSpeed: items[0] ? items[0].playbackRate : defaultSpeed,
        requestedSpeed: lastRequestedSpeed,
        defaultSpeed,
        autoApplySpeed,
        seekEnabled,
        warning: items.length > 0 ? lastWarning : '',
        diagnostics: items.length === 0 ? inspectUnavailablePlayers(doc) : null
      };
    }

    function updateConfig(config = {}) {
      if (config.defaultSpeed !== undefined) {
        defaultSpeed = clampSpeed(config.defaultSpeed);
      }
      if (config.autoApplySpeed !== undefined) {
        autoApplySpeed = Boolean(config.autoApplySpeed);
      }
      if (config.seekEnabled !== undefined) {
        seekEnabled = Boolean(config.seekEnabled);
      }
      if (config.showHud !== undefined) {
        showHud = Boolean(config.showHud);
      }
      if (autoApplySpeed) {
        const videos = getVideos();
        videos.forEach((v) => {
          if (Math.abs((v.playbackRate || 1) - defaultSpeed) > 0.01) {
            applySpeedToElement(v, defaultSpeed, { silent: true, skipDeferredCheck: true });
          }
        });
      }
    }

    function startObserving(onStateChange) {
      onStateChangeCallback = onStateChange || null;
      getVideos();

      if (!doc || typeof MutationObserver === 'undefined' || observer) return;
      const targetRoot = doc.documentElement || doc.body;
      if (!targetRoot) return;

      let debounceTimer = null;
      observer = new MutationObserver((mutations) => {
        let hasRelevantChange = false;
        for (const m of mutations) {
          if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
            hasRelevantChange = true;
            break;
          }
          if (m.type === 'attributes' && m.target && m.target.tagName === 'VIDEO') {
            hasRelevantChange = true;
            break;
          }
        }
        if (!hasRelevantChange) return;

        if (win && typeof win.clearTimeout === 'function' && debounceTimer) {
          win.clearTimeout(debounceTimer);
        }
        const scan = () => {
          const videos = getVideos();
          if (autoApplySpeed) {
            const target = lastRequestedSpeed || defaultSpeed;
            videos.forEach((v) => {
              if (target !== 1 && Math.abs((v.playbackRate || 1) - target) > 0.01) {
                applySpeedToElement(v, target, { silent: true, skipDeferredCheck: true });
              }
            });
          }
          if (typeof onStateChangeCallback === 'function') {
            onStateChangeCallback(getStatus());
          }
        };

        if (win && typeof win.setTimeout === 'function') {
          debounceTimer = win.setTimeout(scan, 150);
        } else {
          scan();
        }
      });

      observer.observe(targetRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src']
      });
    }

    function pausePlayingVideos() {
      const videos = getVideos();
      let pausedCount = 0;
      for (const v of videos) {
        if (!v.paused) {
          try {
            v.pause();
            pausedCount += 1;
          } catch (_e) {
            // Ignore pause failures
          }
        }
      }
      return pausedCount;
    }

    function destroy() {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
    }

    return {
      getVideos,
      setSpeed,
      stepSpeed,
      seekVideo,
      controlPlayback,
      pausePlayingVideos,
      getStatus,
      updateConfig,
      startObserving,
      destroy
    };
  }

  const VideoController = {
    SPEED_PRESETS,
    clampSpeed,
    queryVideosDeep,
    inspectUnavailablePlayers,
    createVideoController
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.VideoController = VideoController;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = VideoController;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
