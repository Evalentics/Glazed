// Rules for managing admin accounts from the console (FR-31). Pure logic, so it can be unit tested.
// Super admins may manage "admins" accounts only. Super admin accounts are changed only in the
// Cognito console or with scripts/create-admin.ps1, which also stops anyone locking themselves out.

const config = require('./config');

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Tidies and checks an email address. Input: any value. Returns the lowercase email or null.
function cleanEmail(value) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 100 && EMAIL.test(email) ? email : null;
}

// Picks the most powerful group of a user. Input: array of group names.
// Returns "superadmins", "admins" or "none".
function roleOf(groups) {
  if (groups.includes(config.groups.superAdmin)) return config.groups.superAdmin;
  if (groups.includes(config.groups.admin)) return config.groups.admin;
  return 'none';
}

// Whether the console may enable, disable or delete an account. Input: its groups. Returns true or false.
function canManage(groups) {
  return roleOf(groups) === config.groups.admin;
}

// Turns a Cognito user record into what the console shows. Inputs: the record from ListUsers and the
// user's role. Returns { email, group, enabled, status }.
function summarize(user, role) {
  const attr = (name) => (user.Attributes || []).find((a) => a.Name === name)?.Value || '';
  // "Invited" means the person has not chosen their own password yet.
  const status = user.UserStatus === 'FORCE_CHANGE_PASSWORD' ? 'invited' : user.UserStatus === 'CONFIRMED' ? 'active' : String(user.UserStatus || '').toLowerCase();
  return { email: attr('email') || user.Username, group: role, enabled: user.Enabled !== false, status };
}

module.exports = { cleanEmail, roleOf, canManage, summarize };
