// Runs inside Amazon's own page, in the window the user signed in to (src/amazon/window.ts puts it
// there). It only reads: it scrolls the Transactions page and fetches order pages. It is given a date
// or order numbers, never anything from the budget. One job runs at a time; the app polls `job`.
(() => {
  if (window.__pennyReader) return;
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Every visible piece of text under an element, in page order. */
  const texts = (root) => {
    const out = [];
    const walk = root.ownerDocument.createTreeWalker(root, 4);
    let n;
    while ((n = walk.nextNode())) {
      if (n.parentElement && n.parentElement.closest('script,style,noscript')) continue;
      const t = clean(n.nodeValue);
      if (t) out.push(t);
    }
    return out;
  };

  const oldestDate = (lines) => {
    let min = Infinity;
    for (const l of lines) if (/^[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}$/.test(l)) min = Math.min(min, Date.parse(l) || Infinity);
    return min;
  };

  /** Scroll down until the page shows charges older than `since` (YYYY-MM-DD) or has no more. */
  async function charges(job, since) {
    const until = Date.parse(`${since}T00:00:00`);
    let lines = texts(document.body);
    let idle = 0;
    for (let i = 0; i < 400 && idle < 3 && oldestDate(lines) >= until; i++) {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const before = lines.length;
      for (let k = 0; k < 12 && lines.length <= before; k++) {
        await sleep(350);
        lines = texts(document.body);
      }
      idle = lines.length > before ? 0 : idle + 1;
      const t = oldestDate(lines);
      if (t < Infinity) job.progress = new Date(t).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    }
    return lines;
  }

  function readOrder(id, doc) {
    const titles = [...doc.querySelectorAll('[data-component="itemTitle"]')].filter((e) => clean(e.textContent));
    const boxes = [...doc.querySelectorAll('[data-component="shipments"] .a-box')];
    const items = titles.map((el) => {
      // The largest element around this title that holds no other item.
      let row = el;
      while (row.parentElement && titles.filter((t) => row.parentElement.contains(t)).length === 1) {
        if (row.matches('[data-component="shipments"], .a-box')) break;
        row = row.parentElement;
      }
      const part = (name) => [...row.querySelectorAll(`[data-component="${name}"]`)].flatMap(texts).join(' ');
      const badge = row.querySelector('.od-item-view-qty, .item-view-qty');
      return {
        title: clean(el.textContent),
        price: part('unitPrice'),
        quantity: part('quantity') || clean(badge && badge.textContent),
        shipment: boxes.findIndex((b) => b.contains(el)),
      };
    });
    const summary = [...doc.querySelectorAll('[data-component="chargeSummary"], [data-component="orderSummary"]')].slice(0, 1).flatMap(texts);
    // Only the amounts: the block starts with the shipping address, which the app has no use for.
    const from = summary.findIndex((l) => /subtotal/i.test(l));
    return { id, items, summary: from < 0 ? [] : summary.slice(from) };
  }

  async function orders(job, ids) {
    const out = [];
    for (const [i, id] of ids.entries()) {
      job.progress = `${i + 1} of ${ids.length}`;
      const res = await fetch(`/gp/your-account/order-details?orderID=${encodeURIComponent(id)}`, { credentials: 'include' });
      if (/\/ap\/|\/errors\/validateCaptcha/.test(res.url)) throw new Error('Amazon wants you to sign in again');
      if (res.ok) out.push(readOrder(id, new DOMParser().parseFromString(await res.text(), 'text/html')));
      await sleep(300);
    }
    return out;
  }

  const reader = {
    job: null,
    start(kind, arg) {
      const job = { kind, progress: '', done: false, result: null, error: null };
      reader.job = job;
      (kind === 'charges' ? charges(job, arg) : orders(job, arg)).then(
        (r) => Object.assign(job, { result: r, done: true }),
        (e) => Object.assign(job, { error: String((e && e.message) || e), done: true }),
      );
    },
  };
  Object.defineProperty(window, '__pennyReader', { value: reader });
})();
