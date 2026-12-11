/* STS email capture — vanilla JS, no dependencies.
 *
 * Every lead goes to the Kit (ConvertKit) form "8d42c56a35" (form id 10318648)
 * through the same public endpoint Kit's own embed posts to. No API key is used.
 *
 * 1. Gated downloads: any <a data-gate-resource="..."> opens the capture modal
 *    the first time. After one successful capture (flag in localStorage) every
 *    gated link downloads instantly.
 * 2. Inline signups: any <form data-signup-form> posts to the same Kit form and
 *    shows an inline success message.
 *
 * The download is never blocked: if the Kit post fails or hangs, the file
 * still downloads.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'sts_lead_email';
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var POST_TIMEOUT_MS = 6000;
  var KIT_ENDPOINT = 'https://app.kit.com/forms/10318648/subscriptions';
  var KIT_VISIT_ENDPOINT = 'https://app.convertkit.com/forms/10318648/visit';
  var KIT_USER_KEY = 'ck_user_id'; // anonymous visitor id, same idea as Kit's own embed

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

  function kitUserId() {
    try {
      var id = localStorage.getItem(KIT_USER_KEY);
      if (!id) {
        id = ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, function (c) {
          return (c ^ (Math.random() * 16) >> c / 4).toString(16);
        });
        localStorage.setItem(KIT_USER_KEY, id);
      }
      return id;
    } catch (e) { return ''; }
  }

  // Kit's embed pings /visit when a form is seen, then sends the same visitor id with the signup.
  // Without it Kit can accept a signup (status "success") and still drop it.
  function kitVisit() {
    try {
      fetch(KIT_VISIT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', 'X-CKJS-Version': '6' },
        body: JSON.stringify({ host: document.location.href, referrer: document.referrer || '', search: document.location.search, token: '', user: kitUserId() })
      }).catch(function () {});
    } catch (e) { /* never block the page */ }
  }
  if (document.querySelector('a[data-gate-resource], form[data-signup-form]')) kitVisit();

  // POST to the Kit form. Resolves { ok, guardUrl }, never rejects, never hangs past the timeout.
  // Kit answers "quarantined" when it wants a quick security check before it saves the signup;
  // guardUrl is the Kit page that shows that check.
  // lead: { email, name, resource }. "resource" lands in a Kit custom field of that
  // name if one exists in the account; Kit ignores it otherwise.
  function postKit(lead) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve({ ok: false }); } }, POST_TIMEOUT_MS);
      // Mirror what Kit's own embed (ck.5.js) sends so the signup is treated as a normal form submit.
      var data = {
        email_address: lead.email,
        referrer: document.referrer || '',
        host: document.location.href,
        search: document.location.search,
        token: '',
        user: kitUserId(),
        ckjs_version: '6'
      };
      if (lead.name) data['fields[first_name]'] = lead.name;
      if (lead.resource) data['fields[resource]'] = lead.resource;
      fetch(KIT_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json', 'X-CKJS-Version': '6' },
        body: encode(data)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) {
          var out = { ok: res.ok && json.status === 'success' };
          if (res.ok && json.status === 'quarantined' && json.url) out.guardUrl = json.url;
          if (!done) { done = true; clearTimeout(timer); resolve(out); }
        });
      }).catch(function () {
        if (!done) { done = true; clearTimeout(timer); resolve({ ok: false }); }
      });
    });
  }

  // Show Kit's own security check in an iframe and call done(confirmed) when it finishes (or gives up).
  function showGuard(container, url, done) {
    var frame = document.createElement('iframe');
    frame.src = url;
    frame.title = 'Security check';
    frame.style.cssText = 'width:100%;height:0;border:0;display:block;background:#fff;border-radius:8px;';
    var finished = false;
    function finish(ok) {
      if (finished) return; finished = true;
      window.removeEventListener('message', onMsg);
      frame.remove();
      done(ok);
    }
    function onMsg(e) {
      var d = e.data || {};
      if (d.name === 'ckjs:guard:size') { frame.style.height = d.height + 'px'; }
      else if (d.name === 'ckjs:guard:confirmed') { finish(true); }
    }
    window.addEventListener('message', onMsg);
    setTimeout(function () { if (!finished && frame.offsetHeight < 10) finish(false); }, 10000);
    container.appendChild(frame);
    return frame;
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

  var modal, form, nameInput, emailInput, errorEl, submitBtn, formView, successView, guardView, guardBox, lastFocus, pending;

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
        '<div class="ec-guard-view" hidden>' +
          '<p class="ec-guard-text">One quick security check and your signup is done. Your download is already starting.</p>' +
          '<div class="ec-guard-box"></div>' +
        '</div>' +
        '<div class="ec-success-view" hidden>' +
          '<div class="ec-check" aria-hidden="true">✓</div>' +
          '<p class="ec-success-text">Done. Your download is starting. Check your inbox \u2014 your first systems email is on the way.</p>' +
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
    guardView = modal.querySelector('.ec-guard-view');
    guardBox = modal.querySelector('.ec-guard-box');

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
    guardView.hidden = true;
    guardBox.innerHTML = '';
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
    var isBot = !!form.elements['bot-field'].value;
    var post = isBot ? Promise.resolve({ ok: false }) : postKit({
      email: email,
      name: nameInput.value.trim(),
      resource: job.resource
    });

    post.then(function (r) {
      // Success or failure: they get the file either way.
      triggerDownload(job.href);
      formView.hidden = true;
      if (r.ok) {
        // One successful capture unlocks every download on the page.
        storeEmail(email);
        successView.hidden = false;
        modal.querySelector('.ec-done').focus();
      } else if (r.guardUrl) {
        // Kit wants a quick security check before it saves the signup.
        guardView.hidden = false;
        showGuard(guardBox, r.guardUrl, function (confirmed) {
          if (confirmed) storeEmail(email);
          guardView.hidden = true;
          successView.hidden = false;
          modal.querySelector('.ec-done').focus();
        });
      } else {
        successView.hidden = false;
        modal.querySelector('.ec-done').focus();
      }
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
        if (f.elements['bot-field'] && f.elements['bot-field'].value) return;
        postKit({
          email: email,
          name: nameEl ? nameEl.value.trim() : ''
        }).then(function (r) {
          if (r.ok) {
            storeEmail(email);
            f.hidden = true;
            if (success) success.hidden = false;
          } else if (r.guardUrl) {
            f.hidden = true;
            var box = document.createElement('div');
            var note = document.createElement('p');
            note.className = 'ec-signup-sub';
            note.textContent = 'One quick security check and you\u2019re in:';
            box.appendChild(note);
            wrap.appendChild(box);
            showGuard(box, r.guardUrl, function (confirmed) {
              if (confirmed) storeEmail(email);
              box.remove();
              if (success) {
                success.hidden = false;
                if (!confirmed) success.textContent = 'Thanks. If you don\u2019t see an email soon, try again.';
              }
            });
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
