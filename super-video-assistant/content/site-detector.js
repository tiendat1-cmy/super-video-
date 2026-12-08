/**
 * Super Video Assistant - Site & Context Detector
 * Identifies website type, payment/auth sensitivity, and proctored exam environments.
 */
(function initSiteDetector(root) {
  'use strict';

  const PROCTORING_KEYWORDS = [
    'proctorio',
    'honorlock',
    'respondus',
    'lockdown browser',
    'examity',
    'proctoru',
    'safe exam browser',
    'mettl',
    'talview',
    'proctortrack',
    'examsoft',
    'examplify',
    'proctored exam',
    'supervised test',
    'webcam monitoring',
    'screen recording active'
  ];

  const SENSITIVE_HOSTS = [
    'accounts.google.com',
    'login.microsoftonline.com',
    'appleid.apple.com',
    'paypal.com',
    'stripe.com',
    'checkout.stripe.com',
    'pay.google.com',
    'vnpay.vn',
    'momo.vn'
  ];

  const SENSITIVE_PATH_REGEX = /\/(checkout|payment|billing|pay|login|signin|sign-in|signup|register|oauth|auth|sso|2fa|otp|banking)(\/|$|\?)/i;

  function detectPlatform(urlString) {
    let hostname = '';
    try {
      hostname = new URL(urlString).hostname.toLowerCase();
    } catch (_e) {
      hostname = '';
    }

    if (hostname === 'youtu.be' || hostname.endsWith('youtube.com') || hostname.endsWith('youtube-nocookie.com')) {
      return 'youtube';
    }
    if (hostname.includes('coursera.org')) return 'coursera';
    if (hostname.includes('udemy.com')) return 'udemy';
    if (hostname.includes('edx.org')) return 'edx';
    if (hostname.includes('docs.google.com')) return 'google_forms';
    if (hostname.includes('quizizz.com') || hostname.includes('wayground.com')) return 'quizizz';
    if (hostname.includes('kahoot.it')) return 'kahoot';
    if (hostname.includes('instructure.com') || hostname.includes('canvas')) return 'canvas';
    if (hostname.includes('moodle')) return 'moodle';
    return 'generic';
  }

  function isSensitiveAuthOrPayment(urlString, doc) {
    let parsed;
    try {
      parsed = new URL(urlString);
    } catch (_e) {
      return false;
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (SENSITIVE_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) {
      return true;
    }
    if (SENSITIVE_PATH_REGEX.test(parsed.pathname || '')) {
      return true;
    }

    if (doc && typeof doc.querySelector === 'function') {
      const hasPaymentFields = Boolean(
        doc.querySelector('input[autocomplete*="cc-"], input[name*="cardnumber" i], iframe[src*="stripe.com"], iframe[src*="paypal.com"]')
      );
      if (hasPaymentFields) return true;
    }

    return false;
  }

  function detectProctoredEnvironment(doc, win) {
    if (!doc) {
      return { isProctored: false, reasons: [] };
    }

    const reasons = [];
    const title = (doc.title || '').toLowerCase();
    const metaContent = Array.from(doc.querySelectorAll ? doc.querySelectorAll('meta[name], meta[property]') : [])
      .map((m) => `${m.getAttribute('name') || ''} ${m.getAttribute('content') || ''}`.toLowerCase())
      .join(' ');

    const bodyAttrText = doc.body
      ? `${doc.body.id || ''} ${doc.body.className || ''}`.toLowerCase()
      : '';

    const scriptSrcs = Array.from(doc.querySelectorAll ? doc.querySelectorAll('script[src]') : [])
      .map((s) => (s.getAttribute('src') || '').toLowerCase())
      .join(' ');

    const proctorSelectors = [
      '[data-proctor]',
      '[class*="proctor" i]',
      '[id*="proctor" i]',
      'iframe[src*="proctor" i]',
      'iframe[src*="honorlock" i]',
      'iframe[src*="examity" i]',
      'iframe[src*="respondus" i]'
    ];

    if (typeof doc.querySelector === 'function') {
      for (const sel of proctorSelectors) {
        try {
          if (doc.querySelector(sel)) {
            reasons.push(`Phát hiện thành phần giám sát (${sel})`);
            break;
          }
        } catch (_e) {
          // Ignore invalid selector in non-standard DOM mocks
        }
      }
    }

    const combinedText = `${title} ${metaContent} ${bodyAttrText} ${scriptSrcs}`;
    for (const kw of PROCTORING_KEYWORDS) {
      if (combinedText.includes(kw)) {
        reasons.push(`Phát hiện dấu hiệu giám sát thi: "${kw}"`);
        break;
      }
    }

    // Check Safe Exam Browser user agent
    const ua = (win && win.navigator && win.navigator.userAgent ? win.navigator.userAgent : '').toLowerCase();
    if (ua.includes('seb') || ua.includes('safeexambrowser')) {
      reasons.push('Phát hiện trình duyệt thi Safe Exam Browser');
    }

    return {
      isProctored: reasons.length > 0,
      reasons
    };
  }

  function getSiteContext(doc, win) {
    const locationHref = (win && win.location && win.location.href) || (doc && doc.URL) || '';
    let hostname = '';
    try {
      hostname = new URL(locationHref).hostname.toLowerCase().replace(/^www\./, '');
    } catch (_e) {
      hostname = '';
    }

    const platform = detectPlatform(locationHref);
    const sensitiveAuthOrPayment = isSensitiveAuthOrPayment(locationHref, doc);
    const proctored = detectProctoredEnvironment(doc, win);
    const isTopFrame = win ? win.top === win : true;

    return {
      url: locationHref,
      hostname,
      platform,
      isYouTube: platform === 'youtube',
      isCoursePlatform: ['coursera', 'udemy', 'edx', 'canvas', 'moodle'].includes(platform),
      isSensitiveAuthOrPayment: sensitiveAuthOrPayment,
      isProctored: proctored.isProctored,
      proctoringReasons: proctored.reasons,
      isTopFrame
    };
  }

  const SiteDetector = {
    detectPlatform,
    isSensitiveAuthOrPayment,
    detectProctoredEnvironment,
    getSiteContext
  };

  root.__SVA__ = root.__SVA__ || {};
  root.__SVA__.SiteDetector = SiteDetector;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = SiteDetector;
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
