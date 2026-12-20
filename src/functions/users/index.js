// User management API for super admins (FR-31):
//   GET    /users  list every account with its role and state
//   POST   /users  { email } create an "admins" account; Cognito emails a temporary password
//   PATCH  /users  { email, enabled } enable or disable an admin
//   DELETE /users  { email } delete an admin
// Super admin accounts cannot be changed here (see src/shared/users.js).

const {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
  AdminCreateUserCommand,
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
  AdminEnableUserCommand,
  AdminDisableUserCommand,
  AdminUserGlobalSignOutCommand,
  AdminDeleteUserCommand,
} = require('@aws-sdk/client-cognito-identity-provider');

const config = require('../../shared/config');
const http = require('../../shared/http');
const auth = require('../../shared/auth');
const users = require('../../shared/users');

const cognito = new CognitoIdentityProviderClient({});
const poolId = process.env.USER_POOL_ID;

// Collects every page of users from a Cognito list call. Inputs: command class, its input, and the
// name of its page token (ListUsers calls it PaginationToken, ListUsersInGroup calls it NextToken).
async function listAll(Command, input, tokenName) {
  const items = [];
  let token;
  do {
    const res = await cognito.send(new Command(token ? { ...input, [tokenName]: token } : input));
    items.push(...(res.Users || []));
    token = res[tokenName];
  } while (token);
  return items;
}

// GET /users. Returns { users: [{ email, group, enabled, status }] }, super admins first.
async function listUsers() {
  const [all, admins, supers] = await Promise.all([
    listAll(ListUsersCommand, { UserPoolId: poolId }, 'PaginationToken'),
    listAll(ListUsersInGroupCommand, { UserPoolId: poolId, GroupName: config.groups.admin }, 'NextToken'),
    listAll(ListUsersInGroupCommand, { UserPoolId: poolId, GroupName: config.groups.superAdmin }, 'NextToken'),
  ]);
  const groups = new Map();
  for (const u of admins) groups.set(u.Username, [config.groups.admin]);
  for (const u of supers) groups.set(u.Username, [...(groups.get(u.Username) || []), config.groups.superAdmin]);

  const order = { superadmins: 0, admins: 1, none: 2 };
  const list = all
    .map((u) => users.summarize(u, users.roleOf(groups.get(u.Username) || [])))
    .sort((a, b) => order[a.group] - order[b.group] || a.email.localeCompare(b.email));
  return http.json(200, { users: list });
}

// Reads and checks the email in a request body. Throws BadRequest when it is not valid.
function emailFrom(body) {
  const email = users.cleanEmail(body.email);
  if (!email) throw new http.BadRequest('A valid email address is required');
  return email;
}

// Finds the groups of an existing account. Returns the group names, or null when there is no such user.
async function groupsOf(email) {
  try {
    const res = await cognito.send(new AdminListGroupsForUserCommand({ UserPoolId: poolId, Username: email }));
    return (res.Groups || []).map((g) => g.GroupName);
  } catch (err) {
    if (err.name === 'UserNotFoundException') return null;
    throw err;
  }
}

// Checks that an account exists and may be changed here. Returns an error response, or null when allowed.
async function refuseUnlessManageable(email) {
  const groups = await groupsOf(email);
  if (groups === null) return http.error(404, 'No account with that email');
  if (!users.canManage(groups)) {
    return http.error(403, 'Super admin accounts can only be changed in the Cognito console');
  }
  return null;
}

// POST /users. Creates an admin. Cognito emails the temporary password (FR-8, FR-10).
async function createUser(event, body) {
  const email = emailFrom(body);
  try {
    await cognito.send(new AdminCreateUserCommand({
      UserPoolId: poolId,
      Username: email,
      DesiredDeliveryMediums: ['EMAIL'],
      UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
    }));
  } catch (err) {
    if (err.name === 'UsernameExistsException') return http.error(409, 'An account with that email already exists');
    if (err.name === 'InvalidParameterException') return http.error(400, err.message);
    throw err;
  }
  await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: poolId, Username: email, GroupName: config.groups.admin }));
  console.log(`Admin ${email} created by ${auth.callerEmail(event)}`);
  return http.json(201, { email });
}

// PATCH /users. Disabling also ends the person's sessions, so they cannot refresh their sign-in.
// An access token already issued stays valid until it expires, at most 60 minutes.
async function setEnabled(event, body) {
  const email = emailFrom(body);
  if (typeof body.enabled !== 'boolean') throw new http.BadRequest('"enabled" must be true or false');
  const refused = await refuseUnlessManageable(email);
  if (refused) return refused;
  if (body.enabled) {
    await cognito.send(new AdminEnableUserCommand({ UserPoolId: poolId, Username: email }));
  } else {
    await cognito.send(new AdminDisableUserCommand({ UserPoolId: poolId, Username: email }));
    await cognito.send(new AdminUserGlobalSignOutCommand({ UserPoolId: poolId, Username: email }));
  }
  console.log(`Admin ${email} ${body.enabled ? 'enabled' : 'disabled'} by ${auth.callerEmail(event)}`);
  return http.empty(204);
}

// DELETE /users. Removes an admin account for good.
async function deleteUser(event, body) {
  const email = emailFrom(body);
  const refused = await refuseUnlessManageable(email);
  if (refused) return refused;
  await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: email }));
  console.log(`Admin ${email} deleted by ${auth.callerEmail(event)}`);
  return http.empty(204);
}

// Routes the request. Only super admins may manage users (FR-9).
exports.handler = http.handle(async (event) => {
  if (!auth.isSuperAdmin(event)) return http.error(403, 'Only super admins can manage users');
  const method = event.requestContext?.http?.method;
  if (method === 'GET') return listUsers();
  const body = http.readJson(event);
  if (method === 'POST') return createUser(event, body);
  if (method === 'PATCH') return setEnabled(event, body);
  if (method === 'DELETE') return deleteUser(event, body);
  return http.error(405, 'Method not allowed');
});
