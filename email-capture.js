/* STS email capture — vanilla JS, no dependencies.
 *
 * Uses the real Kit (ConvertKit) form 8d42c56a35 (the pop-up designed in Kit),
 * loaded from Kit's own embed script, so Kit handles the signup, the security
 * check, double opt-in and your welcome email.
 *
 * 1. Gated downloads: any <a data-gate-resource="..."> opens the Kit form the
 *    first time. When Kit confirms the signup, the PDF downloads and every
 *    gated link on the page then downloads instantly (flag in localStorage).
 * 2. Any <button data-open-signup> opens the same Kit form with no download.
 *
 * Kit's own timed pop-up is suppressed; the form only appears when a visitor
 * clicks something. The PDF is never blocked: if Kit can't load or reports an
 * error, the file still downloads.
 */
(function () {
  'use strict';

  var UID = '8d42c56a35';
  var EMBED_SRC = 'https://strength-through-systems-2.kit.com/' + UID + '/index.js';
  var STORAGE_KEY = 'sts_lead_email';
  var LOAD_WAIT_MS = 4000;

  var pending = null;          // { href, resource } for the click that opened the form
  var kitFailed = false;
  var scriptStarted = false;

  function getFlag() { try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; } }
  function setFlag(v) { try { localStorage.setItem(STORAGE_KEY, v || '1'); } catch (e) { /* ignore */ } }

  function triggerDownload(href) {
    var a = document.createElement('a');
    a.href = href;
    a.setAttribute('download', '');
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); }, 1000);
  }

  /* ---------- Load Kit's embed (once) ---------- */

  function loadKit() {
    if (scriptStarted) return;
    scriptStarted = true;
    var s = document.createElement('script');
    s.async = true;
    s.setAttribute('data-uid', UID);
    s.src = EMBED_SRC;
    s.onerror = function () { kitFailed = true; };
    document.head.appendChild(s);
  }

  function overlay() { return document.querySelector('.formkit-overlay'); }
  function kitForm() { return document.querySelector('form.formkit-form[data-uid="' + UID + '"]'); }

  function whenReady(cb) {
    var waited = 0;
    (function poll() {
      if (kitForm() && overlay()) return cb(true);
      if (kitFailed || waited >= LOAD_WAIT_MS) return cb(false);
      waited += 100;
      setTimeout(poll, 100);
    })();
  }

  /* ---------- Open / close ---------- */

  // Tell Kit which PDF was clicked: Kit reads every input in the form, so a hidden
  // fields[resource] input lands in a Kit custom field named "resource".
  function setResource(resource) {
    var form = kitForm();
    if (!form) return;
    var input = form.querySelector('input[name="fields[resource]"]');
    if (!resource) { if (input) input.remove(); return; }
    if (!input) {
      input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'fields[resource]';
      form.appendChild(input);
    }
    input.value = resource;
  }

  function openKit(job) {
    pending = job || null;
    loadKit();
    whenReady(function (ok) {
      if (!ok) {
        // Kit didn't load: never block the PDF.
        if (pending && pending.href) triggerDownload(pending.href);
        pending = null;
        return;
      }
      setResource(pending && pending.resource);
      var o = overlay();
      document.body.classList.add('ec-kit-open');
      document.documentElement.classList.add('ec-lock');
      o.style.display = 'flex';
      o.setAttribute('data-active', 'true');
      var m = o.querySelector('.formkit-modal');
      if (m) m.setAttribute('data-active', 'true');
      var email = o.querySelector('input[name="email_address"]');
      if (email) setTimeout(function () { email.focus(); }, 50);
    });
  }

  function closeKit() {
    document.body.classList.remove('ec-kit-open');
    document.documentElement.classList.remove('ec-lock');
    var o = overlay();
    if (o) { o.removeAttribute('data-active'); o.style.display = 'none'; }
    pending = null;
  }

  // Kit's own X / background click hides its overlay; keep our state in step with it.
  function watchOverlay() {
    var o = overlay();
    if (!o || o.__ecWatched) return;
    o.__ecWatched = true;
    new MutationObserver(function () {
      var hidden = o.style.display === 'none' || !o.hasAttribute('data-active');
      if (hidden && document.body.classList.contains('ec-kit-open')) closeKit();
    }).observe(o, { attributes: true, attributeFilter: ['style', 'data-active'] });
    // Kit reported a server error inside the form: don't hold the file hostage.
    var errs = o.querySelector('[data-element="errors"]');
    if (errs) {
      new MutationObserver(function () {
        if (errs.children.length && pending && pending.href) {
          triggerDownload(pending.href);
          pending = null;
        }
      }).observe(errs, { childList: true });
    }
  }

  // Poll briefly for Kit's DOM so the overlay is watched as soon as it exists.
  function bootstrap() {
    loadKit();
    var tries = 0;
    var t = setInterval(function () {
      tries++;
      if (overlay()) {
        watchOverlay();
        if (!document.body.classList.contains('ec-kit-open')) { overlay().style.display = 'none'; overlay().removeAttribute('data-active'); }
        clearInterval(t);
      } else if (tries > 100) { clearInterval(t); }
    }, 100);
  }

  /* ---------- Signup completed ---------- */

  document.addEventListener('ckjs:submission:complete', function (e) {
    var d = (e && e.detail) || {};
    if (d.uid && d.uid !== UID) return;
    setFlag(d.email_address);
    if (pending && pending.href) triggerDownload(pending.href);
    pending = null;
    markSignupBlocks();
  });

  /* ---------- Clicks ---------- */

  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var link = t.closest('a[data-gate-resource]');
    if (link) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // let power users bypass
      if (getFlag()) return; // already captured: native download proceeds
      e.preventDefault();
      openKit({ href: link.getAttribute('href'), resource: link.getAttribute('data-gate-resource') });
      return;
    }

    var opener = t.closest('[data-open-signup]');
    if (opener) {
      e.preventDefault();
      openKit(null);
    }
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && document.body.classList.contains('ec-kit-open')) closeKit();
  });

  /* ---------- Inline signup blocks ---------- */

  function markSignupBlocks() {
    if (!getFlag()) return;
    var blocks = document.querySelectorAll('.ec-signup');
    Array.prototype.forEach.call(blocks, function (b) {
      var btn = b.querySelector('[data-open-signup]');
      var ok = b.querySelector('.ec-signup-success');
      if (btn) btn.hidden = true;
      if (ok) ok.hidden = false;
    });
  }

  function init() {
    if (document.querySelector('a[data-gate-resource], [data-open-signup]')) bootstrap();
    markSignupBlocks();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
