(() => {
  const CFG = window.ALAMIR_CONFIG || {};
  const CART_KEY = 'alamir_cart_v1';
  const THEME_KEY = 'alamir_theme_v1';
  const BATCH_SIZE = 24;

  // Representative real photo per category for the Home cards & Sidebar tiles
  const CAT_HERO_IMG = {
    sauces: 'assets/images/fb/good_france_sauces.jpg',
    frozen: 'assets/images/fb/cordon_bleu.jpg',
    cheese_potato: 'assets/images/fb/cheddar_stretchy.jpg',
    bakery: 'assets/images/fb/bakery_burger_bun.jpg',
    chocolate_sweets: 'assets/images/fb/choco_sweets_1.jpg',
    ice_cream: 'assets/images/fb/ice_cream_dandorma.jpg',
    spices_misc: 'assets/images/fb/hot_chocolate_prive.jpg'
  };

  let state = {
    store: {},
    categories: [],
    items: [],
    filtered: [],
    rendered: 0,
    screen: 'home',
    activeCat: 'all',
    activeBrand: 'all',
    search: '',
    selectedVariants: {},
    cart: loadCart()
  };

  let catIconMap = {};

  function normalizeAr(s) {
    return (s || '').toString().toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
  }
  function escapeHtml(s) {
    return (s || '').toString().replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function loadCart() {
    try { return JSON.parse(localStorage.getItem(CART_KEY)) || []; } catch { return []; }
  }
  function saveCart() {
    localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
  }
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(() => t.classList.remove('show'), 1800);
  }
  function formatWaDigits(num) {
    let d = (num || '').toString().replace(/\D/g, '');
    if (d.startsWith('0')) d = `2${d}`;
    return d;
  }
  function getWaTargets() {
    const s = state.store;
    if (Array.isArray(s.whatsapp_numbers) && s.whatsapp_numbers.length) {
      return s.whatsapp_numbers.filter(w => w && w.number);
    }
    return CFG.DEFAULT_WHATSAPP || [{ label: 'واتساب الطلبات', number: '201200478606' }];
  }

  async function loadData() {
    const res = await fetch(CFG.FALLBACK_JSON_URL || 'data/menu.json');
    const data = await res.json();
    state.store = data.store || {};
    state.categories = data.categories || [];
    state.items = data.items || [];
    renderAll();

    // Background SWR refresh from Supabase
    if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY) {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 3000);
      const headers = { apikey: CFG.SUPABASE_ANON_KEY, Authorization: `Bearer ${CFG.SUPABASE_ANON_KEY}` };
      try {
        const [cRes, iRes, sRes] = await Promise.all([
          fetch(`${CFG.SUPABASE_URL}/rest/v1/categories?select=*&order=sort_order.asc`, { headers, signal: ctrl.signal }),
          fetch(`${CFG.SUPABASE_URL}/rest/v1/items?select=*&is_archived=eq.false&order=id.asc`, { headers, signal: ctrl.signal }),
          fetch(`${CFG.SUPABASE_URL}/rest/v1/store_settings?select=*&limit=1`, { headers, signal: ctrl.signal })
        ]);
        if (cRes.ok && iRes.ok) {
          const [cats, items, sets] = await Promise.all([cRes.json(), iRes.json(), sRes.ok ? sRes.json() : []]);
          if (sets && sets[0]) state.store = { ...state.store, ...sets[0] };
          if (cats.length) state.categories = cats;
          if (items.length) state.items = items;
          renderAll();
        }
      } catch {} finally { clearTimeout(tm); }
    }
  }

  function applyStoreInfo() {
    const s = state.store;
    if (s.name) document.getElementById('storeName').textContent = s.name;
    if (s.bio) document.getElementById('heroBio').textContent = s.bio;
    if (s.logo) document.getElementById('storeLogo').src = s.logo;
    const phone = s.phone || (s.phones && s.phones[0]) || '01200478606';
    document.getElementById('phoneLink').href = `tel:${phone}`;
    document.getElementById('phoneLink').textContent = `📞 ${phone}`;
    document.getElementById('menuCallPill').href = `tel:${phone}`;
    document.getElementById('menuCallPill').textContent = `📞 ${phone}`;
    document.getElementById('heroCallBtn').href = `tel:${phone}`;

    const addr = s.address || (s.branches && s.branches[0] && s.branches[0].address) || '';
    if (addr) document.getElementById('storyAddress').textContent = addr;
    const maps = s.maps_url || (s.branches && s.branches[0] && s.branches[0].google_maps_url) || '';
    if (maps) document.getElementById('mapsLink').href = maps;
    if (s.facebook_url) document.getElementById('storyFbBtn').href = s.facebook_url;

    const dt = s.price_list_date || '2026-04-01';
    document.getElementById('homeUpdateDate').textContent = `آخر تحديث للأسعار: ${dt}`;
    document.getElementById('menuUpdateDate').textContent = `آخر تحديث للأسعار: ${dt}`;

    const targets = getWaTargets();
    if (targets.length) {
      const waHref = `https://wa.me/${formatWaDigits(targets[0].number)}`;
      document.getElementById('waDirectLink').href = waHref;
      document.getElementById('storyWaBtn').href = waHref;
    }
    const sel = document.getElementById('waTargetSelect');
    sel.innerHTML = targets.map(t => `<option value="${escapeHtml(formatWaDigits(t.number))}">${escapeHtml(t.label || t.number)}</option>`).join('');
    sel.style.display = targets.length > 1 ? 'block' : 'none';
  }

  function renderHomeCats() {
    catIconMap = {};
    state.categories.forEach(c => (catIconMap[c.id] = c.icon || '📦'));

    const grid = document.getElementById('homeCatsGrid');
    grid.innerHTML = state.categories.map(c => {
      const count = state.items.filter(i => !i.is_archived && i.category_id === c.id).length;
      const img = CAT_HERO_IMG[c.id] || state.items.find(i => i.category_id === c.id && i.image)?.image || '';
      return `
        <button class="home-cat" data-open-cat="${escapeHtml(c.id)}">
          ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(c.name)}" loading="lazy" decoding="async" />` : `<div class="home-cat-fallback">${c.icon || '📦'}</div>`}
          <div class="home-cat-shade"></div>
          <div class="home-cat-info">
            <h3>${escapeHtml(c.name)}</h3>
            <span>${count} صنف</span>
          </div>
          <div class="home-cat-arrow">←</div>
        </button>
      `;
    }).join('');
  }

  function openMenuScreen(catId = 'all') {
    state.screen = 'menu';
    state.activeCat = catId;
    state.activeBrand = 'all';
    document.getElementById('homeScreen').style.display = 'none';
    document.getElementById('menuScreen').style.display = 'block';
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderSidebar();
    renderBanner();
    renderBrands();
    renderFoodGrid();
  }

  function openHomeScreen() {
    state.screen = 'home';
    document.getElementById('menuScreen').style.display = 'none';
    document.getElementById('homeScreen').style.display = 'block';
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function renderSidebar() {
    const list = document.getElementById('sideList');
    const allBtn = `
      <button class="side-link ${state.activeCat === 'all' ? 'active' : ''}" data-side-cat="all">
        <span class="side-thumb">📋</span>
        <span>كل الأصناف</span>
      </button>`;
    const catBtns = state.categories.map(c => {
      const img = CAT_HERO_IMG[c.id] || '';
      const thumb = img
        ? `<img class="side-thumb" src="${escapeHtml(img)}" alt="" loading="lazy" />`
        : `<span class="side-thumb">${c.icon || '📦'}</span>`;
      return `
        <button class="side-link ${state.activeCat === c.id ? 'active' : ''}" data-side-cat="${escapeHtml(c.id)}">
          ${thumb}
          <span>${escapeHtml(c.name)}</span>
        </button>`;
    }).join('');
    list.innerHTML = allBtn + catBtns;
  }

  function renderBanner() {
    const titleEl = document.getElementById('catBannerTitle');
    const subEl = document.getElementById('catBannerSub');
    const imgEl = document.getElementById('catBannerImg');
    if (state.activeCat === 'all') {
      titleEl.textContent = 'كل أصناف المنيو';
      subEl.textContent = `${state.items.filter(i => !i.is_archived).length} صنف — اختار وضيف للسلة`;
      imgEl.src = 'assets/images/fb/cover.jpg';
    } else {
      const cat = state.categories.find(c => c.id === state.activeCat);
      const count = state.items.filter(i => !i.is_archived && i.category_id === state.activeCat).length;
      titleEl.textContent = cat ? `${cat.icon || ''} ${cat.name}` : 'المنيو';
      subEl.textContent = `${count} صنف — اختار أصنافك وضيفها للسلة`;
      imgEl.src = CAT_HERO_IMG[state.activeCat] || 'assets/images/fb/cover.jpg';
    }
  }

  function renderBrands() {
    const wrap = document.getElementById('brandPills');
    const rel = state.items.filter(i => !i.is_archived && (state.activeCat === 'all' || i.category_id === state.activeCat));
    const brands = [...new Set(rel.map(i => i.brand).filter(Boolean))];
    if (brands.length <= 1) {
      wrap.style.display = 'none';
      return;
    }
    wrap.style.display = 'flex';
    wrap.innerHTML = [
      `<button class="brand-pill ${state.activeBrand === 'all' ? 'active' : ''}" data-brand="all">الكل</button>`,
      ...brands.map(b => `<button class="brand-pill ${state.activeBrand === b ? 'active' : ''}" data-brand="${escapeHtml(b)}">${escapeHtml(b)}</button>`)
    ].join('');
  }

  function getFiltered() {
    const q = normalizeAr(state.search);
    return state.items.filter(i => {
      if (i.is_archived) return false;
      if (!q) {
        if (state.activeCat !== 'all' && i.category_id !== state.activeCat) return false;
        if (state.activeBrand !== 'all' && i.brand !== state.activeBrand) return false;
      } else {
        const hay = normalizeAr(`${i.name} ${i.brand} ${(i.variants || []).join(' ')}`);
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getSelectedVariant(item) {
    if (!item.variants || !item.variants.length) return '';
    return state.selectedVariants[item.id] || item.variants[0];
  }
  function getQtyInCart(itemId, variant) {
    const found = state.cart.find(c => c.id === itemId && (c.variant || '') === (variant || ''));
    return found ? found.qty : 0;
  }

  function buildItemCard(item) {
    const icon = catIconMap[item.category_id] || '📦';
    const variant = getSelectedVariant(item);
    const qty = getQtyInCart(item.id, variant);
    const sold = item.available === false;

    const media = item.image
      ? `<img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.name)}" loading="lazy" decoding="async" />`
      : `<div class="item-placeholder"><span class="ph-ico">${icon}</span><span class="ph-brand">${escapeHtml(item.brand)}</span></div>`;

    const variantSel = (item.variants && item.variants.length)
      ? `<select class="variant-select" data-vsel="${escapeHtml(item.id)}">${item.variants.map(v => `<option value="${escapeHtml(v)}" ${v === variant ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}</select>`
      : '';

    const addBtn = sold
      ? `<button class="add" disabled>×</button>`
      : `<button class="add ${qty > 0 ? 'in-cart' : ''}" data-add="${escapeHtml(item.id)}" aria-label="أضف للسلة">${qty > 0 ? `${qty} ＋` : '＋'}</button>`;

    return `
      <article class="item ${sold ? 'sold-out' : ''}" data-card="${escapeHtml(item.id)}">
        <div class="item-photo-wrap">
          ${media}
          <span class="badge">${escapeHtml(item.brand)}</span>
          ${sold ? '<span class="badge sold">خلصان</span>' : ''}
        </div>
        <div class="itemtop">
          <h4>${escapeHtml(item.name)}</h4>
        </div>
        <div class="itembottom">
          ${variantSel}
          <span class="price">${item.price} ج</span>
          ${addBtn}
        </div>
      </article>
    `;
  }

  function updateCard(itemId) {
    const el = document.querySelector(`[data-card="${CSS.escape(itemId)}"]`);
    const item = state.items.find(i => i.id === itemId);
    if (!el || !item) return;
    const tmp = document.createElement('div');
    tmp.innerHTML = buildItemCard(item).trim();
    el.replaceWith(tmp.firstElementChild);
  }

  function appendBatch() {
    const grid = document.getElementById('foodGrid');
    const chunk = state.filtered.slice(state.rendered, state.rendered + BATCH_SIZE);
    if (!chunk.length) return;
    grid.insertAdjacentHTML('beforeend', chunk.map(buildItemCard).join(''));
    state.rendered += chunk.length;
  }

  function renderFoodGrid() {
    state.filtered = getFiltered();
    state.rendered = 0;
    const grid = document.getElementById('foodGrid');
    if (!state.filtered.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:40px;color:var(--muted);">مفيش أصناف مطابقة للبحث</div>';
      return;
    }
    grid.innerHTML = '';
    appendBatch();
  }

  function updateCartUI() {
    const totalQty = state.cart.reduce((s, c) => s + c.qty, 0);
    const totalPrice = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
    document.getElementById('cartBar').classList.toggle('has-items', totalQty > 0);
    document.getElementById('cartCountText').textContent = `${totalQty} صنف في السلة`;
    document.getElementById('cartTotalText').textContent = `الإجمالي ${totalPrice} ج.م`;
    document.getElementById('openCartBtn').textContent = `عرض السلة · ${totalQty}`;
    document.getElementById('drawerTotal').textContent = `${totalPrice} ج.م`;
    renderCartLines();
  }

  function renderCartLines() {
    const wrap = document.getElementById('cartLines');
    if (!state.cart.length) {
      wrap.innerHTML = '<p style="text-align:center;padding:30px;color:var(--muted);">السلة فاضية</p>';
      return;
    }
    wrap.innerHTML = state.cart.map((c, idx) => `
      <div class="cartline">
        <div>
          <div class="cartline-title">${escapeHtml(c.name)} ${c.variant ? `<span style="color:var(--brand)">(${escapeHtml(c.variant)})</span>` : ''}</div>
          <div class="cartline-sub">${c.price} ج × ${c.qty} = ${c.price * c.qty} ج.م</div>
        </div>
        <div class="qty-box">
          <button data-cidx="${idx}" data-delta="1">+</button>
          <strong>${c.qty}</strong>
          <button data-cidx="${idx}" data-delta="-1">−</button>
        </div>
        <button class="del-link" data-cdel="${idx}">حذف</button>
      </div>
    `).join('');
  }

  function renderAll() {
    applyStoreInfo();
    renderHomeCats();
    if (state.screen === 'menu') {
      renderSidebar();
      renderBanner();
      renderBrands();
      renderFoodGrid();
    }
    updateCartUI();
  }

  function initEvents() {
    // Theme
    const saved = localStorage.getItem(THEME_KEY) || 'light';
    document.documentElement.setAttribute('data-theme', saved);
    document.getElementById('themeBtn').textContent = saved === 'dark' ? '☀️' : '🌙';
    document.getElementById('themeBtn').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem(THEME_KEY, next);
      document.getElementById('themeBtn').textContent = next === 'dark' ? '☀️' : '🌙';
    });

    // Screen navigation
    document.getElementById('brandHomeBtn').addEventListener('click', openHomeScreen);
    document.getElementById('backHomeBtn').addEventListener('click', openHomeScreen);
    document.getElementById('enterMenuBtn').addEventListener('click', () => openMenuScreen('all'));
    document.getElementById('viewAllCatsBtn').addEventListener('click', () => openMenuScreen('all'));

    document.getElementById('homeCatsGrid').addEventListener('click', e => {
      const btn = e.target.closest('[data-open-cat]');
      if (btn) openMenuScreen(btn.dataset.openCat);
    });

    document.getElementById('sideList').addEventListener('click', e => {
      const btn = e.target.closest('[data-side-cat]');
      if (!btn) return;
      state.activeCat = btn.dataset.sideCat;
      state.activeBrand = 'all';
      renderSidebar();
      renderBanner();
      renderBrands();
      renderFoodGrid();
    });

    document.getElementById('brandPills').addEventListener('click', e => {
      const btn = e.target.closest('[data-brand]');
      if (!btn) return;
      state.activeBrand = btn.dataset.brand;
      renderBrands();
      renderFoodGrid();
    });

    // Search
    const sInp = document.getElementById('searchInput');
    const sClr = document.getElementById('clearSearch');
    let tm = null;
    sInp.addEventListener('input', () => {
      sClr.classList.toggle('visible', Boolean(sInp.value));
      clearTimeout(tm);
      tm = setTimeout(() => { state.search = sInp.value; renderFoodGrid(); }, 120);
    });
    sClr.addEventListener('click', () => {
      state.search = ''; sInp.value = ''; sClr.classList.remove('visible'); renderFoodGrid();
    });

    // Product grid delegation
    const grid = document.getElementById('foodGrid');
    grid.addEventListener('change', e => {
      const sel = e.target.closest('[data-vsel]');
      if (sel) {
        state.selectedVariants[sel.dataset.vsel] = sel.value;
        updateCard(sel.dataset.vsel);
      }
    });
    grid.addEventListener('click', e => {
      const btn = e.target.closest('[data-add]');
      if (!btn) return;
      const item = state.items.find(i => i.id === btn.dataset.add);
      if (!item) return;
      const variant = getSelectedVariant(item);
      const idx = state.cart.findIndex(c => c.id === item.id && (c.variant || '') === (variant || ''));
      if (idx === -1) {
        state.cart.push({ id: item.id, name: item.name, brand: item.brand, price: Number(item.price), variant, qty: 1 });
      } else {
        state.cart[idx].qty = Math.min(99, state.cart[idx].qty + 1);
      }
      saveCart();
      updateCartUI();
      updateCard(item.id);
      showToast(`اتضاف للسلة: ${item.name}`);
    });

    // Infinite scroll
    const sentinel = document.getElementById('loadMoreSentinel');
    if (sentinel && 'IntersectionObserver' in window) {
      new IntersectionObserver(entries => {
        if (entries[0].isIntersecting && state.rendered < state.filtered.length) appendBatch();
      }, { rootMargin: '500px 0px' }).observe(sentinel);
    }

    // Cart drawer
    const overlay = document.getElementById('cartOverlay');
    document.getElementById('openCartBtn').addEventListener('click', () => overlay.classList.add('show'));
    document.getElementById('closeCartBtn').addEventListener('click', () => overlay.classList.remove('show'));
    overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('show'); });
    document.getElementById('clearCartBtn').addEventListener('click', () => {
      const ids = state.cart.map(c => c.id);
      state.cart = []; saveCart(); updateCartUI(); ids.forEach(updateCard);
    });
    document.getElementById('cartLines').addEventListener('click', e => {
      const qBtn = e.target.closest('[data-cidx]');
      if (qBtn) {
        const idx = Number(qBtn.dataset.cidx);
        const id = state.cart[idx].id;
        state.cart[idx].qty = Math.min(99, state.cart[idx].qty + Number(qBtn.dataset.delta));
        if (state.cart[idx].qty <= 0) state.cart.splice(idx, 1);
        saveCart(); updateCartUI(); updateCard(id);
        return;
      }
      const dBtn = e.target.closest('[data-cdel]');
      if (dBtn) {
        const idx = Number(dBtn.dataset.cdel);
        const id = state.cart[idx].id;
        state.cart.splice(idx, 1);
        saveCart(); updateCartUI(); updateCard(id);
      }
    });

    // WhatsApp Order
    document.getElementById('sendWaBtn').addEventListener('click', () => {
      if (!state.cart.length) return;
      const targets = getWaTargets();
      const target = formatWaDigits(document.getElementById('waTargetSelect').value || (targets[0] && targets[0].number) || '201200478606');
      const name = document.getElementById('customerName').value.trim();
      const notes = document.getElementById('customerNotes').value.trim();
      const total = state.cart.reduce((s, c) => s + c.price * c.qty, 0);
      const dt = state.store.price_list_date || '2026-04-01';
      const lines = [
        `🛒 *طلب مبدئي — ${state.store.name || 'الأمير للتجارة والتوزيع'}*`,
        name ? `👤 الاسم: ${name}` : null,
        '━━━━━━━━━━━━━━',
        ...state.cart.map((c, i) => `${i + 1}. ${c.name}${c.variant ? ` (${c.variant})` : ''} × ${c.qty} = ${c.price * c.qty} ج.م`),
        '━━━━━━━━━━━━━━',
        `💰 *الإجمالي التقديري: ${total} ج.م*`,
        notes ? `📝 ملاحظات: ${notes}` : null,
        `_الأسعار قابلة للتغيير • آخر تحديث: ${dt}_`
      ].filter(Boolean);
      window.location.href = `https://wa.me/${target}?text=${encodeURIComponent(lines.join('\n'))}`;
    });
  }

  initEvents();
  loadData();
})();
