
(function(){
  const statusNodes = {};

  function qs(sel){ return document.querySelector(sel); }
  function qsa(sel){ return Array.from(document.querySelectorAll(sel)); }

  function setStatus(id, msg, type='info'){
    let el = statusNodes[id] || document.getElementById(id);
    if(!el) return;
    el.textContent = msg;
    el.className = 'auth-status ' + type;
  }

  function isConfigured(){
    return window.REVNRIP_SUPABASE_URL && !window.REVNRIP_SUPABASE_URL.includes('YOUR_SUPABASE') &&
           window.REVNRIP_SUPABASE_ANON_KEY && !window.REVNRIP_SUPABASE_ANON_KEY.includes('YOUR_SUPABASE');
  }

  function client(){
    if(!isConfigured()) return null;
    return window.supabase.createClient(window.REVNRIP_SUPABASE_URL, window.REVNRIP_SUPABASE_ANON_KEY);
  }

  function slugify(text){
    return String(text || '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'bounty';
  }

  async function currentUser(sb){
    const { data } = await sb.auth.getUser();
    return data.user || null;
  }

  async function loadProfile(sb, user){
    const { data, error } = await sb
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();
    if(error) throw error;
    return data;
  }

  async function ensureProfile(sb, user, username){
    const payload = {
      id: user.id,
      email: user.email,
      username: username || user.user_metadata?.username || user.email?.split('@')[0] || 'collector'
    };
    const { error } = await sb.from('profiles').upsert(payload, { onConflict:'id' });
    if(error) throw error;
  }

  async function initAuthPage(){
    const sb = client();
    if(!sb){
      setStatus('loginStatus', 'Supabase is not configured yet. Add your URL and anon key in supabase-config.js.', 'error');
      setStatus('registerStatus', 'Supabase is not configured yet. Add your URL and anon key in supabase-config.js.', 'error');
      return;
    }

    const user = await currentUser(sb);
    if(user){
      qs('#accountState').innerHTML = `<div class="auth-status success">You are logged in as ${user.email}. <a href="dashboard.html" style="text-decoration:underline">Go to Dashboard</a></div>`;
    }

    qs('#registerForm')?.addEventListener('submit', async (event)=>{
      event.preventDefault();
      const form = event.currentTarget;
      const email = form.email.value.trim();
      const password = form.password.value;
      const username = form.username.value.trim();

      setStatus('registerStatus', 'Creating account...', 'info');

      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { username } }
      });

      if(error){
        setStatus('registerStatus', error.message, 'error');
        return;
      }

      if(data.user){
        try{ await ensureProfile(sb, data.user, username); }catch(e){}
      }

      setStatus('registerStatus', 'Account created. Check your email if confirmation is required, then log in.', 'success');
    });

    qs('#loginForm')?.addEventListener('submit', async (event)=>{
      event.preventDefault();
      const form = event.currentTarget;
      setStatus('loginStatus', 'Logging in...', 'info');
      const { error } = await sb.auth.signInWithPassword({
        email: form.email.value.trim(),
        password: form.password.value
      });
      if(error){
        setStatus('loginStatus', error.message, 'error');
        return;
      }
      window.location.href = 'dashboard.html';
    });
  }

  async function initDashboard(){
    const sb = client();
    if(!sb){
      setStatus('dashboardStatus', 'Supabase is not configured yet. Add your URL and anon key in supabase-config.js.', 'error');
      return;
    }

    const user = await currentUser(sb);
    if(!user){
      window.location.href = 'auth.html';
      return;
    }

    let profile = await loadProfile(sb, user);
    if(!profile){
      await ensureProfile(sb, user);
      profile = await loadProfile(sb, user);
    }

    qs('#profileBox').innerHTML = `
      <div class="profile-card">
        <span class="eyebrow">Collector Profile</span>
        <h2>${profile.username || 'Collector'}</h2>
        <p>${profile.email || user.email}</p>
        <div class="small-help">Profile ID: ${profile.id}</div>
        ${profile.is_admin ? '<div class="auth-status success">Admin access enabled. <a href="admin.html" style="text-decoration:underline">Open Admin</a></div>' : ''}
      </div>
    `;

    qs('#logoutBtn')?.addEventListener('click', async ()=>{
      await sb.auth.signOut();
      window.location.href = 'auth.html';
    });

    qs('#bountyForm')?.addEventListener('submit', async (event)=>{
      event.preventDefault();
      const form = event.currentTarget;
      const title = form.title.value.trim();
      const slug = slugify(title) + '-' + Date.now().toString(36);

      setStatus('dashboardStatus', 'Submitting bounty...', 'info');

      const payload = {
        user_id: user.id,
        title,
        slug,
        category: form.category.value,
        wanted_details: form.wanted_details.value,
        offer_type: form.offer_type.value,
        condition_wanted: form.condition_wanted.value,
        budget_range: form.budget_range.value,
        contact_preference: form.contact_preference.value,
        notes: form.notes.value,
        status: 'pending'
      };

      const { error } = await sb.from('user_bounties').insert(payload);
      if(error){
        setStatus('dashboardStatus', error.message, 'error');
        return;
      }

      form.reset();
      setStatus('dashboardStatus', 'Bounty submitted. It will show publicly once approved.', 'success');
      loadMyBounties(sb, user);
    });

    await loadMyBounties(sb, user);
  }

  async function loadMyBounties(sb, user){
    const box = qs('#myBounties');
    if(!box) return;

    const { data, error } = await sb
      .from('user_bounties')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending:false });

    if(error){
      box.innerHTML = `<div class="auth-status error">${error.message}</div>`;
      return;
    }

    if(!data.length){
      box.innerHTML = `<div class="auth-status info">No bounties submitted yet.</div>`;
      return;
    }

    box.innerHTML = data.map(b => `
      <article class="user-bounty-item">
        <span class="status-badge ${b.status}">${b.status}</span>
        <h3>${b.title}</h3>
        <p>${b.wanted_details || ''}</p>
        <div class="small-help">Category: ${b.category || 'n/a'} • Offer: ${b.offer_type || 'n/a'}</div>
        ${b.status === 'approved' ? `<div class="small-help">Public link: <a href="bounty.html#user-${b.slug}" style="text-decoration:underline">bounty.html#user-${b.slug}</a></div>` : ''}
      </article>
    `).join('');
  }

  async function initAdmin(){
    const sb = client();
    if(!sb){
      setStatus('adminStatus', 'Supabase is not configured yet. Add your URL and anon key in supabase-config.js.', 'error');
      return;
    }

    const user = await currentUser(sb);
    if(!user){
      window.location.href = 'auth.html';
      return;
    }

    const profile = await loadProfile(sb, user);
    if(!profile?.is_admin){
      setStatus('adminStatus', 'Admin access is not enabled for this account.', 'error');
      return;
    }

    setStatus('adminStatus', 'Admin mode loaded.', 'success');
    loadAdminBounties(sb);
  }

  async function loadAdminBounties(sb){
    const box = qs('#adminBounties');
    const { data, error } = await sb
      .from('user_bounties')
      .select('*, profiles(username,email)')
      .order('created_at', { ascending:false });

    if(error){
      box.innerHTML = `<div class="auth-status error">${error.message}</div>`;
      return;
    }

    if(!data.length){
      box.innerHTML = `<div class="auth-status info">No user bounties yet.</div>`;
      return;
    }

    box.innerHTML = data.map(b => `
      <article class="user-bounty-item" data-bounty-id="${b.id}">
        <span class="status-badge ${b.status}">${b.status}</span>
        <h3>${b.title}</h3>
        <p>${b.wanted_details || ''}</p>
        <div class="small-help">Posted by: @${b.profiles?.username || 'collector'} • ${b.profiles?.email || ''}</div>
        <div class="small-help">Category: ${b.category || 'n/a'} • Offer: ${b.offer_type || 'n/a'} • Budget: ${b.budget_range || 'n/a'}</div>
        <div class="admin-controls">
          <button class="btn approve-btn" type="button" data-id="${b.id}">Approve</button>
          <button class="btn secondary reject-btn" type="button" data-id="${b.id}">Reject</button>
          <button class="btn secondary pending-btn" type="button" data-id="${b.id}">Pending</button>
        </div>
      </article>
    `).join('');

    qsa('.approve-btn').forEach(btn => btn.addEventListener('click', ()=> updateBountyStatus(sb, btn.dataset.id, 'approved')));
    qsa('.reject-btn').forEach(btn => btn.addEventListener('click', ()=> updateBountyStatus(sb, btn.dataset.id, 'rejected')));
    qsa('.pending-btn').forEach(btn => btn.addEventListener('click', ()=> updateBountyStatus(sb, btn.dataset.id, 'pending')));
  }

  async function updateBountyStatus(sb, id, status){
    const { error } = await sb.from('user_bounties').update({ status }).eq('id', id);
    if(error){
      setStatus('adminStatus', error.message, 'error');
      return;
    }
    setStatus('adminStatus', 'Updated bounty status to ' + status + '.', 'success');
    loadAdminBounties(sb);
  }

  async function initPublicBounties(){
    const mount = qs('#userSubmittedBounties');
    if(!mount) return;

    const sb = client();
    if(!sb){
      mount.innerHTML = `<div class="auth-status info">User-submitted bounties will appear here after Supabase is connected.</div>`;
      return;
    }

    const { data, error } = await sb
      .from('user_bounties_public')
      .select('*')
      .order('created_at', { ascending:false });

    if(error){
      mount.innerHTML = `<div class="auth-status error">${error.message}</div>`;
      return;
    }

    if(!data.length){
      mount.innerHTML = `<div class="auth-status info">No approved community bounties yet.</div>`;
      return;
    }

    mount.innerHTML = data.map(b => `
      <article class="public-bounty-card" id="user-${b.slug}">
        <span class="status-badge approved">Community Bounty</span>
        <h3>${b.title}</h3>
        <p>${b.wanted_details || ''}</p>
        <div class="small-help">Posted by: @${b.username || 'collector'} • Category: ${b.category || 'n/a'} • Offer: ${b.offer_type || 'n/a'}</div>
        <div class="public-bounty-actions">
          <button class="bounty-response-btn" type="button">I Have This</button>
          <button class="bounty-copy-link-btn" type="button" data-dynamic-bounty-link="user-${b.slug}">Copy Link</button>
        </div>
      </article>
    `).join('');

    qsa('[data-dynamic-bounty-link]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const url = window.location.origin + window.location.pathname + '#' + btn.dataset.dynamicBountyLink;
        try{
          await navigator.clipboard.writeText(url);
          const old = btn.textContent;
          btn.textContent = 'Link Copied';
          setTimeout(()=> btn.textContent = old, 1400);
        }catch(e){
          window.prompt('Copy this bounty link:', url);
        }
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const page = document.body.dataset.page;
    if(page === 'auth') initAuthPage();
    if(page === 'dashboard') initDashboard();
    if(page === 'admin') initAdmin();
    initPublicBounties();
  });
})();
