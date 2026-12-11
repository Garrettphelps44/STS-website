/* STS email capture — vanilla JS, no dependencies.
 *
 * 1. Gated downloads: any <a data-gate-resource="..."> opens the capture modal
 *    the first time. After one capture (stored in localStorage) every gated link
 *    downloads instantly. Lead goes to Netlify form "free-resource-download".
 * 2. Inline signups: any <form data-signup-form> posts to its own Netlify form
 *    (form-name hidden input) and shows an inline success message.
 *
 * The download is never blocked: if the form post fails or hangs, the file
 * still downloads.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'sts_lead_email';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var POST_TIMEOUT_MS = 4000;

  function getStoredEmail() {
    try { return localStorage.getItem(STORAGE_KEY); } catch (e) { return null; }
  }
  function storeEmail(email) {
    try { localStorage.setItem(STORAGE_KEY, email); } catch (e) { /* private mode: ignore */ }
  }

  function encode(data) {
    return Object.keys(data)
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(data[k] == null ? '' : data[k]); })
      .join('&');
  }

  // POST to Netlify Forms. Resolves true/false, never rejects, never hangs past the timeout.
  function postNetlify(data) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve(false); } }, POST_TIMEOUT_MS);
      fetch('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: encode(data)
      }).then(function (res) {
        if (!done) { done = true; clearTimeout(timer); resolve(res.ok); }
      }).catch(function () {
        if (!done) { done = true; clearTimeout(timer); resolve(false); }
      });
    });
  }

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

  /* ---------- Modal ---------- */

  var modal, form, nameInput, emailInput, errorEl, submitBtn, formView, successView, lastFocus, pending;

  function buildModal() {
    modal = document.createElement('div');
    modal.className = 'ec-overlay';
    modal.setAttribute('hidden', '');
    modal.innerHTML =
      '<div class="ec-modal" role="dialog" aria-modal="true" aria-labelledby="ec-title">' +
        '<button type="button" class="ec-close" aria-label="Close">&times;</button>' +
        '<div class="ec-form-view">' +
          '<div class="ec-resource"></div>' +
          '<h2 id="ec-title" class="ec-title">Where should I send it?</h2>' +
          '<p class="ec-sub">Enter your email and the download starts instantly. You’ll also get one systems email a week. No fluff, unsubscribe anytime.</p>' +
          '<form class="ec-form" novalidate>' +
            '<p class="ec-hp" aria-hidden="true"><label>Don’t fill this out: <input name="bot-field" tabindex="-1" autocomplete="off" /></label></p>' +
            '<label class="ec-label" for="ec-name">First name <span>(optional)</span></label>' +
            '<input class="ec-input" id="ec-name" name="name" type="text" autocomplete="given-name" autocapitalize="words" />' +
            '<label class="ec-label" for="ec-email">Email</label>' +
            '<input class="ec-input" id="ec-email" name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" required aria-describedby="ec-error" />' +
            '<p class="ec-error" id="ec-error" role="alert"></p>' +
            '<button type="submit" class="ec-submit">Send Me the Download</button>' +
          '</form>' +
        '</div>' +
        '<div class="ec-success-view" hidden>' +
          '<div class="ec-check" aria-hidden="true">✓</div>' +
          '<p class="ec-success-text">Done. Your download is starting. Check your inbox this week for the first systems email.</p>' +
          '<button type="button" class="ec-submit ec-done">Close</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);

    form = modal.querySelector('.ec-form');
    nameInput = modal.querySelector('#ec-name');
    emailInput = modal.querySelector('#ec-email');
    errorEl = modal.querySelector('.ec-error');
    submitBtn = modal.querySelector('.ec-form .ec-submit');
    formView = modal.querySelector('.ec-form-view');
    successView = modal.querySelector('.ec-success-view');

    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    modal.querySelector('.ec-close').addEventListener('click', closeModal);
    modal.querySelector('.ec-done').addEventListener('click', closeModal);
    emailInput.addEventListener('input', function () { setError(''); });
    form.addEventListener('submit', onSubmit);
    document.addEventListener('keydown', function (e) {
      if (modal.hasAttribute('hidden')) return;
      if (e.key === 'Escape') { closeModal(); return; }
      if (e.key === 'Tab') trapFocus(e);
    });
  }

  function trapFocus(e) {
    var focusables = Array.prototype.filter.call(
      modal.querySelectorAll('button, input:not([name="bot-field"])'),
      function (el) { return el.offsetParent !== null; }
    );
    if (!focusables.length) return;
    var first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function setError(msg) {
    errorEl.textContent = msg;
    emailInput.classList.toggle('ec-invalid', !!msg);
    emailInput.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }

  function openModal(href, resource, title) {
    if (!modal) buildModal();
    pending = { href: href, resource: resource };
    lastFocus = document.activeElement;
    form.reset();
    setError('');
    submitBtn.disabled = false;
    submitBtn.textContent = 'Send Me the Download';
    formView.hidden = false;
    successView.hidden = true;
    modal.querySelector('.ec-resource').textContent = title || '';
    modal.removeAttribute('hidden');
    document.documentElement.classList.add('ec-lock');
    // Focus after paint so mobile keyboards behave.
    setTimeout(function () { emailInput.focus(); }, 50);
  }

  function closeModal() {
    if (!modal || modal.hasAttribute('hidden')) return;
    modal.setAttribute('hidden', '');
    document.documentElement.classList.remove('ec-lock');
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function onSubmit(e) {
    e.preventDefault();
    if (submitBtn.disabled) return;
    var email = emailInput.value.trim();
    if (!EMAIL_RE.test(email)) {
      setError('Enter a valid email, like coach@yourgym.com');
      emailInput.focus();
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = 'Sending…';

    var job = pending;
    var data = {
      'form-name': 'free-resource-download',
      'bot-field': form.elements['bot-field'].value,
      name: nameInput.value.trim(),
      email: email,
      resource: job.resource
    };

    // Store first so a broken form never re-gates them.
    storeEmail(email);

    postNetlify(data).then(function () {
      // Success or failure: they get the file either way.
      triggerDownload(job.href);
      formView.hidden = true;
      successView.hidden = false;
      modal.querySelector('.ec-done').focus();
    });
  }

  /* ---------- Gated download links ---------- */

  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a[data-gate-resource]');
    if (!link) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return; // let power users bypass
    if (getStoredEmail()) return; // already captured: native download proceeds
    e.preventDefault();
    var card = link.closest('.pdf-card');
    var title = card && card.querySelector('h3') ? card.querySelector('h3').textContent.trim() : '';
    openModal(link.getAttribute('href'), link.getAttribute('data-gate-resource'), title);
  });

  /* ---------- Inline signup forms ---------- */

  function initSignupForms() {
    var forms = document.querySelectorAll('form[data-signup-form]');
    Array.prototype.forEach.call(forms, function (f) {
      var wrap = f.closest('.ec-signup') || f.parentNode;
      var emailEl = f.querySelector('input[name="email"]');
      var nameEl = f.querySelector('input[name="name"]');
      var err = f.querySelector('.ec-error');
      var btn = f.querySelector('button[type="submit"]');
      var success = wrap.querySelector('.ec-signup-success');
      var btnLabel = btn.textContent;

      if (getStoredEmail() && success) {
        // Already on the list: don't ask twice.
        f.hidden = true;
        success.hidden = false;
        success.textContent = 'You’re on the list. Watch your inbox for this week’s systems email.';
        return;
      }

      emailEl.addEventListener('input', function () {
        err.textContent = '';
        emailEl.classList.remove('ec-invalid');
      });

      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (btn.disabled) return;
        var email = emailEl.value.trim();
        if (!EMAIL_RE.test(email)) {
          err.textContent = 'Enter a valid email, like coach@yourgym.com';
          emailEl.classList.add('ec-invalid');
          emailEl.focus();
          return;
        }
        btn.disabled = true;
        btn.textContent = 'Sending…';
        var data = {
          'form-name': f.getAttribute('name'),
          'bot-field': f.elements['bot-field'] ? f.elements['bot-field'].value : '',
          name: nameEl ? nameEl.value.trim() : '',
          email: email,
          source: f.elements['source'] ? f.elements['source'].value : ''
        };
        postNetlify(data).then(function (ok) {
          if (ok) {
            storeEmail(email);
            f.hidden = true;
            if (success) success.hidden = false;
          } else {
            btn.disabled = false;
            btn.textContent = btnLabel;
            err.textContent = 'Something went wrong. Try again in a moment.';
          }
        });
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSignupForms);
  } else {
    initSignupForms();
  }
})();
