// Small helpers for HTTP API responses and request bodies, so every Lambda answers the same way.
// Errors always use { "error": "<message>" } (REQUIREMENTS.md section 7).

// Builds a JSON response. Inputs: status code and body object. Returns an HTTP API response.
function json(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
}

// Builds an error response. Inputs: status code and a message safe to show the user.
function error(statusCode, message) {
  return json(statusCode, { error: message });
}

// Builds an empty response, for example 204 after a delete.
function empty(statusCode) {
  return { statusCode, headers: { 'Cache-Control': 'no-store' } };
}

// Thrown for bad input. The message is shown to the caller with status 400.
class BadRequest extends Error {}

// Reads the JSON body of a request. Input: HTTP API event. Returns an object.
// Throws BadRequest when the body is missing or not a JSON object.
function readJson(event) {
  if (!event.body) throw new BadRequest('Request body is required');
  const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BadRequest('Request body must be valid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new BadRequest('Request body must be a JSON object');
  }
  return data;
}

// Wraps a handler so bad input becomes 400 and unexpected failures become 500 with a log line.
// Input: async handler(event). Returns a Lambda handler.
function handle(fn) {
  return async (event) => {
    try {
      return await fn(event);
    } catch (err) {
      if (err instanceof BadRequest) return error(400, err.message);
      console.error(`${event?.routeKey || 'request'} failed:`, err);
      return error(500, 'Something went wrong. Please try again.');
    }
  };
}

module.exports = { json, error, empty, readJson, handle, BadRequest };
