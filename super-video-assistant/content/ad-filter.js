/**
 * Super Video Assistant - Policy-Compliant Ad Filtering Module
 * Applies strictly local, static cosmetic display-ad hiding on user-permitted sites.
 * Never loads remote scripts/lists, never interferes with auth/payments,
 * and never blocks YouTube video ads or evades YouTube anti-adblock policies.
 */
(function initAdFilter(root) {
  'use strict';

  const STYLE_ELEMENT_ID = 'sva-cosmetic-ad-filter-style';

  // Strictly targeted static selectors for third-party display banner slots only.
  // Never matches generic substrings like [class*="ad"] or auth/payment/video elements.
  const STATIC_COSMETIC_SELECTORS = [
    'ins.adsbygoogle',
    'iframe[id^="google_ads_iframe"]',
    'div[id^="div-gpt-ad"]',
    'div[data-google-query-id]',
    'div[data-ad-slot]',
    'aside.ad-banner',
    '.sponsored-banner-slot',
    '.advertisement-banner'
  ];

  function normalizeDomain(input) {
    if (typeof input !== 'string') return '';
    let value = input.trim().toLowerCase();
    if (!value) return '';
    value = value.replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/^www\./, '');
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value) && value !== 'localhost') {
      return '';
    }
    return value;
  }

  function isDomainInList(hostname, list) {
    const cleanHost = normalizeDomain(hostname);
    if (!cleanHost || !Array.isArray(list)) return false;
    return list.some((entry) => {
      const cleanEntry = normalizeDomain(entry);
      if (!cleanEntry) return false;
      return cleanHost === cleanEntry || cleanHost.endsWith(`.${cleanEntry}`);
    });
  }

  function evaluatePolicy(siteContext, adFilterConfig) {
    const config = adFilterConfig || {
      enabled: false,
      mode: 'all_except_excluded',
      includedSites: [],
      excludedSites: []
    };

    if (!config.enabled) {
      return {
        shouldApply: false,
        reason: 'Tính năng lọc quảng cáo đang tắt.',
        youtubePolicyMode: Boolean(siteContext && siteContext.isYouTube)
      };
    }

    if (siteContext && siteContext.isSensitiveAuthOrPayment) {
      return {
        shouldApply: false,
        reason: 'Tạm ngưng lọc trên trang đăng nhập, xác thực hoặc thanh toán để đảm bảo an toàn.',
        youtubePolicyMode: false
      };
    }

    if (siteContext && siteContext.isYouTube) {
      return {
        shouldApply: false,
        reason: 'Trên YouTube, tiện ích không chặn quảng cáo video và không vượt cơ chế kiểm tra của nền tảng để tuân thủ chính sách YouTube.',
        youtubePolicyMode: true
      };
    }

    const host = normalizeDomain((siteContext && siteContext.hostname) || '');
    if (!host) {
      return {
        shouldApply: false,
        reason: 'Không xác định được tên miền hợp lệ.',
        youtubePolicyMode: false
      };
    }

    if (isDomainInList(host, config.excludedSites)) {
      return {
        shouldApply: false,
        reason: `Tên miền ${host} nằm trong danh sách ngoại lệ.`,
        youtubePolicyMode: false
      };
    }

    if (config.mode === 'only_included' && !isDomainInList(host, config.includedSites)) {
      return {
        shouldApply: false,
        reason: `Tên miền ${host} chưa nằm trong danh sách website được áp dụng.`,
        youtubePolicyMode: false
      };
    }

    return {
      shouldApply: true,
      reason: `Đang áp dụng lọc hiển thị an toàn trên ${host}.`,
      youtubePolicyMode: false
    };
  }

  function createAdFilter(options = {}) {
    const doc = options.document || (typeof document !== 'undefined' ? document : null);
    const logger = options.logger || (root.__SVA__ && root.__SVA__.Logger
      ? root.__SVA__.Logger.createScopedLogger('AdFilter')
      : console);

    let lastStatus = {
      active: false,
      reason: 'Chưa khởi tạo',
      youtubePolicyMode: false,
      hiddenCount: 0
    };

    function removeStyle() {
      if (!doc || typeof doc.getElementById !== 'function') return;
      const existing = doc.getElementById(STYLE_ELEMENT_ID);
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    }

    function applyStyle() {
      if (!doc) return 0;
      const targetParent = doc.head || doc.documentElement;
      if (!targetParent) return 0;

      let styleEl = doc.getElementById(STYLE_ELEMENT_ID);
      if (!styleEl) {
        styleEl = doc.createElement('style');
        styleEl.id = STYLE_ELEMENT_ID;
        styleEl.textContent = `${STATIC_COSMETIC_SELECTORS.join(', ')} { display: none !important; }`;
        targetParent.appendChild(styleEl);
      }

      try {
        const matched = doc.querySelectorAll(STATIC_COSMETIC_SELECTORS.join(', '));
        return matched ? matched.length : 0;
      } catch (_e) {
        return 0;
      }
    }

    function apply(siteContext, adFilterConfig) {
      const decision = evaluatePolicy(siteContext, adFilterConfig);
      if (!decision.shouldApply) {
        removeStyle();
        lastStatus = {
          active: false,
          reason: decision.reason,
          youtubePolicyMode: decision.youtubePolicyMode,
          hiddenCount: 0
        };
        return lastStatus;
      }

      const hiddenCount = applyStyle();
      logger.debug('Applied policy-compliant cosmetic filter', {
        host: siteContext && siteContext.hostname,
        hiddenCount
      });

      lastStatus = {
        active: true,
        reason: decision.reason,
        youtubePolicyMode: false,
        hiddenCount
      };
      return lastStatus;
    }

    function getStatus() {
      return { ...lastStatus };
    }

    function destroy() {
      removeStyle();
    }

    return {
      apply,
      getStatus,
      destroy
    };
  }

  const AdFilter = {
    STATIC_COSMETIC_SELECTORS,
    normalizeDomain,
    isDomainInList,
    evaluatePolicy,
    createAdFilter
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.AdFilter = AdFilter;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AdFilter;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
