// Group checks for API Lambdas (FR-9). The API's JWT authorizer has already verified the token,
// so here we only read the groups claim and decide whether the caller may use the route.

const config = require('./config');

// Reads the Cognito groups of the caller. Input: HTTP API event. Returns an array of group names.
// HTTP API passes array claims as a string like "[admins superadmins]", so both forms are handled.
function callerGroups(event) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims || {};
  const raw = claims['cognito:groups'];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== 'string' || raw.trim() === '') return [];
  return raw.replace(/^\[|\]$/g, '').split(/[\s,]+/).filter(Boolean);
}

// Checks whether the caller may do admin work (photos). Super admins may do everything an admin can.
// Input: HTTP API event. Returns true or false.
function isAdmin(event) {
  const groups = callerGroups(event);
  return groups.includes(config.groups.admin) || groups.includes(config.groups.superAdmin);
}

// Checks whether the caller is a super admin (branding and user management). Returns true or false.
function isSuperAdmin(event) {
  return callerGroups(event).includes(config.groups.superAdmin);
}

// Reads the caller's email for logs. Input: HTTP API event. Returns the email or "unknown".
function callerEmail(event) {
  return event?.requestContext?.authorizer?.jwt?.claims?.email || 'unknown';
}

module.exports = { callerGroups, isAdmin, isSuperAdmin, callerEmail };
