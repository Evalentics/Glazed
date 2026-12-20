// User management for super admins (#users, FR-31): list accounts, add an admin, enable, disable
// or delete admins. Super admin accounts are shown but can only be changed in the Cognito console.
'use strict';

(function () {
  const A = window.GlazedAdmin;
  const $ = (id) => document.getElementById(id);
  if (!A) return;

  const ROLE = { superadmins: 'Super admin', admins: 'Admin', none: 'No access' };

  // Turns an account's state into a short label.
  function statusLabel(u) {
    if (!u.enabled) return 'Disabled';
    if (u.status === 'invited') return 'Invited, has not signed in yet';
    return 'Active';
  }

  // Makes one button for the users table.
  function actionButton(label, className, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `button ${className}`;
    b.textContent = label;
    b.addEventListener('click', () => onClick(b));
    return b;
  }

  // Calls the users API and reports the result. Inputs: method, body and the success message.
  async function change(method, body, done, button) {
    if (button) button.disabled = true;
    try {
      const res = await A.api(method, '/users', body);
      if (res.status === 204 || res.status === 201) {
        A.showMessage(done, true);
        await load();
        return true;
      }
      A.showMessage((res.data && res.data.error) || 'That did not work. Please try again.');
    } catch (err) {
      if (err.message !== 'signed out') A.showMessage('That did not work. Please try again.');
    } finally {
      if (button) button.disabled = false;
    }
    return false;
  }

  // Draws the users table.
  function render(users) {
    const body = $('users-body');
    body.replaceChildren();
    for (const u of users) {
      const tr = document.createElement('tr');
      if (!u.enabled) tr.className = 'disabled';
      for (const text of [u.email, ROLE[u.group] || u.group, statusLabel(u)]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.append(td);
      }
      const actions = document.createElement('td');
      actions.className = 'actions';
      if (u.group === 'admins') {
        actions.append(u.enabled
          ? actionButton('Disable', 'secondary', (b) => {
            if (window.confirm(`Disable ${u.email}? They are signed out and cannot sign in until enabled again.`)) {
              change('PATCH', { email: u.email, enabled: false }, `${u.email} is disabled.`, b);
            }
          })
          : actionButton('Enable', 'secondary', (b) => change('PATCH', { email: u.email, enabled: true }, `${u.email} is enabled.`, b)));
        actions.append(actionButton('Delete', 'danger', (b) => {
          if (window.confirm(`Delete ${u.email}? This cannot be undone. Their photos stay on the site.`)) {
            change('DELETE', { email: u.email }, `${u.email} is deleted.`, b);
          }
        }));
      } else {
        const note = document.createElement('span');
        note.className = 'muted';
        note.textContent = u.group === 'superadmins' ? 'Managed in the Cognito console' : '';
        actions.append(note);
      }
      tr.append(actions);
      body.append(tr);
    }
  }

  // Loads the users list from the API.
  async function load() {
    let res;
    try {
      res = await A.api('GET', '/users');
    } catch (err) {
      if (err.message !== 'signed out') A.showMessage('Users could not be loaded. Please refresh the page.');
      return;
    }
    if (res.status === 200) render(res.data.users);
    else A.showMessage((res.data && res.data.error) || 'Users could not be loaded.');
  }

  $('add-user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('new-user-email');
    const email = input.value.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { A.showMessage('Please enter a valid email address.'); input.focus(); return; }
    const ok = await change('POST', { email }, `Invitation sent to ${email}. They have 7 days to sign in.`, e.submitter);
    if (ok) input.value = '';
  });

  A.registerTab('users', true, load);
})();
